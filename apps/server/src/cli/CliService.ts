import { basename } from "node:path";
import { Context, Effect, Layer } from "effect";
import {
  type EffortLevel,
  normalizeCwd,
  orderedProjects,
  placeAt,
  type ProjectState,
  type ProviderKind,
  type ThreadState,
  type WorkspaceState,
  type WorktreeState,
} from "@hiramake/protocol";
import {
  type Caller,
  type CliMessage,
  type CliProject,
  type CliStatus,
  type CliThread,
  type CliWorktree,
  CommandFailed,
  type CreatedWorktree,
} from "@hiramake/protocol/cli";
import { Git } from "../git/Git";
import { WorktreeService } from "../projects/WorktreeService";
import { findWritable, permissionModeOf, ProviderService, type SendError } from "../providers/ProviderService";
import { EventStore } from "../store/EventStore";
import { isFreer } from "./permissionModes";

interface NewThread {
  readonly text: string;
  readonly provider?: ProviderKind | undefined;
  readonly model?: string | undefined;
  readonly effort?: EffortLevel | undefined;
}

type ServiceError =
  | SendError
  | Effect.Error<ReturnType<WorktreeService["Service"]["createWorktree"]>>
  | Effect.Error<ReturnType<WorktreeService["Service"]["discardWorktree"]>>;

const reasonOf = (err: ServiceError): string => {
  switch (err._tag) {
    case "ProjectNotFound":
    case "InvalidProjectPath":
      return `プロジェクトが見つかりません: ${err.cwd}`;
    case "NotAGitRepository":
      return `Git リポジトリではありません: ${err.cwd}`;
    case "WorktreeNotFound":
      return `Worktree が見つかりません: ${err.path}`;
    case "WorktreeInUse":
      return err.use === "threads"
        ? `スレッドがある Worktree は削除できません: ${err.path}`
        : `未コミットの変更または独自のコミットがある Worktree は削除できません: ${err.path}`;
    case "ThreadNotFound":
      return `スレッドが見つかりません: ${err.threadId}`;
    case "ThreadArchived":
      return `Worktree が削除されたスレッドには送信できません: ${err.threadId}`;
    case "TurnInProgress":
      return `スレッドは実行中です: ${err.threadId}`;
    case "AttachmentNotFound":
      return `添付ファイルが見つかりません: ${err.id}`;
    case "WorktreeCreationFailed":
    case "WorktreeRemovalFailed":
    case "ProviderUnavailable":
      return err.message;
  }
};

const failed = (message: string) => new CommandFailed({ message });
const explained = Effect.mapError((err: ServiceError) => failed(reasonOf(err)));

const toProject = ({ cwd, branch }: ProjectState): CliProject => ({ name: basename(cwd), path: cwd, branch });

const toThread = (thread: ThreadState): CliThread => ({
  id: thread.threadId,
  title: thread.title,
  provider: thread.provider,
  model: thread.model,
  status: thread.pendingApprovals.length > 0 ? "waiting" : thread.status,
  path: thread.cwd,
  queuedMessages: thread.queuedMessages.length,
});

/** A project's own folder, without a `worktree`, or one of its worktrees. */
const toWorktree = (workspace: WorkspaceState, project: ProjectState, worktree: WorktreeState | null): CliWorktree => ({
  path: worktree?.path ?? project.cwd,
  branch: (worktree ?? project).branch,
  project: basename(project.cwd),
  main: worktree === null,
  setup: worktree?.setup?.status ?? null,
  threads: [...workspace.threads.values()].filter(
    (thread) => thread.projectId === project.projectId && thread.worktreeId === (worktree?.worktreeId ?? null),
  ).length,
});

/**
 * What `hrmk` can do, and for whom. The user may do all of it, and so may an agent whose turn the user asked for. In a
 * turn that another agent asked for, an agent can only look: otherwise agents could keep each other going, and start
 * ever more of them, with no user in between.
 */
export class CliService extends Context.Service<
  CliService,
  {
    status(caller: Caller): Effect.Effect<CliStatus, CommandFailed>;
    readonly listProjects: Effect.Effect<ReadonlyArray<CliProject>>;
    listWorktrees(caller: Caller, project?: string): Effect.Effect<ReadonlyArray<CliWorktree>, CommandFailed>;
    createWorktree(
      caller: Caller,
      input: {
        readonly project?: string | undefined;
        readonly branch?: string | undefined;
        readonly thread?: NewThread | undefined;
      },
    ): Effect.Effect<CreatedWorktree, CommandFailed>;
    discardWorktree(caller: Caller, path: string): Effect.Effect<{ path: string }, CommandFailed>;
    /** The newest first. */
    listThreads(caller: Caller, project?: string): Effect.Effect<ReadonlyArray<CliThread>, CommandFailed>;
    startThread(
      caller: Caller,
      input: NewThread & { readonly path?: string | undefined },
    ): Effect.Effect<{ threadId: string; path: string }, CommandFailed>;
    sendMessage(caller: Caller, threadId: string, text: string): Effect.Effect<{ thread: CliThread }, CommandFailed>;
    readThread(
      threadId: string,
      last: number,
    ): Effect.Effect<{ thread: CliThread; messages: ReadonlyArray<CliMessage> }, CommandFailed>;
  }
>()("hiramake/server/CliService") {
  static readonly layer = Layer.effect(
    CliService,
    Effect.gen(function* () {
      const store = yield* EventStore;
      const git = yield* Git;
      const providers = yield* ProviderService;
      const worktrees = yield* WorktreeService;

      const findThread = (workspace: WorkspaceState, threadId: string) => {
        const thread = workspace.threads.get(threadId);
        return thread === undefined
          ? Effect.fail(failed(`スレッドが見つかりません: ${threadId}`))
          : Effect.succeed(thread);
      };

      /** The project and worktree the caller is in. Nothing if they were removed. */
      const placeOf = Effect.fnUntraced(function* (workspace: WorkspaceState, caller: Caller) {
        const cwd = caller._tag === "Terminal" ? caller.cwd : (yield* findThread(workspace, caller.threadId)).cwd;
        return placeAt(workspace, cwd);
      });

      /** The project of that name or folder, or the caller's own. */
      const findProject = Effect.fnUntraced(function* (
        workspace: WorkspaceState,
        caller: Caller,
        named: string | undefined,
      ) {
        if (named === undefined) {
          const place = yield* placeOf(workspace, caller);
          return (
            place?.project ?? (yield* failed("プロジェクトのフォルダ内ではありません。--project で指定してください"))
          );
        }
        const at = placeAt(workspace, named);
        if (at !== undefined) return at.project;
        const [project, ...others] = orderedProjects(workspace).filter(({ cwd }) => basename(cwd) === named);
        if (project === undefined) return yield* failed(`プロジェクトが見つかりません: ${named}`);
        if (others.length === 0) return project;
        const paths = [project, ...others].map(({ cwd }) => cwd).join(", ");
        return yield* failed(`「${named}」というプロジェクトが複数あります。パスで指定してください: ${paths}`);
      });

      const askedBy = (threadId: string) =>
        Effect.map(store.threadEvents(threadId, 0), (events) => {
          const message = events.findLast(({ event }) => event._tag === "TurnStarted" || event._tag === "TurnSteered");
          return message !== undefined && "fromThread" in message.event ? (message.event.fromThread ?? null) : null;
        });

      /** The caller's thread, if it is one, once it is known that the user asked for what it does. */
      const askedByUser = Effect.fnUntraced(function* (caller: Caller) {
        if (caller._tag === "Terminal") return null;
        const thread = yield* findThread(yield* store.workspace, caller.threadId);
        const other = yield* askedBy(caller.threadId);
        if (other === null) return thread;
        return yield* failed(
          `このターンはユーザーではなく別のスレッド（${other}）のエージェントから依頼されたものであるため、作成・送信・削除はできません。必要であればユーザーに伝えてください`,
        );
      });

      const status = Effect.fn("CliService.status")(function* (caller: Caller) {
        const workspace = yield* store.workspace;
        const thread = caller._tag === "Thread" ? yield* findThread(workspace, caller.threadId) : null;
        const place = yield* placeOf(workspace, caller);
        const base =
          place?.worktree == null
            ? undefined
            : yield* git
                .baseBranch(place.project.cwd, place.worktree.branch)
                .pipe(Effect.orElseSucceed(() => undefined));
        return {
          project: place === undefined ? null : toProject(place.project),
          worktree: place === undefined ? null : toWorktree(workspace, place.project, place.worktree),
          baseBranch: base ?? null,
          thread: thread === null ? null : toThread(thread),
          askedBy: thread === null ? null : yield* askedBy(thread.threadId),
        };
      });

      const listWorktrees = Effect.fn("CliService.listWorktrees")(function* (caller: Caller, named?: string) {
        const workspace = yield* store.workspace;
        const project = yield* findProject(workspace, caller, named);
        const own = [...workspace.worktrees.values()]
          .filter(({ projectId, removed }) => projectId === project.projectId && !removed)
          .sort((a, b) => a.createdSeq - b.createdSeq);
        return [null, ...own].map((worktree) => toWorktree(workspace, project, worktree));
      });

      const start = Effect.fnUntraced(function* (from: ThreadState | null, cwd: string, thread: NewThread) {
        const { text, provider = from?.provider ?? "claude", model, effort } = thread;
        const { threadId } = yield* providers
          .startThread({
            provider,
            cwd,
            model,
            effort,
            initialMessage: { text, fromThread: from?.threadId },
            // An agent must not get around what it has to ask for by having another do it.
            permissionModeLimit: from === null ? undefined : permissionModeOf(yield* store.workspace, from),
          })
          .pipe(explained);
        return threadId;
      });

      const createWorktree = Effect.fn("CliService.createWorktree")(function* (
        caller: Caller,
        { project: named, branch, thread }: Parameters<CliService["Service"]["createWorktree"]>[1],
      ) {
        const from = yield* askedByUser(caller);
        const project = yield* findProject(yield* store.workspace, caller, named);
        const created = yield* worktrees.createWorktree(project.cwd, { branch }).pipe(explained);
        const base = yield* git.baseBranch(project.cwd, created.branch).pipe(Effect.orElseSucceed(() => undefined));
        const threadId =
          thread === undefined
            ? null
            : yield* start(from, created.path, thread).pipe(
                // Nothing was done in it yet, and whoever asked again would get a second one.
                Effect.tapError(() => Effect.ignore(worktrees.discardWorktree(created.path))),
              );
        return { path: created.path, branch: created.branch, baseBranch: base ?? null, threadId };
      });

      const discardWorktree = Effect.fn("CliService.discardWorktree")(function* (caller: Caller, path: string) {
        yield* askedByUser(caller);
        yield* worktrees.discardWorktree(path).pipe(explained);
        return { path: normalizeCwd(path) };
      });

      const listThreads = Effect.fn("CliService.listThreads")(function* (caller: Caller, named?: string) {
        const workspace = yield* store.workspace;
        const { projectId } = yield* findProject(workspace, caller, named);
        return [...workspace.threads.values()]
          .filter((thread) => thread.projectId === projectId)
          .sort((a, b) => b.createdSeq - a.createdSeq)
          .map(toThread);
      });

      const startThread = Effect.fn("CliService.startThread")(function* (
        caller: Caller,
        { path, ...thread }: Parameters<CliService["Service"]["startThread"]>[1],
      ) {
        const from = yield* askedByUser(caller);
        const workspace = yield* store.workspace;
        const place = path === undefined ? yield* placeOf(workspace, caller) : placeAt(workspace, path);
        if (place === undefined) {
          return yield* failed(`プロジェクトのフォルダでも Worktree でもありません: ${path ?? "現在の場所"}`);
        }
        const cwd = place.worktree?.path ?? place.project.cwd;
        return { threadId: yield* start(from, cwd, thread), path: cwd };
      });

      const sendMessage = Effect.fn("CliService.sendMessage")(function* (
        caller: Caller,
        threadId: string,
        text: string,
      ) {
        const from = yield* askedByUser(caller);
        if (from?.threadId === threadId) return yield* failed("自分のスレッドには送信できません");
        const workspace = yield* store.workspace;
        const to = yield* findWritable(workspace, threadId).pipe(explained);
        if (from !== null && isFreer(permissionModeOf(workspace, to), permissionModeOf(workspace, from))) {
          return yield* failed(
            "送信先のスレッドは、このスレッドより広い権限モードで動いているため送信できません。ユーザーに伝えてください",
          );
        }
        yield* providers.queueMessage(threadId, { text, fromThread: from?.threadId }).pipe(explained);
        return { thread: toThread(yield* findThread(yield* store.workspace, threadId)) };
      });

      const readThread = Effect.fn("CliService.readThread")(function* (threadId: string, last: number) {
        const thread = yield* findThread(yield* store.workspace, threadId);
        const messages = (yield* store.threadEvents(threadId, 0)).flatMap(({ at, event }): Array<CliMessage> => {
          switch (event._tag) {
            case "TurnStarted":
            case "TurnSteered":
              return [{ from: "user", fromThread: event.fromThread ?? null, text: event.text, at }];
            case "MessageCompleted":
              return event.parentToolUseId === undefined && event.text !== ""
                ? [{ from: "agent", fromThread: null, text: event.text, at }]
                : [];
            default:
              return [];
          }
        });
        return { thread: toThread(thread), messages: messages.slice(-Math.max(1, last)) };
      });

      return CliService.of({
        status,
        listProjects: Effect.map(store.workspace, (workspace) => orderedProjects(workspace).map(toProject)),
        listWorktrees,
        createWorktree,
        discardWorktree,
        listThreads,
        startThread,
        sendMessage,
        readThread,
      });
    }),
  );
}
