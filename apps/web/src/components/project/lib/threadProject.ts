import { Schema } from "effect";
import {
  awaitedThreads,
  PendingApproval,
  ProjectActionOutcome,
  ProjectRole,
  ProjectState,
  ProjectThreadStatus,
  ProviderKind,
  projectOf,
  projectThreadStatus,
  repositoryName,
  type ThreadState,
  type WorkspaceState,
} from "@hiramake/protocol";
import type { TimelineItem } from "../../../state/Timeline";

/** A thread of a project, as the lead's timeline shows it. */
export const NamedProjectThread = Schema.Struct({
  itemId: Schema.String,
  title: Schema.String,
  /** The name of the repository. */
  repository: Schema.String,
  /** Null for one that the user declined. */
  status: Schema.NullOr(ProjectThreadStatus),
  /** Null until it is started, and once it is deleted. */
  threadId: Schema.NullOr(Schema.String),
});
export type NamedProjectThread = typeof NamedProjectThread.Type;

export const SettledActionView = Schema.Struct({
  actionId: Schema.String,
  decision: Schema.NullOr(Schema.Literals(["approved", "declined"])),
  outcome: Schema.NullOr(ProjectActionOutcome),
});
export type SettledActionView = typeof SettledActionView.Type;

/** A pending approval from a project member (or its delegate), shown aggregated in the lead's panel. */
export const MemberApprovalView = Schema.Struct({
  threadId: Schema.String,
  title: Schema.String,
  cwd: Schema.String,
  provider: ProviderKind,
  approval: PendingApproval,
});
export type MemberApprovalView = typeof MemberApprovalView.Type;

/** What the timeline of a thread, or an item in it, shows of the project that the thread is of. */
export const TimelineProject = Schema.Struct({
  projectId: Schema.String,
  leadId: Schema.String,
  connected: Schema.Boolean,
  threads: Schema.Array(NamedProjectThread),
  actions: Schema.Array(SettledActionView),
});
export type TimelineProject = typeof TimelineProject.Type;

/** Reset and auto-resume details while a project is paused by a usage limit. */
export const ProjectUsagePause = Schema.Struct({
  /** Latest reset time among usage-stopped threads of the project, or null if unknown. */
  resetsAt: Schema.NullOr(Schema.String),
  /** Whether usage-stopped threads of the project are set to resume on reset. */
  resumes: Schema.Boolean,
});
export type ProjectUsagePause = typeof ProjectUsagePause.Type;

/** What the panel of a thread shows of the project that the thread is of. */
export const ThreadProjectView = Schema.Struct({
  role: ProjectRole,
  timeline: TimelineProject,
  paused: ProjectState.fields.paused,
  /** Reset countdown and auto-resume toggle state while `paused === "usage"`. */
  usagePause: Schema.NullOr(ProjectUsagePause),
  /** The project stops before the user's plan is used up. */
  limited: Schema.Boolean,
  /** How many threads the lead waits for. */
  awaited: Schema.Int,
  /** When it goes on by itself, if it wants to. */
  timerAt: Schema.NullOr(Schema.String),
  /** Pending approvals on member threads (and their delegates), aggregated for the lead's panel. */
  memberApprovals: Schema.Array(MemberApprovalView),
});
export type ThreadProjectView = typeof ThreadProjectView.Type;

/** The repository's name, also of one that was taken off the list. */
export const repositoryNameOf = ({ repositories }: WorkspaceState, repositoryId: string): string => {
  const repository = repositories.get(repositoryId);
  return repository === undefined ? "" : repositoryName(repository);
};

const memberApprovalsOf = (workspace: WorkspaceState, project: ProjectState): ReadonlyArray<MemberApprovalView> =>
  project.threads.flatMap((item) => {
    const member = item.threadId === null ? undefined : workspace.threads.get(item.threadId);
    if (member === undefined) return [];
    const askers = [member, ...member.delegates.flatMap((delegateId) => workspace.threads.get(delegateId) ?? [])];
    return askers.flatMap((asker) =>
      asker.pendingApprovals.map((approval) => ({
        threadId: asker.threadId,
        title: item.title,
        cwd: asker.cwd,
        provider: asker.provider,
        approval,
      })),
    );
  });

const usagePauseOf = (workspace: WorkspaceState, project: ProjectState): ProjectUsagePause | null => {
  if (project.paused !== "usage") return null;
  const ids = [project.leadId, ...project.threads.flatMap(({ threadId }) => threadId ?? [])];
  const stopped = ids.flatMap((id) => {
    const stop = workspace.threads.get(id)?.usageStop;
    return stop?.reached != null ? [stop] : [];
  });
  if (stopped.length === 0) return null;
  // The project unpauses only once the last stopped thread resets, so show the latest reset timestamp.
  const resetsAt =
    stopped
      .flatMap(({ reached }) => (reached?.resetsAt != null ? [reached.resetsAt] : []))
      .toSorted()
      .at(-1) ?? null;
  return { resetsAt, resumes: project.usageResume ?? stopped.every(({ resume }) => resume) };
};

/** Null for a thread of no project, and once its project is deleted. */
export const threadProjectOf = (
  workspace: WorkspaceState,
  thread: ThreadState,
  connected: boolean,
): ThreadProjectView | null => {
  const project = projectOf(workspace, thread);
  if (project === undefined || thread.project === null) return null;
  const { role } = thread.project;
  const { projectId, leadId, paused } = project;
  const ofLead = role === "lead";
  return {
    role,
    timeline: {
      projectId,
      leadId,
      connected,
      threads: ofLead
        ? project.threads.map((item) => ({
            itemId: item.itemId,
            title: item.title,
            repository: repositoryNameOf(workspace, item.repositoryId),
            status: projectThreadStatus(workspace, project, item),
            threadId: item.threadId !== null && workspace.threads.has(item.threadId) ? item.threadId : null,
          }))
        : [],
      actions: ofLead
        ? project.actions.map(({ actionId, decision, outcome }) => ({ actionId, decision, outcome }))
        : [],
    },
    paused: ofLead ? paused : null,
    usagePause: ofLead ? usagePauseOf(workspace, project) : null,
    limited: project.settings.usageLine !== null,
    awaited: ofLead ? awaitedThreads(project).length : 0,
    timerAt: ofLead ? (project.timers.map(({ at }) => at).toSorted()[0] ?? null) : null,
    memberApprovals: ofLead ? memberApprovalsOf(workspace, project) : [],
  };
};

/** Only what the item names, or a thread that goes to work would have every item drawn again. */
export const projectPartOf = (project: TimelineProject, item: TimelineItem): TimelineProject | undefined => {
  const withThreads = (itemIds: ReadonlyArray<string>): TimelineProject => ({
    ...project,
    threads: project.threads.filter(({ itemId }) => itemIds.includes(itemId)),
    actions: [],
  });
  switch (item._tag) {
    case "UserMessage":
      return item.fromThread === project.leadId ? withThreads([]) : undefined;
    case "ThreadsProposed":
      return withThreads(item.threads.map(({ itemId }) => itemId));
    case "ProjectNote":
      return "items" in item.message ? withThreads(item.message.items.map(({ itemId }) => itemId)) : undefined;
    case "ActionsProposed": {
      const ids = new Set(item.actions.map(({ actionId }) => actionId));
      return {
        ...project,
        threads: [],
        actions: project.actions.filter(({ actionId }) => ids.has(actionId)),
      };
    }
    default:
      return undefined;
  }
};
