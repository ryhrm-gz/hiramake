import { Equal, Option, Schema, Stream } from "effect";
import {
  type AppEvent,
  applyStoredEvent,
  emptyWorkspace,
  type EventMessage,
  fromSnapshot,
  hasInitialBranch,
  repositoryName,
  type ThreadNotice,
  type NotificationMessage,
  type ThreadState,
  type WaitingThreads,
  type WorkspaceState,
} from "@hiramake/protocol";
import { serverMessages } from "../host/ServerLanguage";

interface State {
  readonly workspace: WorkspaceState;
  readonly waiting: WaitingThreads["threads"];
  /** What the agent said last in the turn that runs in each thread. */
  readonly lastWords: ReadonlyMap<string, string>;
}

/**
 * What the user should hear of, out of what `EventStore.stream` gives: the threads that wait for them, at first and
 * whenever these change, and a notice of each request, and of each turn that ends without the user having ended it.
 */
export const notifications = <E, R>(events: Stream.Stream<EventMessage, E, R>) =>
  events.pipe(Stream.mapAccum((): State => ({ workspace: emptyWorkspace, waiting: [], lastWords: new Map() }), follow));

const follow = (state: State, message: EventMessage): readonly [State, ReadonlyArray<NotificationMessage>] => {
  if ("_tag" in message) {
    if (message._tag !== "Snapshot") return [state, []];
    const workspace = fromSnapshot(message);
    const waiting = waitingThreads(workspace);
    return [{ ...state, workspace, waiting }, [{ _tag: "WaitingThreads", threads: waiting }]];
  }
  const { event } = message;
  const workspace = applyStoredEvent(state.workspace, message);
  const waiting = workspace === state.workspace ? state.waiting : waitingThreads(workspace);
  const notice = noticeOf(event, workspace, state.lastWords);
  return [
    { workspace, waiting, lastWords: nextLastWords(state.lastWords, event) },
    [
      ...(Equal.equals(waiting, state.waiting) ? [] : [{ _tag: "WaitingThreads" as const, threads: waiting }]),
      ...(notice === null ? [] : [notice]),
    ],
  ];
};

const waitingThreads = (workspace: WorkspaceState): WaitingThreads["threads"] =>
  [...workspace.threads.values()]
    .filter((thread) => thread.pendingApprovals.length > 0 && isListed(workspace, thread))
    .sort((a, b) => a.pendingApprovals[0]!.at.localeCompare(b.pendingApprovals[0]!.at))
    .map((thread) => named(workspace, thread))
    // More than one can wait in the same thread, with those that work for it.
    .filter(({ threadId }, i, all) => all.findIndex((other) => other.threadId === threadId) === i);

/** Whether the thread's repository is still there for the user to open it in. */
const isListed = (workspace: WorkspaceState, { repositoryId }: ThreadState): boolean =>
  workspace.repositories.get(repositoryId)?.removed === false;

const named = (workspace: WorkspaceState, thread: ThreadState) => {
  // A delegate goes by the thread that it is shown in.
  const { threadId, title, repositoryId, worktreeId } = workspace.threads.get(thread.delegatedBy ?? "") ?? thread;
  const repository = workspace.repositories.get(repositoryId);
  const worktree = worktreeId === null ? undefined : workspace.worktrees.get(worktreeId);
  const branch =
    worktree === undefined
      ? repository?.branch
      : hasInitialBranch(worktree)
        ? serverMessages()("common.newWorktree")
        : worktree.branch;
  const name = repository === undefined ? null : repositoryName(repository);
  return {
    threadId,
    title: (title ?? serverMessages()("common.newThread")).toWellFormed(),
    place: [name, branch].filter((part) => part != null).join(" · "),
  };
};

const nextLastWords = (lastWords: State["lastWords"], event: AppEvent): State["lastWords"] => {
  switch (event._tag) {
    case "MessageCompleted":
      // What a subagent says is for the agent.
      return event.parentToolUseId === undefined ? new Map(lastWords).set(event.threadId, event.text) : lastWords;
    case "TurnStarted":
    case "TurnCompleted":
    case "ThreadDeleted": {
      if (!lastWords.has(event.threadId)) return lastWords;
      const next = new Map(lastWords);
      next.delete(event.threadId);
      return next;
    }
    default:
      return lastWords;
  }
};

const noticeOf = (event: AppEvent, workspace: WorkspaceState, lastWords: State["lastWords"]): ThreadNotice | null => {
  if (event._tag !== "ApprovalRequested" && event._tag !== "TurnCompleted") return null;
  const thread = workspace.threads.get(event.threadId);
  if (thread === undefined || !isListed(workspace, thread)) return null;
  const notice = (kind: ThreadNotice["kind"], text: string): ThreadNotice => ({
    _tag: "ThreadNotice",
    ...named(workspace, thread),
    kind,
    text: plain(text),
  });
  if (event._tag === "ApprovalRequested") {
    const { elicitation } = event;
    if (elicitation !== undefined) return notice("question", `${elicitation.server}: ${elicitation.message}`);
    const question = questionOf(event.input);
    return question === null ? notice("approval", requestText(event)) : notice("question", question);
  }
  // The agent it works for hears of it, and the user of that one once nothing is under way for it any more.
  if (thread.delegatedBy !== null) return null;
  // Also when the server had to end its turn, which the user did not do.
  const reached = thread.usageStop?.reached;
  if (reached != null) {
    const tr = serverMessages();
    const window = tr(reached.window === "fiveHour" ? "usage.fiveHour" : "usage.weekly");
    return notice("completed", tr("notification.usageStopped", { window, percent: reached.remaining }));
  }
  switch (event.status) {
    case "completed":
      if (thread.delegates.length > 0) return null;
      return notice("completed", lastWords.get(event.threadId) ?? "");
    case "error":
      return notice("failed", event.error ?? "");
    case "interrupted":
      return null;
  }
};

const Questions = Schema.Struct({ questions: Schema.NonEmptyArray(Schema.Struct({ question: Schema.String })) });
const decodeQuestions = Schema.decodeUnknownOption(Questions);

/** The first question of a tool that asks the user (`AskUserQuestion`). */
const questionOf = (input: unknown): string | null =>
  Option.match(decodeQuestions(input), { onNone: () => null, onSome: ({ questions }) => questions[0].question });

/** What a tool is about to work on, under the names the agents have for it. */
const Target = Schema.Union([
  Schema.Struct({ command: Schema.String }),
  Schema.Struct({ file_path: Schema.String }),
  Schema.Struct({ path: Schema.String }),
  Schema.Struct({ url: Schema.String }),
]);
const decodeTarget = Schema.decodeUnknownOption(Target);

const requestText = ({
  toolName,
  input,
  reason,
}: Extract<AppEvent, { readonly _tag: "ApprovalRequested" }>): string => {
  if (toolName === "ExitPlanMode") return serverMessages()("notification.reviewPlan");
  const target = Option.map(decodeTarget(input), (found) => Object.values(found)[0]);
  const detail = Option.getOrElse(target, () => reason);
  return detail === undefined ? toolName : `${toolName}: ${detail}`;
};

/** More than a notification has room for. */
const MAX_TEXT_CHARS = 300;

/**
 * Without the Markdown that would only be in the way, on one line. A character cut in half would make the JSON one that
 * the app cannot read, hence `toWellFormed`, for the title too.
 */
export const plain = (text: string): string =>
  text
    .replace(/^\s*(#+|>|```.*$)\s*/gm, "")
    .replace(/\*\*|`/g, "")
    .replace(/[\s\p{Cc}]+/gu, " ")
    .trim()
    .slice(0, MAX_TEXT_CHARS)
    .toWellFormed();
