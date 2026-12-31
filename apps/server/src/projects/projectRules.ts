import { Option, Schema } from "effect";
import {
  checksState,
  type GitAction,
  isAtWork,
  type PendingApproval,
  type ProjectFix,
  type ProjectState,
  type ProjectThread,
  type PullRequest,
  type WorkspaceState,
} from "@hiramake/protocol";

/** What the server does by itself in a project, as far as it can be told from the state alone. */

/** How long the lead waits for a thread before it is told how far that is. */
export const WAIT_MILLIS = 2 * 60 * 60 * 1000;
/** How often in a row a thread tries to repair the same thing. */
export const MAX_FIXES = 3;

/** Whether the server still has something to do for the thread. */
export const isFollowed = ({ stage, completed }: ProjectThread): boolean => stage === "started" && completed === null;

/** One that was cut short waits for the user, who stopped it or closed the app. The lead can't do anything about it. */
const isCutShort = ({ report }: ProjectThread): boolean => report?.outcome === "stopped";

const halts = ({ report }: ProjectThread): boolean =>
  report !== null && (report.outcome === "decision" || report.outcome === "failed" || report.outcome === "stuck");

/** The threads that the lead is to hear of now, of those it waits for. */
export const resultsDue = (
  { threads }: ProjectState,
  now: number,
): { readonly ended: ReadonlyArray<ProjectThread>; readonly overdue: ReadonlyArray<ProjectThread> } => {
  const awaited = threads.filter(
    (item) => item.awaitedUntil !== null && (item.stage === "waiting" || item.stage === "started") && !isCutShort(item),
  );
  const batches = Map.groupBy(awaited, ({ batch }) => batch);
  const ended = [...batches.values()].flatMap((items) => {
    const over = items.filter(({ report, held }) => report !== null && held === null);
    // All at once, so that the lead does not go over the same again and again, unless one needs it to go on.
    return over.length === items.length || over.some(halts) ? over : [];
  });
  const overdue = awaited.filter(
    ({ stage, report, awaitedUntil }) => stage === "started" && report === null && Date.parse(awaitedUntil!) <= now,
  );
  return { ended, overdue };
};

/** How many more threads of the project can go to work now. */
export const roomIn = (workspace: Pick<WorkspaceState, "threads">, { threads, settings }: ProjectState): number => {
  const atWork = threads.filter(({ threadId }) => {
    const thread = workspace.threads.get(threadId ?? "");
    return thread !== undefined && isAtWork(thread);
  });
  return Math.max(0, settings.maxRunning - atWork.length);
};

/** What goes to work next, as there is room: first those that are to go on, then the new ones, in their order. */
export const nextToWork = (workspace: Pick<WorkspaceState, "threads">, project: ProjectState) => {
  if (project.paused !== null) return [];
  const goOn = project.threads.filter((item) => {
    const thread = workspace.threads.get(item.threadId ?? "");
    return item.held !== null && thread !== undefined && !isAtWork(thread);
  });
  const fresh = project.threads.filter(({ stage }) => stage === "waiting");
  return [...goOn, ...fresh].slice(0, roomIn(workspace, project));
};

/** What is wrong with the pull request that its thread can repair. `none`: nothing. Undefined while that is not known. */
export const troubleOf = (
  pullRequest: PullRequest,
): { readonly action: GitAction; readonly key: string } | "none" | undefined => {
  const { headOid, localOid, checks, review, reviews, mergeState } = pullRequest;
  // GitHub does not have the last commit yet, or the worktree does not.
  if (pullRequest.state !== "open" || headOid !== localOid) return undefined;
  if (mergeState === "conflicts") return { action: "resolveConflicts", key: headOid };
  const failed = checks.filter(({ status }) => status === "failed").map(({ name, url }) => `${name} ${url ?? ""}`);
  if (checks.some(({ status }) => status === "pending")) return undefined;
  if (checksState(pullRequest) === "failed") {
    return { action: "fixChecks", key: [headOid, ...failed.toSorted()].join("\n") };
  }
  const open = reviews.filter(({ verdict }) => verdict !== "approved");
  if (review === "changesRequested" || open.length > 0) {
    // Not by the commit: GitHub shows a review until there is another one, also once it was addressed.
    return { action: "addressReview", key: JSON.stringify(open) };
  }
  return "none";
};

/** What to do about the trouble of a thread's pull request, after `fixes`. */
export const answerTo = (
  fixes: ReadonlyArray<ProjectFix>,
  { action, key }: { readonly action: GitAction; readonly key: string },
): { readonly _tag: "Fix"; readonly fix: ProjectFix } | { readonly _tag: "GiveUp" } | { readonly _tag: "Leave" } => {
  const last = fixes.find((fix) => fix.action === action);
  if (last === undefined) return { _tag: "Fix", fix: { action, key, count: 1 } };
  if (last.key === key) return { _tag: action === "addressReview" ? "Leave" : "GiveUp" };
  return last.count >= MAX_FIXES ? { _tag: "GiveUp" } : { _tag: "Fix", fix: { action, key, count: last.count + 1 } };
};

/** What is left of `fixes` once the pull request is in order. */
export const settledFixes = (fixes: ReadonlyArray<ProjectFix>): ReadonlyArray<ProjectFix> =>
  // Reviewers that are programs may never run out of remarks, so those are still counted.
  fixes.filter(({ action }) => action === "addressReview");

const QuestionsSchema = Schema.fromJsonString(
  Schema.Struct({
    questions: Schema.NonEmptyArray(
      Schema.Struct({
        question: Schema.String,
        options: Schema.optional(
          Schema.Array(Schema.Struct({ label: Schema.String, description: Schema.optional(Schema.String) })),
        ),
        multiSelect: Schema.optional(Schema.Boolean),
      }),
    ),
  }),
);
const decodeQuestions = Schema.decodeUnknownOption(QuestionsSchema);

export type ClassifiedApproval =
  | { readonly kind: "form" }
  | {
      readonly kind: "question";
      readonly questions: ReadonlyArray<{
        readonly question: string;
        readonly options?:
          ReadonlyArray<{ readonly label: string; readonly description?: string | undefined }> | undefined;
        readonly multiSelect?: boolean | undefined;
      }>;
    }
  | { readonly kind: "approval" };

/** Classifies a pending approval into a user-only MCP form, an AskUserQuestion, or a tool approval. */
export const classifyApproval = (approval: PendingApproval): ClassifiedApproval => {
  if (approval.elicitation !== undefined) {
    const { fields, url } = approval.elicitation;
    if (fields.length > 0 || url !== null) return { kind: "form" };
    return { kind: "approval" };
  }
  const asked = decodeQuestions(approval.inputJson);
  if (Option.isSome(asked)) return { kind: "question", questions: asked.value.questions };
  return { kind: "approval" };
};

export interface MemberPendingApproval {
  readonly item: ProjectThread;
  readonly askerThreadId: string;
  readonly approval: PendingApproval;
  readonly classified: ClassifiedApproval;
}

/** All pending approvals across a project's member threads and their delegates. */
export const memberPendingApprovals = (
  workspace: Pick<WorkspaceState, "threads">,
  project: ProjectState,
): ReadonlyArray<MemberPendingApproval> =>
  project.threads.flatMap((item) => {
    const member = item.threadId === null ? undefined : workspace.threads.get(item.threadId);
    if (member === undefined) return [];
    const askers = [member, ...member.delegates.flatMap((delegateId) => workspace.threads.get(delegateId) ?? [])];
    return askers.flatMap((asker) =>
      asker.pendingApprovals.map((approval) => ({
        item,
        askerThreadId: asker.threadId,
        approval,
        classified: classifyApproval(approval),
      })),
    );
  });
