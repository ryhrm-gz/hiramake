/**
 * Projects: work with a goal, in one or more repositories. The user talks to the project's lead, an agent that writes no
 * code. It splits the work into threads, each in a worktree of its own, and checks what comes of them. The server starts
 * the threads, waits for them and has the lead go on once there is something to look at (`apps/server/src/projects`).
 */
import { Schema } from "effect";
import { GitAction, MergeMethod, ModelChoice, UsageLine } from "./basics";
import type { ThreadState, WorkspaceState } from "./index";

/** What a thread is to a project. */
export const ProjectRole = Schema.Literals(["lead", "member"]);
export type ProjectRole = typeof ProjectRole.Type;

export const PatrolInterval = Schema.Literals(["off", "fourHours", "daily"]);
export type PatrolInterval = typeof PatrolInterval.Type;

/** Who decides on tool approval requests from a project's member threads. */
export const MemberApprovalMode = Schema.Literals(["user", "lead"]);
export type MemberApprovalMode = typeof MemberApprovalMode.Type;

export const MAX_RUNNING_THREADS = 10;

export const ProjectSettings = Schema.Struct({
  /** Whether a thread that the lead wants waits for the user, or starts at once. */
  newThreads: Schema.Literals(["propose", "start"]),
  /** How many of the project's threads work at the same time. Any more wait. */
  maxRunning: Schema.Int.check(Schema.isBetween({ minimum: 1, maximum: MAX_RUNNING_THREADS })),
  /** Has a thread resolve its conflicts, and see to failed checks and reviews of its pull request, without being asked. */
  autoFix: Schema.Boolean,
  /** How often the server has a look at the project while nobody asks for anything. */
  patrol: PatrolInterval,
  /** What new threads run with. The lead's own is that of its thread. */
  threadModel: ModelChoice,
  /** Stops all of the project once no more than this is left of the user's plan. */
  usageLine: Schema.NullOr(UsageLine),
  /** Whether member tool approval requests wait for the user, or wake the lead to judge and decide. */
  memberApprovals: MemberApprovalMode,
});
export type ProjectSettings = typeof ProjectSettings.Type;

/** What the user (or an approved action of the lead's) can change of a project. Only the fields present change. */
export const ProjectPatch = Schema.Struct({
  name: Schema.optional(Schema.String),
  goal: Schema.optional(Schema.String),
  instructions: Schema.optional(Schema.String),
  repositoryIds: Schema.optional(Schema.Array(Schema.String)),
  settings: Schema.optional(
    Schema.Struct({
      newThreads: Schema.optional(ProjectSettings.fields.newThreads),
      maxRunning: Schema.optional(ProjectSettings.fields.maxRunning),
      autoFix: Schema.optional(ProjectSettings.fields.autoFix),
      patrol: Schema.optional(ProjectSettings.fields.patrol),
      threadModel: Schema.optional(ProjectSettings.fields.threadModel),
      usageLine: Schema.optional(ProjectSettings.fields.usageLine),
      memberApprovals: Schema.optional(ProjectSettings.fields.memberApprovals),
    }),
  ),
});
export type ProjectPatch = typeof ProjectPatch.Type;

/**
 * How the work of a thread stands at the end of its turn. The agent says which of the first three it is. `done`: there is
 * nothing to merge, as after looking into something. `review`: there are changes for the user to look at. `decision`: it
 * can't go on without an answer. The server finds the rest itself. `stopped`: the turn was cut short. `stuck`: what it was
 * to repair by itself is still broken after some tries.
 */
export const ProjectOutcome = Schema.Literals(["done", "review", "decision", "failed", "stopped", "stuck"]);
export type ProjectOutcome = typeof ProjectOutcome.Type;

/** What an agent says itself of its work. */
export const DeclaredOutcome = Schema.Literals(["done", "review", "decision"]);
export type DeclaredOutcome = typeof DeclaredOutcome.Type;

/** What the lead wants done in a thread of its own. */
export const ProjectRequest = Schema.Struct({
  repositoryId: Schema.String,
  title: Schema.String,
  text: Schema.String,
  /** By what anyone can tell that it is done. */
  doneWhen: Schema.String,
  /** Overrides `project.settings.threadModel` for this thread when set. */
  model: Schema.optional(ModelChoice),
});
export type ProjectRequest = typeof ProjectRequest.Type;

/** What waits for room among the threads at work, to be sent to one that was started before. */
export const HeldMessage = Schema.Union([
  /** The lead's. */
  Schema.TaggedStruct("Message", { text: Schema.String }),
  /** It is to go on from where it was cut short. */
  Schema.TaggedStruct("Resume", {}),
]);
export type HeldMessage = typeof HeldMessage.Type;

/** What a thread was told last to repair by itself. */
export const ProjectFix = Schema.Struct({
  action: GitAction,
  /** What was wrong. The same again needs no other try: it could not be repaired. */
  key: Schema.String,
  /** How often in a row. */
  count: Schema.Int,
});
export type ProjectFix = typeof ProjectFix.Type;

/** A thread of a project, from when the lead proposes it. */
export const ProjectThread = Schema.Struct({
  itemId: Schema.String,
  ...ProjectRequest.fields,
  /** `waiting`: for its turn, as only so many work at the same time. */
  stage: Schema.Literals(["proposed", "declined", "waiting", "started"]),
  /** Null until it is started, and if that failed. */
  threadId: Schema.NullOr(Schema.String),
  held: Schema.NullOr(HeldMessage),
  /** The lead's turn in which it was asked for last. The lead hears of all that it asked for in one turn at once. */
  batch: Schema.String,
  /** What the lead wants to do once it is done, in its own words. */
  note: Schema.String,
  /** The lead waits for it, and is told how far it is if it takes longer than until then. Null if nobody waits. */
  awaitedUntil: Schema.NullOr(Schema.String),
  /** What its agent said of the work in the running turn, which counts once that is over. */
  declared: Schema.NullOr(Schema.Struct({ outcome: DeclaredOutcome, text: Schema.String })),
  /** How its last turn came out. Null while it works. */
  report: Schema.NullOr(
    Schema.Struct({
      outcome: ProjectOutcome,
      text: Schema.String,
      at: Schema.String,
      /** It failed only to go on with the next message in its queue, which is still there. The text says why. */
      unsent: Schema.optional(Schema.Literal(true)),
    }),
  ),
  /** One for each action at most, since anyone else wrote to it. */
  fixes: Schema.Array(ProjectFix),
  /** Why it is over: its changes were merged, it only had to report, or the user said so. */
  completed: Schema.NullOr(Schema.Literals(["merged", "reported", "user"])),
  createdAt: Schema.String,
});
export type ProjectThread = typeof ProjectThread.Type;

export const ProjectThreadChange = Schema.Struct({
  stage: Schema.optional(ProjectThread.fields.stage),
  threadId: Schema.optional(ProjectThread.fields.threadId),
  held: Schema.optional(ProjectThread.fields.held),
  batch: Schema.optional(ProjectThread.fields.batch),
  note: Schema.optional(ProjectThread.fields.note),
  awaitedUntil: Schema.optional(ProjectThread.fields.awaitedUntil),
  declared: Schema.optional(ProjectThread.fields.declared),
  report: Schema.optional(ProjectThread.fields.report),
  fixes: Schema.optional(ProjectThread.fields.fixes),
  completed: Schema.optional(ProjectThread.fields.completed),
});
export type ProjectThreadChange = typeof ProjectThreadChange.Type;

/** A time at which the lead wants to go on by itself. */
export const ProjectTimer = Schema.Struct({
  timerId: Schema.String,
  at: Schema.String,
  /** What it wants to do then, in its own words. */
  note: Schema.String,
});
export type ProjectTimer = typeof ProjectTimer.Type;

/** An action the lead cannot run by itself, which the server executes once the user approves it. */
export const ProjectAction = Schema.Union([
  Schema.TaggedStruct("MergeIntoBase", { itemId: Schema.String }),
  Schema.TaggedStruct("MergeFromBase", { itemId: Schema.String }),
  Schema.TaggedStruct("PushBranch", { itemId: Schema.String }),
  Schema.TaggedStruct("CommitAndPush", { itemId: Schema.String }),
  Schema.TaggedStruct("CreatePullRequest", { itemId: Schema.String }),
  Schema.TaggedStruct("MergePullRequest", {
    itemId: Schema.String,
    method: Schema.optional(MergeMethod),
    auto: Schema.optional(Schema.Boolean),
  }),
  Schema.TaggedStruct("CancelAutoMerge", { itemId: Schema.String }),
  Schema.TaggedStruct("MarkPullRequestReady", { itemId: Schema.String }),
  Schema.TaggedStruct("RerunFailedChecks", { itemId: Schema.String }),
  Schema.TaggedStruct("RemoveWorktree", {
    itemId: Schema.String,
    skipTeardown: Schema.optional(Schema.Boolean),
  }),
  Schema.TaggedStruct("DeleteThread", { itemId: Schema.String }),
  Schema.TaggedStruct("RewindThread", { itemId: Schema.String, turnId: Schema.String }),
  Schema.TaggedStruct("UpdateProject", {
    patch: ProjectPatch,
    /** Text to append as a new line to `project.instructions`. */
    appendInstructions: Schema.optional(Schema.String),
  }),
  Schema.TaggedStruct("PauseProject", {}),
  Schema.TaggedStruct("ResumeProject", {}),
  Schema.TaggedStruct("DeleteProject", {}),
  Schema.TaggedStruct("AddRepository", {
    path: Schema.String,
    attachToProject: Schema.Boolean,
  }),
]);
export type ProjectAction = typeof ProjectAction.Type;

export const ProjectActionOutcome = Schema.Union([
  Schema.TaggedStruct("Succeeded", { message: Schema.String }),
  Schema.TaggedStruct("Failed", { error: Schema.String }),
]);
export type ProjectActionOutcome = typeof ProjectActionOutcome.Type;

/** What the lead asks the user to approve before the server runs it. */
export const ProjectActionProposal = Schema.Struct({
  actionId: Schema.String,
  batch: Schema.String,
  note: Schema.String,
  summary: Schema.String,
  reason: Schema.String,
  action: ProjectAction,
  /** Null until the user has decided. */
  decision: Schema.NullOr(Schema.Literals(["approved", "declined"])),
  /** Result of running the action when approved. */
  outcome: Schema.NullOr(ProjectActionOutcome),
  /** Whether the lead has been told of the decision and outcome. */
  notified: Schema.Boolean,
});
export type ProjectActionProposal = typeof ProjectActionProposal.Type;

/** A page of what the project's agents share. Its text is at `getProjectMemo`. */
export const ProjectMemo = Schema.Struct({
  memoId: Schema.String,
  title: Schema.String,
  /** The event that saved it last. */
  version: Schema.Int,
  updatedAt: Schema.String,
  /** The thread whose agent wrote it last; null for the user. */
  updatedBy: Schema.NullOr(Schema.String),
});
export type ProjectMemo = typeof ProjectMemo.Type;

export const ProjectState = Schema.Struct({
  projectId: Schema.String,
  name: Schema.String,
  /** Empty for none. */
  goal: Schema.String,
  /** What every agent of the project is told. Only the user changes them. */
  instructions: Schema.String,
  /** Grows with each change of what the agents are told: the goal, the instructions and the repositories. */
  briefVersion: Schema.Int,
  repositoryIds: Schema.Array(Schema.String),
  /** Where the lead works. It has nothing of the user's in it. */
  folder: Schema.String,
  leadId: Schema.String,
  settings: ProjectSettings,
  /** Nothing starts or goes on by itself. `usage`: the project's line in the user's plan was reached. */
  paused: Schema.NullOr(Schema.Literals(["user", "usage"])),
  /** Explicit auto-resume choice while `paused === "usage"`, applied to all stopped threads of the project. */
  usageResume: Schema.NullOr(Schema.Boolean),
  threads: Schema.Array(ProjectThread),
  timers: Schema.Array(ProjectTimer),
  actions: Schema.Array(ProjectActionProposal),
  /** Request IDs of member approvals that the lead has already been woken for. */
  notifiedApprovals: Schema.Array(Schema.String),
  memos: Schema.Array(ProjectMemo),
  patrol: Schema.Struct({
    /** When the server last had a look; null if it never did. */
    at: Schema.NullOr(Schema.String),
    /** What there was to see then, by which the server knows whether anything is new. */
    seen: Schema.String,
    /** What came of it, until the lead has heard of it. */
    report: Schema.NullOr(Schema.String),
  }),
  createdSeq: Schema.Int,
});
export type ProjectState = typeof ProjectState.Type;

// What the project's agents can do

/** The names of the tools that the server gives them over MCP, on top of those that every agent has. */
export const LEAD_TOOLS = [
  "project_status",
  "propose_threads",
  "start_threads",
  "message_thread",
  "read_thread",
  "stop_thread",
  "decline_thread",
  "complete_thread",
  "clear_waits",
  "run_git_action",
  "refresh_pull_request",
  "wait_until",
  "propose_actions",
  "pause_project",
  "resume_project",
  "delete_memo",
  "list_member_approvals",
  "answer_member_question",
  "respond_to_member_approval",
] as const;
export const MEMBER_TOOLS = ["finish_work"] as const;
export const MEMO_TOOLS = ["list_memos", "read_memo", "write_memo", "edit_memo"] as const;

// Messages of the server's to the project's agents

const Named = { itemId: Schema.String, title: Schema.String };

/** Why the server wrote to an agent of a project. */
export const ProjectMessage = Schema.Union([
  /** The first turn of a lead, in which it greets the user. */
  Schema.TaggedStruct("Welcome", {}),
  /** The first message of a thread, whose text is what the lead asks for. */
  Schema.TaggedStruct("Request", { doneWhen: Schema.String }),
  /** Threads that the lead waited for have something to look at. */
  Schema.TaggedStruct("Results", {
    items: Schema.Array(Schema.Struct({ ...Named, outcome: Schema.NullOr(ProjectOutcome) })),
    /** They take longer than the lead wanted to wait, and still work. */
    overdue: Schema.Boolean,
  }),
  Schema.TaggedStruct("Merged", { items: Schema.Array(Schema.Struct(Named)) }),
  Schema.TaggedStruct("Timer", { note: Schema.String }),
  /** The user has the project go on, and the agent with it. */
  Schema.TaggedStruct("Resumed", {}),
  /** Actions the lead proposed were approved or declined by the user. */
  Schema.TaggedStruct("ActionsSettled", {
    actions: Schema.Array(
      Schema.Struct({
        actionId: Schema.String,
        summary: Schema.String,
        decision: Schema.Literals(["approved", "declined"]),
        ok: Schema.NullOr(Schema.Boolean),
      }),
    ),
  }),
  /** Member threads need approval decisions while the lead is delegated to judge them. */
  Schema.TaggedStruct("ApprovalsNeeded", {
    items: Schema.Array(Schema.Struct({ ...Named, requestId: Schema.String, tool: Schema.String })),
  }),
]);
export type ProjectMessage = typeof ProjectMessage.Type;

// Events

const ofProject = { projectId: Schema.String };

export const ProjectCreated = Schema.TaggedStruct("ProjectCreated", {
  ...ofProject,
  name: Schema.String,
  goal: Schema.String,
  repositoryIds: Schema.Array(Schema.String),
  folder: Schema.String,
  leadId: Schema.String,
  settings: ProjectSettings,
});
export const ProjectUpdated = Schema.TaggedStruct("ProjectUpdated", { ...ofProject, ...ProjectPatch.fields });
export const ProjectPaused = Schema.TaggedStruct("ProjectPaused", {
  ...ofProject,
  /** Null: it goes on. */
  by: ProjectState.fields.paused,
});
/** The user chose whether the usage-paused project resumes automatically when the limit resets. */
export const ProjectUsageResumeChanged = Schema.TaggedStruct("ProjectUsageResumeChanged", {
  ...ofProject,
  resume: Schema.Boolean,
});
/** Its lead is deleted with it. The other threads stay where they work, as any of the user's. */
export const ProjectDeleted = Schema.TaggedStruct("ProjectDeleted", ofProject);
/** The lead wants threads. They are in its conversation (`threadId`), where the user can start them. */
export const ProjectThreadsProposed = Schema.TaggedStruct("ProjectThreadsProposed", {
  ...ofProject,
  threadId: Schema.String,
  turnId: Schema.String,
  note: Schema.String,
  items: Schema.Array(Schema.Struct({ itemId: Schema.String, ...ProjectRequest.fields })),
});
export const ProjectThreadChanged = Schema.TaggedStruct("ProjectThreadChanged", {
  ...ofProject,
  itemId: Schema.String,
  change: ProjectThreadChange,
});
export const ProjectTimerSet = Schema.TaggedStruct("ProjectTimerSet", { ...ofProject, timer: ProjectTimer });
/** Its time has come, or the user no longer has the lead wait. */
export const ProjectTimerCleared = Schema.TaggedStruct("ProjectTimerCleared", {
  ...ofProject,
  timerId: Schema.String,
});
export const ProjectActionsProposed = Schema.TaggedStruct("ProjectActionsProposed", {
  ...ofProject,
  threadId: Schema.String,
  turnId: Schema.String,
  note: Schema.String,
  actions: Schema.Array(
    Schema.Struct({
      actionId: Schema.String,
      summary: Schema.String,
      reason: Schema.String,
      action: ProjectAction,
    }),
  ),
});
/** The user has decided on a proposed action, and the server recorded its outcome if approved. */
export const ProjectActionSettled = Schema.TaggedStruct("ProjectActionSettled", {
  ...ofProject,
  actionId: Schema.String,
  decision: Schema.Literals(["approved", "declined"]),
  outcome: Schema.NullOr(ProjectActionOutcome),
});
export const ProjectActionsNotified = Schema.TaggedStruct("ProjectActionsNotified", {
  ...ofProject,
  actionIds: Schema.Array(Schema.String),
});
export const ProjectApprovalsNotified = Schema.TaggedStruct("ProjectApprovalsNotified", {
  ...ofProject,
  requestIds: Schema.Array(Schema.String),
});
/** Every version of a memo stays in the log, for as long as the project is there. */
export const ProjectMemoSaved = Schema.TaggedStruct("ProjectMemoSaved", {
  ...ofProject,
  memoId: Schema.String,
  title: Schema.String,
  text: Schema.String,
  /** The thread whose agent wrote it; null for the user. */
  by: Schema.NullOr(Schema.String),
});
export const ProjectMemoDeleted = Schema.TaggedStruct("ProjectMemoDeleted", { ...ofProject, memoId: Schema.String });
/** The server had a look at the project. A `report` is in the lead's conversation (`threadId`). */
export const ProjectPatrolled = Schema.TaggedStruct("ProjectPatrolled", {
  ...ofProject,
  threadId: Schema.String,
  seen: Schema.String,
  /** Null if there was nothing to tell. */
  report: Schema.NullOr(Schema.String),
});

/** They are the only events with a `projectId`. */
export const ProjectEvents = [
  ProjectCreated,
  ProjectUpdated,
  ProjectPaused,
  ProjectUsageResumeChanged,
  ProjectDeleted,
  ProjectThreadsProposed,
  ProjectThreadChanged,
  ProjectTimerSet,
  ProjectTimerCleared,
  ProjectActionsProposed,
  ProjectActionSettled,
  ProjectActionsNotified,
  ProjectApprovalsNotified,
  ProjectMemoSaved,
  ProjectMemoDeleted,
  ProjectPatrolled,
] as const;
export const ProjectEvent = Schema.Union(ProjectEvents);
export type ProjectEvent = typeof ProjectEvent.Type;

/** `present` without its undefined fields, which would take the place of what is there. */
const defined = <A extends object>(present: A): { [K in keyof A]?: Exclude<A[K], undefined> } =>
  Object.fromEntries(Object.entries(present).filter(([, value]) => value !== undefined)) as {
    [K in keyof A]?: Exclude<A[K], undefined>;
  };

/** The project after an event of its own; the same one if the event changes nothing in it. */
const applyToProject = (project: ProjectState, event: ProjectEvent, seq: number, at: string): ProjectState => {
  switch (event._tag) {
    case "ProjectUpdated": {
      const { _tag, projectId: _, settings, ...own } = event;
      const retold = [own.goal, own.instructions, own.repositoryIds].some((told) => told !== undefined);
      return {
        ...project,
        ...defined(own),
        settings: settings === undefined ? project.settings : { ...project.settings, ...defined(settings) },
        briefVersion: project.briefVersion + (retold ? 1 : 0),
      };
    }
    case "ProjectPaused":
      return { ...project, paused: event.by, usageResume: event.by === "usage" ? project.usageResume : null };
    case "ProjectUsageResumeChanged":
      return { ...project, usageResume: event.resume };
    case "ProjectThreadsProposed": {
      const { turnId, note, items } = event;
      const threads = items.map((item): ProjectThread => ({
        ...item,
        stage: "proposed",
        threadId: null,
        held: null,
        batch: turnId,
        note,
        awaitedUntil: null,
        declared: null,
        report: null,
        fixes: [],
        completed: null,
        createdAt: at,
      }));
      return { ...project, threads: [...project.threads, ...threads] };
    }
    case "ProjectThreadChanged":
      return {
        ...project,
        threads: project.threads.map((item) =>
          item.itemId === event.itemId ? { ...item, ...defined(event.change) } : item,
        ),
      };
    case "ProjectTimerSet":
      return { ...project, timers: [...project.timers, event.timer] };
    case "ProjectTimerCleared":
      return { ...project, timers: project.timers.filter(({ timerId }) => timerId !== event.timerId) };
    case "ProjectActionsProposed": {
      const { turnId, note, actions } = event;
      const added = actions.map((item): ProjectActionProposal => ({
        ...item,
        batch: turnId,
        note,
        decision: null,
        outcome: null,
        notified: false,
      }));
      return { ...project, actions: [...project.actions, ...added] };
    }
    case "ProjectActionSettled":
      return {
        ...project,
        actions: project.actions.map((proposal) =>
          proposal.actionId === event.actionId
            ? { ...proposal, decision: event.decision, outcome: event.outcome }
            : proposal,
        ),
      };
    case "ProjectActionsNotified": {
      const notified = new Set(event.actionIds);
      return {
        ...project,
        actions: project.actions.map((proposal) =>
          notified.has(proposal.actionId) ? { ...proposal, notified: true } : proposal,
        ),
      };
    }
    case "ProjectApprovalsNotified": {
      const existing = new Set(project.notifiedApprovals);
      const added = event.requestIds.filter((id) => !existing.has(id));
      return added.length === 0 ? project : { ...project, notifiedApprovals: [...project.notifiedApprovals, ...added] };
    }
    case "ProjectMemoSaved": {
      const { memoId, title, by } = event;
      const memo = { memoId, title, version: seq, updatedAt: at, updatedBy: by };
      const others = project.memos.filter((other) => other.memoId !== memoId);
      return { ...project, memos: [memo, ...others] };
    }
    case "ProjectMemoDeleted":
      return { ...project, memos: project.memos.filter(({ memoId }) => memoId !== event.memoId) };
    case "ProjectPatrolled": {
      const report = [project.patrol.report, event.report].filter((part) => part !== null).join("\n\n") || null;
      return { ...project, patrol: { at, seen: event.seen, report } };
    }
    case "ProjectCreated":
    case "ProjectDeleted":
      return project;
  }
};

/** The projects after an event of one of them. */
export const applyProjectEvent = (
  projects: ReadonlyMap<string, ProjectState>,
  event: ProjectEvent,
  seq: number,
  at: string,
): ReadonlyMap<string, ProjectState> => {
  const next = new Map(projects);
  if (event._tag === "ProjectCreated") {
    const { _tag, ...created } = event;
    return next.set(event.projectId, {
      ...created,
      instructions: "",
      briefVersion: 1,
      paused: null,
      usageResume: null,
      threads: [],
      timers: [],
      actions: [],
      notifiedApprovals: [],
      memos: [],
      patrol: { at: null, seen: "", report: null },
      createdSeq: seq,
    });
  }
  const project = projects.get(event.projectId);
  if (project === undefined) return projects;
  if (event._tag === "ProjectDeleted") {
    next.delete(event.projectId);
    return next;
  }
  return next.set(event.projectId, applyToProject(project, event, seq, at));
};

/** The projects after a message to an agent of one of them (`thread`), who goes to work with it. */
export const applyMessageToProject = (
  projects: ReadonlyMap<string, ProjectState>,
  { threadId, project: part }: ThreadState,
  { gitAction }: { readonly gitAction?: GitAction | undefined },
): ReadonlyMap<string, ProjectState> => {
  const project = part === null ? undefined : projects.get(part.projectId);
  if (part === null || project === undefined) return projects;
  if (part.role === "lead") {
    // It is told with the message.
    if (project.patrol.report === null) return projects;
    return new Map(projects).set(part.projectId, { ...project, patrol: { ...project.patrol, report: null } });
  }
  const threads = project.threads.map((item) =>
    item.threadId === threadId
      ? {
          ...item,
          declared: null,
          report: null,
          completed: null,
          // Whoever else writes to it has seen what it could not repair. A review is not to be addressed twice all the same.
          fixes: item.fixes.some(({ action }) => action === gitAction)
            ? item.fixes
            : item.fixes.flatMap((fix) => (fix.action === "addressReview" ? [{ ...fix, count: 0 }] : [])),
        }
      : item,
  );
  return new Map(projects).set(part.projectId, { ...project, threads });
};

// What the state says

export const orderedProjects = (workspace: Pick<WorkspaceState, "projects">): ReadonlyArray<ProjectState> =>
  [...workspace.projects.values()].sort((a, b) => a.createdSeq - b.createdSeq);

/** The project that the thread is of, and what it is there. */
export const projectOf = (
  workspace: Pick<WorkspaceState, "projects">,
  { project }: Pick<ThreadState, "project">,
): ProjectState | undefined => (project === null ? undefined : workspace.projects.get(project.projectId));

/** The entry of a thread in its project; undefined for the lead. */
export const projectThreadOf = (
  workspace: Pick<WorkspaceState, "projects">,
  thread: Pick<ThreadState, "project" | "threadId">,
): ProjectThread | undefined =>
  projectOf(workspace, thread)?.threads.find(({ threadId }) => threadId === thread.threadId);

/** The project whose folder is at `path`, where its lead works. */
export const projectAt = (workspace: Pick<WorkspaceState, "projects">, path: string): ProjectState | undefined =>
  [...workspace.projects.values()].find(({ folder }) => folder === path);

/** The project that each worktree works for, by the worktree's id. */
export const projectWorktrees = (
  workspace: Pick<WorkspaceState, "projects" | "threads">,
): ReadonlyMap<string, ProjectState> => {
  const found = new Map<string, ProjectState>();
  for (const project of workspace.projects.values()) {
    for (const { threadId } of project.threads) {
      const worktreeId = threadId === null ? null : workspace.threads.get(threadId)?.worktreeId;
      if (worktreeId != null) found.set(worktreeId, project);
    }
  }
  return found;
};

/** How a project's thread stands for the user, those that they have to see to first. */
export const ProjectThreadStatuses = ["needsYou", "review", "working", "waiting", "proposed", "completed"] as const;
export const ProjectThreadStatus = Schema.Literals(ProjectThreadStatuses);
export type ProjectThreadStatus = typeof ProjectThreadStatus.Type;

/** The thread has a turn running, or waits for one that it handed work to. */
export const isAtWork = ({ status, delegates }: Pick<ThreadState, "status" | "delegates">): boolean =>
  status === "running" || delegates.length > 0;

/** Null for one that the user declined. */
export const projectThreadStatus = (
  workspace: Pick<WorkspaceState, "threads">,
  project: ProjectState,
  item: ProjectThread,
): ProjectThreadStatus | null => {
  if (item.stage === "declined") return null;
  if (item.stage === "proposed") return "proposed";
  if (item.stage === "waiting") return "waiting";
  if (item.completed !== null) return "completed";
  // It could not be started.
  if (item.threadId === null) return "needsYou";
  const thread = workspace.threads.get(item.threadId);
  // The user deleted it.
  if (thread === undefined) return "completed";
  const pending = [thread.threadId, ...thread.delegates].flatMap(
    (threadId) => workspace.threads.get(threadId)?.pendingApprovals ?? [],
  );
  if (pending.length > 0) {
    if (project.settings.memberApprovals !== "lead") return "needsYou";
    const lead = workspace.threads.get(project.leadId);
    const leadHandling =
      lead?.status === "running" ||
      pending.some(
        ({ requestId, elicitation }) =>
          (elicitation === undefined || (elicitation.fields.length === 0 && elicitation.url === null)) &&
          !project.notifiedApprovals.includes(requestId),
      );
    return leadHandling ? "working" : "needsYou";
  }
  if (item.held !== null) return "waiting";
  if (item.report === null || isAtWork(thread)) return "working";
  switch (item.report.outcome) {
    case "failed":
    case "stopped":
    case "stuck":
      return "needsYou";
    case "decision": {
      // The lead may know the answer. Only what it leaves open is for the user.
      const lead = workspace.threads.get(project.leadId);
      return item.awaitedUntil !== null || lead?.status === "running" ? "working" : "needsYou";
    }
    case "done":
    case "review":
      return "review";
  }
};

/** Those that the lead waits for. */
export const awaitedThreads = ({ threads }: ProjectState): ReadonlyArray<ProjectThread> =>
  threads.filter(({ awaitedUntil, stage }) => awaitedUntil !== null && stage !== "declined");
