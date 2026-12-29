import { Context, Effect, Layer } from "effect";
import {
  type AppEvent,
  type EffortLevel,
  formatModelMention,
  type ModelMention,
  normalizeCwd,
  orderedProjects,
  placeAt,
  projectName,
  type ProjectState,
  type ProviderKind,
  ProviderKinds,
  type ThreadState,
  type UsageStop,
  type WorkspaceState,
  type WorktreeState,
} from "@hiramake/protocol";
import {
  type Caller,
  type CliMessage,
  type CliProject,
  type CliStatus,
  type CliThread,
  type CliUsage,
  type CliWorktree,
  CommandFailed,
  type CreatedWorktree,
  type Delegated,
} from "@hiramake/protocol/cli";
import { Git } from "../git/Git";
import { WorktreeService } from "../projects/WorktreeService";
import { findWritable, permissionModeOf, ProviderService, type SendError } from "../providers/ProviderService";
import { UsageService } from "../providers/UsageService";
import { leftAt, UsageStops } from "../providers/UsageStops";
import { EventStore } from "../store/EventStore";
import { isFreer } from "./permissionModes";

interface NewThread {
  readonly text: string;
  readonly provider?: ProviderKind | undefined;
  readonly model?: string | undefined;
  readonly effort?: EffortLevel | undefined;
}

/** How often the agents may hand work to each other on one message of the user's, or they could go on forever. */
const MAX_DELEGATIONS = 10;

type ServiceError =
  | SendError
  | Effect.Error<ReturnType<WorktreeService["Service"]["createWorktree"]>>
  | Effect.Error<ReturnType<WorktreeService["Service"]["discardWorktree"]>>;

const reasonOf = (err: ServiceError): string => {
  switch (err._tag) {
    case "ProjectNotFound":
    case "InvalidProjectPath":
      return `Project not found: ${err.cwd}`;
    case "NotAGitRepository":
      return `Not a Git repository: ${err.cwd}`;
    case "WorktreeNotFound":
      return `Worktree not found: ${err.path}`;
    case "WorktreeInUse":
      return err.use === "threads"
        ? `Cannot remove a worktree that has threads: ${err.path}`
        : `Cannot remove a worktree with uncommitted changes or its own commits: ${err.path}`;
    case "ThreadNotFound":
      return `Thread not found: ${err.threadId}`;
    case "ThreadArchived":
      return `Cannot send to a thread whose worktree was removed: ${err.threadId}`;
    case "TurnInProgress":
      return `Thread is already running: ${err.threadId}`;
    case "AttachmentNotFound":
      return `Attachment not found: ${err.id}`;
    case "ProviderUnavailable": {
      const name = err.provider === "claude" ? "Claude Code" : "Antigravity CLI";
      return `${name} is not installed`;
    }
    case "WorktreeTeardownFailed":
      return [
        `The project's teardown command failed, so the worktree was not removed: ${err.path}`,
        err.message,
        err.output.trim(),
      ]
        .filter((line) => line !== "")
        .join("\n");
    case "WorktreeCreationFailed":
    case "WorktreeRemovalFailed":
      return err.message;
  }
};

const isMessage = (event: AppEvent) => event._tag === "TurnStarted" || event._tag === "TurnSteered";

const failed = (message: string) => new CommandFailed({ message });
const explained = Effect.mapError((err: ServiceError) => failed(reasonOf(err)));

const toProject = (project: ProjectState): CliProject => ({
  name: projectName(project),
  path: project.cwd,
  branch: project.branch,
});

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
  project: projectName(project),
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
        readonly title?: string | undefined;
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
    /**
     * Has the model do a part of the work in a thread that is shown in the caller's, and report to the caller. It works
     * in the caller's folder, or with `worktree` in a new one that starts from what is checked out there.
     */
    delegate(
      caller: Caller,
      input: {
        readonly to: ModelMention;
        readonly title: string;
        readonly text: string;
        readonly effort?: EffortLevel | undefined;
        readonly worktree?: boolean | undefined;
      },
    ): Effect.Effect<Delegated, CommandFailed>;
    /** Ends the turn of a thread, and for an agent only that of one that works for it. False if none ran. */
    stopThread(caller: Caller, threadId: string): Effect.Effect<{ stopped: boolean }, CommandFailed>;
    sendMessage(caller: Caller, threadId: string, text: string): Effect.Effect<{ thread: CliThread }, CommandFailed>;
    /** What is used of the user's plan with `provider`, or with the caller's agent; in a terminal, with every agent. */
    usage(caller: Caller, provider?: ProviderKind): Effect.Effect<CliUsage, CommandFailed>;
    /** Has the caller's own thread stop before the user's plan is used up, in place of any stop it had. */
    setUsageStop(caller: Caller, stop: Pick<UsageStop, "lines" | "resume">): Effect.Effect<CliUsage, CommandFailed>;
    clearUsageStop(caller: Caller): Effect.Effect<CliUsage, CommandFailed>;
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
      const usageService = yield* UsageService;
      const usageStops = yield* UsageStops;

      const findThread = (workspace: WorkspaceState, threadId: string) => {
        const thread = workspace.threads.get(threadId);
        return thread === undefined
          ? Effect.fail(failed(`Thread not found: ${threadId}`))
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
            place?.project ?? (yield* failed("Not inside a project directory. Specify --project"))
          );
        }
        const at = placeAt(workspace, named);
        if (at !== undefined) return at.project;
        const [project, ...others] = orderedProjects(workspace).filter((other) => projectName(other) === named);
        if (project === undefined) return yield* failed(`Project not found: ${named}`);
        if (others.length === 0) return project;
        const paths = [project, ...others].map(({ cwd }) => cwd).join(", ");
        return yield* failed(`Multiple projects named "${named}". Specify a path: ${paths}`);
      });

      /**
       * What the thread's agent works on: the last message to it, and what came after that. A delegate's report only has it
       * go on, and so does what the server says of the user's plan.
       */
      const sinceMessage = (threadId: string) =>
        Effect.map(store.threadEvents(threadId, 0), (events) => {
          const start = events.findLastIndex(
            ({ event }) => isMessage(event) && event.report === undefined && event.usage === undefined,
          );
          return events.slice(Math.max(start, 0)).map(({ event }) => event);
        });

      const askedBy = (threadId: string) =>
        Effect.map(sinceMessage(threadId), ([message]) =>
          message !== undefined && isMessage(message) ? (message.fromThread ?? null) : null,
        );

      /** The caller's thread, if it is one, once it is known that the user asked for what it does. */
      const askedByUser = Effect.fnUntraced(function* (caller: Caller) {
        if (caller._tag === "Terminal") return null;
        const thread = yield* findThread(yield* store.workspace, caller.threadId);
        const other = yield* askedBy(caller.threadId);
        if (other === null) return thread;
        return yield* failed(
          `This turn was requested by the agent of another thread (${other}), not by the user, so creating, sending, and removing are not allowed. Tell the user if needed`,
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
        { project: named, branch, title, thread }: Parameters<CliService["Service"]["createWorktree"]>[1],
      ) {
        const from = yield* askedByUser(caller);
        // The agent goes on in its own thread, so none in the worktree would give it a title.
        if (from !== null && title === undefined && thread === undefined) {
          return yield* failed(
            "Say what the worktree is for with --title, in a few words and in the user's language: the app lists it by that",
          );
        }
        const project = yield* findProject(yield* store.workspace, caller, named);
        const created = yield* worktrees
          .createWorktree(project.cwd, { branch, title: title?.trim() })
          .pipe(explained);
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
          return yield* failed(`Not a project or worktree directory: ${path ?? "current location"}`);
        }
        const cwd = place.worktree?.path ?? place.project.cwd;
        return { threadId: yield* start(from, cwd, thread), path: cwd };
      });

      const checkDelegations = Effect.fnUntraced(function* (threadId: string) {
        const count = (yield* sinceMessage(threadId)).filter(({ _tag }) => _tag === "DelegateStarted").length;
        if (count < MAX_DELEGATIONS) return;
        return yield* failed(
          `Work was already handed over ${MAX_DELEGATIONS} times since the user's last message. Tell the user how far it is and ask how to go on`,
        );
      });

      /** A worktree for a delegate of `from`, which starts from what is checked out in the folder of `from`. */
      const ownWorktree = Effect.fnUntraced(function* (from: ThreadState) {
        const place = placeAt(yield* store.workspace, from.cwd);
        if (place === undefined) return yield* failed("Not inside a project directory: no worktree can be created");
        const { path, branch } = yield* worktrees.createWorktree(place.project.cwd, { from: from.cwd }).pipe(explained);
        return { path, branch };
      });

      /** Fails for a model that the provider does not have, if it can tell which it has. */
      const checkModel = Effect.fnUntraced(function* (to: ModelMention) {
        const { providers: catalog } = yield* providers.listProviderModels();
        const models = catalog.find(({ provider }) => provider === to.provider)?.models ?? [];
        if (models.length === 0 || models.some(({ id }) => id === to.model)) return;
        const known = models.map(({ id }) => formatModelMention({ provider: to.provider, model: id })).join(", ");
        return yield* failed(`Model not found: ${formatModelMention(to)}. Available: ${known}`);
      });

      const delegate = Effect.fn("CliService.delegate")(function* (
        caller: Caller,
        { to, title, text, effort, worktree = false }: Parameters<CliService["Service"]["delegate"]>[1],
      ) {
        const from = yield* askedByUser(caller);
        if (from === null) return yield* failed("Only the agent of a thread can delegate. Use `hrmk thread start`");
        if (from.delegatedBy !== null) return yield* failed("Work that was handed over to you can't be handed on");
        yield* checkDelegations(from.threadId);
        yield* checkModel(to);
        const own = worktree ? yield* ownWorktree(from) : null;
        const { threadId } = yield* providers
          .startThread({
            provider: to.provider,
            cwd: own?.path ?? from.cwd,
            model: to.model,
            effort,
            initialMessage: { text, fromThread: from.threadId },
            permissionModeLimit: permissionModeOf(yield* store.workspace, from),
            delegation: { by: from.threadId, title: title.trim() },
          })
          .pipe(
            explained,
            // Nothing was done in it yet, and whoever asked again would get a second one.
            Effect.tapError(() => (own === null ? Effect.void : Effect.ignore(worktrees.discardWorktree(own.path)))),
          );
        return { threadId, worktree: own };
      });

      const stopThread = Effect.fn("CliService.stopThread")(function* (caller: Caller, threadId: string) {
        const from = yield* askedByUser(caller);
        const thread = yield* findThread(yield* store.workspace, threadId);
        if (from !== null && thread.delegatedBy !== from.threadId) {
          return yield* failed(
            "You can only stop a thread that you handed work to with `hrmk thread delegate`. Tell the user, who can stop any thread in the app",
          );
        }
        if (thread.activeTurnId === null) return { stopped: false };
        yield* providers.interrupt(threadId).pipe(explained);
        return { stopped: true };
      });

      const sendMessage = Effect.fn("CliService.sendMessage")(function* (
        caller: Caller,
        threadId: string,
        text: string,
      ) {
        const from = yield* askedByUser(caller);
        if (from?.threadId === threadId) return yield* failed("Cannot send a message to your own thread");
        const workspace = yield* store.workspace;
        const to = yield* findWritable(workspace, threadId).pipe(explained);
        if (from !== null && isFreer(permissionModeOf(workspace, to), permissionModeOf(workspace, from))) {
          return yield* failed(
            "Cannot send to a thread running in a freer permission mode than this thread. Tell the user",
          );
        }
        if (from !== null && to.delegatedBy === from.threadId) {
          yield* checkDelegations(from.threadId);
          yield* providers.delegateAgain(to, from.threadId, text).pipe(explained);
        } else {
          yield* providers.queueMessage(threadId, { text, fromThread: from?.threadId }).pipe(explained);
        }
        return { thread: toThread(yield* findThread(yield* store.workspace, threadId)) };
      });

      const usage = Effect.fn("CliService.usage")(function* (caller: Caller, provider?: ProviderKind) {
        const thread = caller._tag === "Terminal" ? null : yield* findThread(yield* store.workspace, caller.threadId);
        const asked = provider !== undefined ? [provider] : thread !== null ? [thread.provider] : ProviderKinds;
        const agents = yield* Effect.forEach(
          asked,
          (provider) => Effect.map(usageService.read(provider), (read) => ({ provider, ...read })),
          { concurrency: "unbounded" },
        );
        return { agents, stop: thread?.usageStop ?? null };
      });

      /** The caller's thread, whose stop the user asked to change. */
      const ownStop = Effect.fnUntraced(function* (caller: Caller) {
        const thread = yield* askedByUser(caller);
        if (thread === null) return yield* failed("Only the agent of a thread can do this, for its own thread");
        const last = (yield* store.threadEvents(thread.threadId, 0)).findLast(({ event }) => isMessage(event))?.event;
        if (last !== undefined && isMessage(last) && last.usage?._tag === "Reached") {
          return yield* failed(
            "The point at which the user wants this thread to stop is reached, and only they can change that now. Finish up and end your turn",
          );
        }
        return thread;
      });

      const setUsageStop = Effect.fn("CliService.setUsageStop")(function* (
        caller: Caller,
        stop: Pick<UsageStop, "lines" | "resume">,
      ) {
        const { threadId, provider, model } = yield* ownStop(caller);
        if (new Set(stop.lines.map(({ window }) => window)).size < stop.lines.length) {
          return yield* failed("Give one percentage for each window");
        }
        const { windows, error } = yield* usageService.read(provider, { watched: true });
        for (const line of stop.lines) {
          const name = line.window === "fiveHour" ? "5-hour" : "weekly";
          const left = leftAt(line, model, windows);
          if (left === undefined) {
            const why = error ?? "The user may pay by use, or their plan has no such limit";
            return yield* failed(`What is left of the ${name} limit is not known, so nothing can stop at it. ${why}`);
          }
          if (left.remaining <= line.remaining) {
            return yield* failed(
              `Only ${left.remaining}% of the ${name} limit is left, so ${line.remaining}% is reached already. Tell the user and ask how to go on`,
            );
          }
        }
        yield* usageStops.set(threadId, stop);
        return yield* usage(caller);
      });

      const clearUsageStop = Effect.fn("CliService.clearUsageStop")(function* (caller: Caller) {
        yield* usageStops.clear((yield* ownStop(caller)).threadId);
        return yield* usage(caller);
      });

      const readThread = Effect.fn("CliService.readThread")(function* (threadId: string, last: number) {
        const thread = yield* findThread(yield* store.workspace, threadId);
        const messages = (yield* store.threadEvents(threadId, 0)).flatMap(({ at, event }): Array<CliMessage> => {
          switch (event._tag) {
            case "TurnStarted":
            case "TurnSteered":
              if (event.usage !== undefined) return [];
              return [
                { from: "user", fromThread: event.fromThread ?? event.report?.threadId ?? null, text: event.text, at },
              ];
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
        delegate,
        stopThread,
        sendMessage,
        readThread,
        usage,
        setUsageStop,
        clearUsageStop,
      });
    }),
  );
}
