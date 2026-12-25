import { Cache, Context, Duration, Effect, Exit, Fiber, FiberMap, Layer, Semaphore, Stream } from "effect";
import {
  type AttachmentNotFound,
  type EffortLevel,
  type GitAction,
  type MessageInput,
  normalizeCwd,
  placeAt,
  type ProviderCatalogEntry,
  ProviderKinds,
  type ProviderModelsResponse,
  type QueuedMessage,
  QueuedMessageNotFound,
  type ProviderSkill,
  ProviderSkillsFailed,
  ProviderUnavailable,
  ThreadAlreadyActive,
  ThreadArchived,
  ThreadNotFound,
  type ThreadState,
  TurnInProgress,
  type PermissionMode,
  type ProviderKind,
  type WorkspaceState,
} from "@hiramake/protocol";
import { AttachmentStore } from "../store/AttachmentStore";
import { EventStore } from "../store/EventStore";
import { projectAdded } from "../projects/ProjectService";
import { AntigravityAdapter } from "./AntigravityAdapter";
import { ClaudeAdapter } from "./ClaudeAdapter";
import { type ProviderAdapter, TextGenerationFailed, type TurnInput } from "./ProviderAdapter";

/** A message to an agent, with the git action whose prompt it is, if it is one. */
interface OutgoingMessage extends MessageInput {
  readonly gitAction?: GitAction | undefined;
}

export type SendError = ThreadNotFound | TurnInProgress | ProviderUnavailable | ThreadArchived | AttachmentNotFound;

/** How long a thread may sit with no turn running before its agent process is stopped. */
export const ThreadIdleTimeout = Context.Reference<Duration.Input>("hiramake/server/ThreadIdleTimeout", {
  defaultValue: () => Duration.minutes(5),
});

/**
 * How long the skills of a folder are taken as they are, and so how long one just added may stay unseen. As each read
 * starts a process of the agent, it is long enough for one read to do while a `/name` is typed.
 */
const SKILLS_MAX_AGE = Duration.seconds(10);
/** How many folders the skills of an agent are kept for. */
const SKILLS_FOLDERS = 100;

/**
 * The skills of an agent by folder, read again only when they may have changed. A read belongs to the service: it goes
 * on without the request that began it, and whoever asks meanwhile waits for the same one.
 */
const makeSkillLists = Effect.fnUntraced(function* (adapter: ProviderAdapter) {
  const scope = yield* Effect.scope;
  /** The last list of a folder, however old, with the one read last at the end. */
  const last = new Map<string, ReadonlyArray<ProviderSkill>>();
  const keep = (cwd: string, skills: ReadonlyArray<ProviderSkill>) => {
    last.delete(cwd);
    last.set(cwd, skills);
    for (const oldest of last.keys()) {
      if (last.size <= SKILLS_FOLDERS) break;
      last.delete(oldest);
    }
  };
  const reads = yield* Cache.makeWith(
    (cwd: string) => Effect.tap(adapter.listSkills(cwd), (skills) => Effect.sync(() => keep(cwd, skills))),
    {
      capacity: SKILLS_FOLDERS,
      timeToLive: (exit) => (Exit.isSuccess(exit) ? SKILLS_MAX_AGE : Duration.zero),
    },
  );
  return Effect.fnUntraced(function* (cwd: string, current: boolean) {
    const read = yield* Cache.get(reads, cwd).pipe(Effect.forkIn(scope, { startImmediately: true }));
    const known = last.get(cwd);
    return known !== undefined && !current ? known : yield* Fiber.join(read);
  });
});

/** The thread, unless it is gone or only there to be read. */
export const findWritable = (
  workspace: WorkspaceState,
  threadId: string,
): Effect.Effect<ThreadState, ThreadNotFound | ThreadArchived> => {
  const thread = workspace.threads.get(threadId);
  if (thread === undefined) return Effect.fail(new ThreadNotFound({ threadId }));
  return thread.worktreeId !== null && workspace.worktrees.get(thread.worktreeId)?.removed
    ? Effect.fail(new ThreadArchived({ threadId }))
    : Effect.succeed(thread);
};

/** Where a thread that starts in the folder `cwd` belongs, and the event that adds the folder if it is nothing yet. */
const placeForThread = (workspace: WorkspaceState, cwd: string) => {
  const place = placeAt(workspace, cwd);
  if (place !== undefined) {
    return { added: [], projectId: place.project.projectId, worktreeId: place.worktree?.worktreeId ?? null };
  }
  // Removed, or of a project that was.
  const worktree = [...workspace.worktrees.values()].filter(({ path }) => path === cwd).at(-1);
  if (worktree !== undefined) return { added: [], projectId: worktree.projectId, worktreeId: worktree.worktreeId };
  const added = projectAdded(workspace, cwd);
  return { added: [added], projectId: added.projectId, worktreeId: null };
};

/**
 * Single entry point for thread operations: routes each thread to its adapter.
 *
 * An agent session is an internal resource, not something clients manage: a
 * thread idle for ThreadIdleTimeout is stopped, and the next turn sent to a
 * stopped thread resumes its session first.
 */
export class ProviderService extends Context.Service<
  ProviderService,
  {
    startThread(input: {
      readonly provider: ProviderKind;
      readonly cwd: string;
      readonly model?: string | undefined;
      readonly effort?: EffortLevel | undefined;
      readonly permissionMode?: PermissionMode | undefined;
      readonly initialMessage?: OutgoingMessage | undefined;
    }): Effect.Effect<{ threadId: string }, ProviderUnavailable | AttachmentNotFound>;
    sendTurn(threadId: string, message: OutgoingMessage): Effect.Effect<{ turnId: string }, SendError>;
    /** Gives the running turn a message, or starts one with it if none runs. */
    steerTurn(threadId: string, message: OutgoingMessage): Effect.Effect<void, SendError>;
    /** Keeps a message until the running turn completes, or starts one with it if none runs. */
    queueMessage(threadId: string, message: OutgoingMessage): Effect.Effect<void, SendError>;
    /** Sends a queued message now, as `steerTurn` does. */
    sendQueuedMessage(threadId: string, messageId: string): Effect.Effect<void, SendError | QueuedMessageNotFound>;
    /** Drops a queued message and its files. Nothing happens if there is no such message. */
    removeQueuedMessage(threadId: string, messageId: string): Effect.Effect<void>;
    interrupt: ProviderAdapter["interrupt"];
    respondToApproval: ProviderAdapter["respondToApproval"];
    stopThread: ProviderAdapter["stopSession"];
    resumeThread(
      threadId: string,
    ): Effect.Effect<void, ThreadNotFound | ThreadAlreadyActive | ProviderUnavailable | ThreadArchived>;
    setPermissionMode: ProviderAdapter["setPermissionMode"];
    setModel(threadId: string, model: string): Effect.Effect<void, ThreadNotFound | TurnInProgress | ThreadArchived>;
    setEffort(
      threadId: string,
      effort: EffortLevel,
    ): Effect.Effect<void, ThreadNotFound | TurnInProgress | ThreadArchived>;
    applyAgentPermissionMode(provider: ProviderKind, permissionMode: PermissionMode): Effect.Effect<void>;
    /**
     * Has an agent answer one prompt outside any thread. `model` and `effort` are null for the
     * provider's defaults, as for a new thread.
     */
    generateText(input: {
      readonly provider: ProviderKind;
      readonly model: string | null;
      readonly effort: EffortLevel | null;
      readonly cwd: string;
      readonly prompt: string;
    }): Effect.Effect<string, TextGenerationFailed>;
    listProviderModels(options?: { readonly refresh?: boolean | undefined }): Effect.Effect<ProviderModelsResponse>;
    /** The skills last read for the folder, which are read again if they are old. `current` waits for that. */
    listProviderSkills(
      provider: ProviderKind,
      cwd: string,
      options?: { readonly current?: boolean | undefined },
    ): Effect.Effect<ReadonlyArray<ProviderSkill>, ProviderSkillsFailed>;
    /** Stops the thread's agent session if one is running; a stopped thread is left as is. */
    stopIfActive(threadId: string): Effect.Effect<void>;
    /** Stops the thread if needed and drops its events and attachments. Nothing happens if there is no such thread. */
    deleteThread(threadId: string): Effect.Effect<void>;
  }
>()("hiramake/server/ProviderService") {
  static readonly layer = Layer.effect(
    ProviderService,
    Effect.gen(function* () {
      const store = yield* EventStore;
      const attachments = yield* AttachmentStore;
      const idleTimeout = yield* ThreadIdleTimeout;
      const adapters = new Map<ProviderKind, ProviderAdapter>([
        ["claude", yield* ClaudeAdapter],
        ["antigravity", yield* AntigravityAdapter],
      ]);
      const skillLists = new Map(
        yield* Effect.forEach(adapters, ([provider, adapter]) =>
          Effect.map(makeSkillLists(adapter), (list) => [provider, list] as const),
        ),
      );
      const threads = new Map<string, ProviderAdapter>();
      const idleStops = yield* FiberMap.make<string>();
      const modelCache = new Map<ProviderKind, ProviderCatalogEntry>();
      const modelLocks = new Map<ProviderKind, Semaphore.Semaphore>([
        ["claude", Semaphore.makeUnsafe(1)],
        ["antigravity", Semaphore.makeUnsafe(1)],
      ]);

      // Starting, stopping and sending to one thread never interleave.
      const locks = new Map<string, Semaphore.Semaphore>();
      const withThreadLock = (threadId: string) => {
        let lock = locks.get(threadId);
        if (!lock) {
          lock = Semaphore.makeUnsafe(1);
          locks.set(threadId, lock);
        }
        return Semaphore.withPermits(lock, 1);
      };

      const adapterFor = (threadId: string) => {
        const adapter = threads.get(threadId);
        return adapter ? Effect.succeed(adapter) : Effect.fail(new ThreadNotFound({ threadId }));
      };

      // Close any threads left open by an ungraceful previous shutdown so clients and resume work cleanly.
      for (const thread of (yield* store.workspace).threads.values()) {
        if (thread.stopped) continue;
        if (thread.activeTurnId !== null) {
          yield* store.append({
            _tag: "TurnCompleted",
            threadId: thread.threadId,
            turnId: thread.activeTurnId,
            status: "interrupted",
            error: "サーバーが再起動されました",
          });
        }
        yield* store.append({ _tag: "ThreadStopped", threadId: thread.threadId });
      }

      yield* attachments.removeAbandoned;

      const openMessage = ({ text, attachmentIds, gitAction }: OutgoingMessage) =>
        Effect.forEach(attachmentIds ?? [], attachments.open).pipe(
          Effect.map((files): TurnInput => ({ text, files, gitAction })),
        );

      const handleUnexpectedExit = Effect.fn("ProviderService.handleUnexpectedExit")(function* (threadId: string) {
        if (!threads.delete(threadId)) return;
        yield* store.append({ _tag: "ThreadStopped", threadId });
      });

      const noSuchProvider = (provider: ProviderKind) =>
        new ProviderUnavailable({ provider, message: `Provider ${provider} を利用できません` });

      const startThread = Effect.fn("ProviderService.startThread")(function* (input: {
        readonly provider: ProviderKind;
        readonly cwd: string;
        readonly model?: string | undefined;
        readonly effort?: EffortLevel | undefined;
        readonly permissionMode?: PermissionMode | undefined;
        readonly initialMessage?: OutgoingMessage | undefined;
      }) {
        const adapter = adapters.get(input.provider);
        if (!adapter) return yield* noSuchProvider(input.provider);
        yield* adapter.checkInstalled;
        // Before the thread exists, so a missing file leaves no empty thread behind.
        const firstTurn = input.initialMessage === undefined ? null : yield* openMessage(input.initialMessage);
        const cwd = normalizeCwd(input.cwd);
        const { settings } = yield* store.workspace;
        const agentSettings = settings.agents[input.provider];
        const configuredMode = agentSettings.permissionMode;
        const permissionMode = input.permissionMode ?? (configuredMode !== "default" ? configuredMode : undefined);
        const model = input.model ?? (agentSettings.defaultModel || undefined);
        const effort = input.effort ?? agentSettings.defaultEffort ?? undefined;
        const threadId = crypto.randomUUID();
        threads.set(threadId, adapter);
        yield* store.appendFrom((workspace) => {
          const { added, projectId, worktreeId } = placeForThread(workspace, cwd);
          return [
            ...added,
            {
              _tag: "ThreadStarted",
              threadId,
              projectId,
              ...(worktreeId !== null ? { worktreeId } : {}),
              provider: input.provider,
              cwd,
              ...(model !== undefined ? { model } : {}),
              ...(effort !== undefined ? { effort } : {}),
              ...(permissionMode !== undefined ? { permissionMode } : {}),
            },
          ];
        });
        yield* adapter.startSession({
          threadId,
          cwd,
          model,
          effort,
          permissionMode,
          attachmentsDirectory: attachments.directory,
          onUnexpectedExit: () => handleUnexpectedExit(threadId),
        });
        yield* scheduleIdleStop(threadId);
        if (firstTurn !== null) {
          const text = firstTurn.text.trim();
          if (text !== "" || firstTurn.files.length > 0) {
            yield* adapter.sendTurn(threadId, { ...firstTurn, text }).pipe(Effect.orDie);
          }
        }
        return { threadId };
      });

      const stopSession = Effect.fnUntraced(function* (threadId: string) {
        const adapter = yield* adapterFor(threadId);
        threads.delete(threadId);
        yield* adapter.stopSession(threadId);
        yield* store.append({ _tag: "ThreadStopped", threadId });
      });

      const resumeSession = Effect.fnUntraced(function* (threadId: string) {
        const thread = yield* findWritable(yield* store.workspace, threadId);
        const adapter = adapters.get(thread.provider);
        if (!adapter) return yield* noSuchProvider(thread.provider);
        yield* adapter.checkInstalled;
        const { settings, agentPermissionModeSeq } = yield* store.workspace;
        const useAgentSetting = agentPermissionModeSeq[thread.provider] > thread.permissionModeSeq;
        const permissionMode = useAgentSetting
          ? settings.agents[thread.provider].permissionMode
          : thread.permissionMode;
        threads.set(threadId, adapter);
        yield* store.append({ _tag: "ThreadResumed", threadId });
        if (permissionMode !== null && permissionMode !== thread.permissionMode) {
          yield* store.append({ _tag: "PermissionModeChanged", threadId, permissionMode });
        }
        yield* adapter.startSession({
          threadId,
          cwd: thread.cwd,
          model: thread.model ?? undefined,
          effort: thread.effort ?? undefined,
          permissionMode: permissionMode ?? undefined,
          resumeSessionId: thread.providerSessionId ?? undefined,
          attachmentsDirectory: attachments.directory,
          onUnexpectedExit: () => handleUnexpectedExit(threadId),
        });
        yield* scheduleIdleStop(threadId);
        return adapter;
      });

      // Replaces any earlier timer for the thread; a timer that fires mid-turn does nothing,
      // and the turn's TurnCompleted starts a new one.
      const scheduleIdleStop = (threadId: string) =>
        FiberMap.run(
          idleStops,
          threadId,
          Effect.sleep(idleTimeout).pipe(
            Effect.andThen(
              Effect.gen(function* () {
                if (!threads.has(threadId)) return;
                const thread = (yield* store.workspace).threads.get(threadId);
                if (thread !== undefined && thread.activeTurnId !== null) return;
                yield* stopSession(threadId);
              }).pipe(Effect.uninterruptible, withThreadLock(threadId)),
            ),
            Effect.ignore,
          ),
        ).pipe(Effect.asVoid);

      const startTurn = Effect.fnUntraced(function* (threadId: string, turn: TurnInput) {
        const existing = threads.get(threadId);
        if (existing) {
          const workspace = yield* store.workspace;
          const { settings, agentPermissionModeSeq } = workspace;
          const thread = workspace.threads.get(threadId);
          if (
            thread &&
            agentPermissionModeSeq[thread.provider] > thread.permissionModeSeq &&
            (thread.permissionMode ?? "default") !== settings.agents[thread.provider].permissionMode
          ) {
            yield* existing
              .setPermissionMode(threadId, settings.agents[thread.provider].permissionMode)
              .pipe(Effect.ignore);
          }
          return yield* existing.sendTurn(threadId, turn);
        }
        const adapter = yield* resumeSession(threadId);
        return yield* adapter.sendTurn(threadId, turn);
      });

      const sendTurn = Effect.fn("ProviderService.sendTurn")(function* (threadId: string, message: OutgoingMessage) {
        return yield* startTurn(threadId, yield* openMessage(message));
      });

      const steerTurn = Effect.fn("ProviderService.steerTurn")(function* (threadId: string, message: OutgoingMessage) {
        const turn = yield* openMessage(message);
        const adapter = threads.get(threadId);
        if (adapter !== undefined && (yield* adapter.steer(threadId, turn))) return;
        yield* startTurn(threadId, turn);
      });

      const queueMessage = Effect.fn("ProviderService.queueMessage")(function* (
        threadId: string,
        message: OutgoingMessage,
      ) {
        const turn = yield* openMessage(message);
        const thread = yield* findWritable(yield* store.workspace, threadId);
        if (thread.activeTurnId === null) {
          yield* startTurn(threadId, turn);
          return;
        }
        const { text, files, gitAction } = turn;
        const attachments = files.map(({ attachment }) => attachment);
        yield* store.append({
          _tag: "MessageQueued",
          threadId,
          message: {
            messageId: crypto.randomUUID(),
            text,
            attachments,
            ...(gitAction !== undefined ? { gitAction } : {}),
          },
        });
      });

      const findQueued = (threadId: string, messageId: string) =>
        store.workspace.pipe(
          Effect.map(({ threads }) =>
            threads.get(threadId)?.queuedMessages.find((message) => message.messageId === messageId),
          ),
        );

      /** It leaves the queue only once it is sent, so that it is not lost where that fails. */
      const sendQueued = Effect.fnUntraced(function* (threadId: string, queued: QueuedMessage) {
        const { messageId, text, attachments, gitAction } = queued;
        yield* steerTurn(threadId, { text, attachmentIds: attachments.map(({ id }) => id), gitAction });
        yield* store.append({ _tag: "MessageUnqueued", threadId, messageId });
      });

      const sendQueuedMessage = Effect.fn("ProviderService.sendQueuedMessage")(function* (
        threadId: string,
        messageId: string,
      ) {
        const queued = yield* findQueued(threadId, messageId);
        if (queued === undefined) return yield* new QueuedMessageNotFound({ messageId });
        yield* sendQueued(threadId, queued);
      });

      const removeQueuedMessage = Effect.fn("ProviderService.removeQueuedMessage")(function* (
        threadId: string,
        messageId: string,
      ) {
        const queued = yield* findQueued(threadId, messageId);
        if (queued === undefined) return;
        yield* store.append({ _tag: "MessageUnqueued", threadId, messageId });
        yield* attachments.remove(queued.attachments.map(({ id }) => id));
      });

      const sendNextQueued = Effect.fn("ProviderService.sendNextQueued")(function* (threadId: string) {
        const thread = (yield* store.workspace).threads.get(threadId);
        const next = thread?.queuedMessages[0];
        if (next === undefined || thread?.activeTurnId !== null) return;
        yield* sendQueued(threadId, next).pipe(
          Effect.catch((err) => {
            const reason = err._tag === "ProviderUnavailable" ? err.message : err._tag;
            const message = `キューのメッセージを送信できませんでした: ${reason}`;
            return store.append({ _tag: "ProviderError", threadId, message });
          }),
        );
      });

      const scope = yield* Effect.scope;
      yield* store.live.pipe(
        Stream.runForEach(
          Effect.fnUntraced(function* ({ event }) {
            if (event._tag !== "TurnCompleted" || !threads.has(event.threadId)) return;
            yield* scheduleIdleStop(event.threadId);
            if (event.status !== "completed") return;
            yield* sendNextQueued(event.threadId).pipe(withThreadLock(event.threadId), Effect.forkIn(scope));
          }),
        ),
        Effect.forkScoped({ startImmediately: true }),
      );

      const interrupt = Effect.fn("ProviderService.interrupt")(function* (threadId: string) {
        const adapter = threads.get(threadId);
        if (adapter) return yield* adapter.interrupt(threadId);
        // A stopped thread has no turn to interrupt.
        if (!(yield* store.workspace).threads.has(threadId)) return yield* new ThreadNotFound({ threadId });
      });

      const setPermissionMode = Effect.fn("ProviderService.setPermissionMode")(function* (
        threadId: string,
        permissionMode: PermissionMode,
      ) {
        const adapter = threads.get(threadId);
        if (adapter) return yield* adapter.setPermissionMode(threadId, permissionMode);
        // Stopped: record the mode so the next resume starts with it.
        if (!(yield* store.workspace).threads.has(threadId)) return yield* new ThreadNotFound({ threadId });
        yield* store.append({ _tag: "PermissionModeChanged", threadId, permissionMode });
      });

      const setModel = Effect.fn("ProviderService.setModel")(function* (threadId: string, model: string) {
        const thread = yield* findWritable(yield* store.workspace, threadId);
        if (thread.activeTurnId !== null) return yield* new TurnInProgress({ threadId });
        const adapter = threads.get(threadId);
        if (adapter) {
          yield* adapter.setModel(threadId, model);
          return;
        }
        yield* store.append({ _tag: "ModelChanged", threadId, model });
      });

      const setEffort = Effect.fn("ProviderService.setEffort")(function* (threadId: string, effort: EffortLevel) {
        const thread = yield* findWritable(yield* store.workspace, threadId);
        if (thread.activeTurnId !== null) return yield* new TurnInProgress({ threadId });
        const adapter = threads.get(threadId);
        if (adapter) {
          yield* adapter.setEffort(threadId, effort);
          return;
        }
        yield* store.append({ _tag: "EffortChanged", threadId, effort });
      });

      const applyAgentPermissionMode = Effect.fn("ProviderService.applyAgentPermissionMode")(function* (
        provider: ProviderKind,
        permissionMode: PermissionMode,
      ) {
        for (const [threadId, adapter] of [...threads.entries()]) {
          if (adapter.kind !== provider) continue;
          yield* Effect.gen(function* () {
            if (threads.get(threadId) !== adapter) return;
            const thread = (yield* store.workspace).threads.get(threadId);
            if (
              provider === "antigravity" &&
              thread !== undefined &&
              thread.activeTurnId !== null &&
              (permissionMode === "bypassPermissions" || thread.permissionMode === "bypassPermissions")
            ) {
              return;
            }
            yield* adapter.setPermissionMode(threadId, permissionMode).pipe(Effect.ignore);
          }).pipe(withThreadLock(threadId));
        }
      });

      const generateText = Effect.fn("ProviderService.generateText")(function* ({
        provider,
        model,
        effort,
        cwd,
        prompt,
      }: {
        readonly provider: ProviderKind;
        readonly model: string | null;
        readonly effort: EffortLevel | null;
        readonly cwd: string;
        readonly prompt: string;
      }) {
        const adapter = adapters.get(provider);
        if (!adapter) return yield* new TextGenerationFailed({ message: `Provider ${provider} を利用できません` });
        const { agents } = (yield* store.workspace).settings;
        return yield* adapter.generateText({
          cwd,
          model: model ?? agents[provider].defaultModel ?? undefined,
          effort: effort ?? agents[provider].defaultEffort ?? undefined,
          prompt,
        });
      });

      const fetchProviderCatalog = (provider: ProviderKind, refresh: boolean): Effect.Effect<ProviderCatalogEntry> => {
        const adapter = adapters.get(provider);
        if (!adapter) {
          return Effect.succeed({
            provider,
            models: [],
            defaultModelId: null,
            defaultEffort: null,
            error: `Provider ${provider} を利用できません`,
          });
        }
        const lock = modelLocks.get(provider)!;
        return Semaphore.withPermits(
          lock,
          1,
        )(
          Effect.gen(function* () {
            const cached = modelCache.get(provider);
            if (!refresh && cached && cached.error === null) {
              return cached;
            }
            const entry = yield* adapter.listModels().pipe(
              Effect.match({
                onSuccess: (catalog): ProviderCatalogEntry => ({
                  provider,
                  models: catalog.models,
                  defaultModelId: catalog.defaultModelId,
                  defaultEffort: catalog.defaultEffort,
                  error: null,
                }),
                onFailure: (err): ProviderCatalogEntry => ({
                  provider,
                  models: [],
                  defaultModelId: null,
                  defaultEffort: null,
                  error: err.message,
                }),
              }),
            );
            modelCache.set(provider, entry);
            return entry;
          }),
        );
      };

      const listProviderModels = Effect.fn("ProviderService.listProviderModels")(function* (options?: {
        readonly refresh?: boolean | undefined;
      }) {
        const refresh = options?.refresh === true;
        const providers = yield* Effect.forEach(ProviderKinds, (p) => fetchProviderCatalog(p, refresh), {
          concurrency: "unbounded",
        });
        return { providers };
      });

      const listProviderSkills = Effect.fn("ProviderService.listProviderSkills")(function* (
        provider: ProviderKind,
        cwd: string,
        options?: { readonly current?: boolean | undefined },
      ) {
        const list = skillLists.get(provider);
        if (!list) {
          return yield* new ProviderSkillsFailed({ provider, message: `Provider ${provider} を利用できません` });
        }
        return yield* list(normalizeCwd(cwd) || cwd, options?.current === true);
      });

      const stopThread = Effect.fn("ProviderService.stopThread")(function* (threadId: string) {
        yield* stopSession(threadId).pipe(withThreadLock(threadId));
        yield* FiberMap.remove(idleStops, threadId);
      });

      const resumeThread = Effect.fn("ProviderService.resumeThread")(function* (threadId: string) {
        if (threads.has(threadId)) return yield* new ThreadAlreadyActive({ threadId });
        yield* resumeSession(threadId);
      });

      const stopIfActive = Effect.fn("ProviderService.stopIfActive")(function* (threadId: string) {
        if (threads.has(threadId)) {
          yield* stopSession(threadId).pipe(Effect.ignore, withThreadLock(threadId));
        }
        yield* FiberMap.remove(idleStops, threadId);
      });

      const deleteThread = Effect.fn("ProviderService.deleteThread")(function* (threadId: string) {
        yield* stopIfActive(threadId);
        yield* Effect.gen(function* () {
          if (!(yield* store.workspace).threads.has(threadId)) return;
          const files = yield* attachments.ofThread(threadId);
          yield* store.append({ _tag: "ThreadDeleted", threadId });
          yield* attachments.remove(files);
        }).pipe(withThreadLock(threadId));
        locks.delete(threadId);
      });

      // On shutdown, stop every thread so the log ends with ThreadStopped. At once, as each waits for its agent to end.
      yield* Effect.addFinalizer(() =>
        Effect.forEach([...threads.keys()], (id) => Effect.ignore(withThreadLock(id)(stopSession(id))), {
          discard: true,
          concurrency: "unbounded",
        }),
      );

      return ProviderService.of({
        startThread,
        sendTurn: (threadId, message) => withThreadLock(threadId)(sendTurn(threadId, message)),
        steerTurn: (threadId, message) => withThreadLock(threadId)(steerTurn(threadId, message)),
        queueMessage: (threadId, message) => withThreadLock(threadId)(queueMessage(threadId, message)),
        sendQueuedMessage: (threadId, messageId) =>
          withThreadLock(threadId)(sendQueuedMessage(threadId, messageId)),
        removeQueuedMessage: (threadId, messageId) =>
          withThreadLock(threadId)(removeQueuedMessage(threadId, messageId)),
        interrupt,
        respondToApproval: (threadId, requestId, response) =>
          Effect.flatMap(adapterFor(threadId), (a) => a.respondToApproval(threadId, requestId, response)),
        stopThread,
        resumeThread: (threadId) => withThreadLock(threadId)(resumeThread(threadId)),
        setPermissionMode: (threadId, permissionMode) =>
          withThreadLock(threadId)(setPermissionMode(threadId, permissionMode)),
        setModel: (threadId, model) => withThreadLock(threadId)(setModel(threadId, model)),
        setEffort: (threadId, effort) => withThreadLock(threadId)(setEffort(threadId, effort)),
        applyAgentPermissionMode,
        generateText,
        listProviderModels,
        listProviderSkills,
        stopIfActive,
        deleteThread,
      });
    }),
  );
}
