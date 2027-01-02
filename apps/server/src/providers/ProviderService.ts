import { Cache, Context, Duration, Effect, Exit, Fiber, FiberMap, Layer, Semaphore, Stream } from "effect";
import { serverMessages } from "../host/ServerLanguage";
import {
  type AppEvent,
  type AttachmentNotFound,
  type Delegate,
  type DelegateReport,
  type EffortLevel,
  type GitAction,
  type GitCommandFailed,
  type MessageInput,
  normalizeCwd,
  placeAt,
  type ProviderCatalogEntry,
  ProviderKinds,
  type ProviderModelsResponse,
  type QueuedMessage,
  QueuedMessageNotFound,
  type ProviderSkill,
  type ProviderSkillsFailed,
  type ProviderUnavailable,
  SKIP_PERMISSIONS,
  ThreadArchived,
  ThreadNotFound,
  type ThreadState,
  TurnInProgress,
  TurnNotFound,
  type PermissionMode,
  type ProjectMessage,
  projectOf,
  type ProviderKind,
  type UsageNote,
  type WorkspaceState,
} from "@hiramake/protocol";
import { CliAccess } from "../cli/CliAccess";
import { limitMode, type ProviderMode } from "../cli/permissionModes";
import { Git, type WorkingTreeSnapshot } from "../git/Git";
import { DiscardedChanges } from "../git/DiscardedChanges";
import { TurnCheckpoints } from "../git/TurnCheckpoints";
import { AttachmentStore } from "../store/AttachmentStore";
import { EventStore } from "../store/EventStore";
import { briefChanged, leadMessage, projectSession } from "../projects/projectInstructions";
import { patrolNote } from "../projects/projectMessages";
import { repositoryAdded } from "../repositories/RepositoryService";
import { AntigravityAdapter } from "./AntigravityAdapter";
import { ClaudeAdapter } from "./ClaudeAdapter";
import { GrokAdapter } from "./GrokAdapter";
import type {
  DelegateOutcome,
  ProviderAdapter,
  StartSessionInput,
  TextGenerationFailed,
  TurnInput,
} from "./ProviderAdapter";

/**
 * A message to an agent, with the git action whose prompt it is, if it is one, and the thread or the app whose agent sent
 * it, or the delegate that it is the report of. With `usage` there is no text: the server tells the agent that.
 */
interface OutgoingMessage extends MessageInput {
  readonly gitAction?: GitAction | undefined;
  readonly fromThread?: string | undefined;
  readonly fromApp?: string | undefined;
  readonly report?: DelegateReport | undefined;
  readonly outcome?: DelegateOutcome | undefined;
  readonly usage?: UsageNote | undefined;
  /** The server writes this to an agent of a project, which gets `forAgent` in place of the text. */
  readonly project?: ProjectMessage | undefined;
  readonly forAgent?: string | undefined;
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

/** The mode set for the thread's provider, if that was after the thread's own mode was chosen; else null. */
const newerAgentMode = (
  { settings, agentPermissionModeSeq }: WorkspaceState,
  { provider, permissionModeSeq }: ThreadState,
): PermissionMode | null =>
  agentPermissionModeSeq[provider] > permissionModeSeq ? settings.agents[provider].permissionMode : null;

/** The mode the thread's next turn runs in. */
export const permissionModeOf = (workspace: WorkspaceState, thread: ThreadState): ProviderMode => ({
  provider: thread.provider,
  mode: newerAgentMode(workspace, thread) ?? thread.permissionMode ?? "default",
});

/** Where a thread that starts in the folder `cwd` belongs, and the event that adds the folder if it is nothing yet. */
const placeForThread = (workspace: WorkspaceState, cwd: string) => {
  const place = placeAt(workspace, cwd);
  if (place !== undefined) {
    return { added: [], repositoryId: place.repository.repositoryId, worktreeId: place.worktree?.worktreeId ?? null };
  }
  // Removed, or of a repository that was.
  const worktree = [...workspace.worktrees.values()].filter(({ path }) => path === cwd).at(-1);
  if (worktree !== undefined)
    return { added: [], repositoryId: worktree.repositoryId, worktreeId: worktree.worktreeId };
  const added = repositoryAdded(workspace, cwd);
  return { added: [added], repositoryId: added.repositoryId, worktreeId: null };
};

/** What starts a delegate: the title it was given, and the word of it in the thread it works for. */
const delegated = (by: string, delegate: Delegate): ReadonlyArray<AppEvent> => [
  { _tag: "ThreadRenamed", threadId: delegate.threadId, title: delegate.title },
  { _tag: "DelegateStarted", threadId: by, delegate },
];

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
      /** For a project's lead, which the project names before it starts. */
      readonly threadId?: string | undefined;
      readonly provider: ProviderKind;
      readonly cwd: string;
      readonly model?: string | undefined;
      readonly effort?: EffortLevel | undefined;
      readonly initialMessage?: OutgoingMessage | undefined;
      /** It gets a mode no freer than this one, whatever is set for the provider. */
      readonly permissionModeLimit?: ProviderMode | undefined;
      /** In place of the one that is set for the provider. */
      readonly permissionMode?: PermissionMode | undefined;
      /** Without one it gets a title by what is said in it. */
      readonly title?: string | undefined;
      /** The thread it works for, whose agent gets its report. */
      readonly delegation?: { readonly by: string; readonly title: string } | undefined;
      /** The project it works for, and for a member its entry there. A lead belongs to no repository. */
      readonly project?:
        | { readonly projectId: string; readonly role: "lead" }
        | { readonly projectId: string; readonly role: "member"; readonly itemId: string }
        | undefined;
    }): Effect.Effect<{ threadId: string }, ProviderUnavailable | AttachmentNotFound>;
    sendTurn(threadId: string, message: OutgoingMessage): Effect.Effect<{ turnId: string }, SendError>;
    /** Gives the running turn a message, or starts one with it if none runs. */
    steerTurn(threadId: string, message: OutgoingMessage): Effect.Effect<void, SendError>;
    /** Keeps a message until the running turn completes, or starts one with it if none runs. */
    queueMessage(threadId: string, message: OutgoingMessage): Effect.Effect<void, SendError>;
    /** `queueMessage` to a delegate, from the agent of the thread it works for, which gets another report. */
    delegateAgain(delegate: ThreadState, by: string, text: string): Effect.Effect<void, SendError>;
    /** Sends a queued message now, as `steerTurn` does. */
    sendQueuedMessage(threadId: string, messageId: string): Effect.Effect<void, SendError | QueuedMessageNotFound>;
    /** Drops a queued message and its files. Nothing happens if there is no such message. */
    removeQueuedMessage(threadId: string, messageId: string): Effect.Effect<void>;
    interrupt: ProviderAdapter["interrupt"];
    respondToApproval: ProviderAdapter["respondToApproval"];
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
    /** Every agent's models, once all have answered. */
    listProviderModels(options?: { readonly refresh?: boolean | undefined }): Effect.Effect<ProviderModelsResponse>;
    getProviderModels(provider: ProviderKind): Effect.Effect<ProviderCatalogEntry>;
    /** The skills last read for the folder, which are read again if they are old. `current` waits for that. */
    listProviderSkills(
      provider: ProviderKind,
      cwd: string,
      options?: { readonly current?: boolean | undefined },
    ): Effect.Effect<ReadonlyArray<ProviderSkill>, ProviderSkillsFailed>;
    /**
     * Takes the thread back to before the turn `turnId`. Its folder is first put back to what it was when the turn
     * began, where a checkpoint of that was kept. Then the turn's first message and all after it leave the log, with
     * their files and the delegates that only they started, and the agent's session ends: its next one is told what
     * is left of the conversation.
     */
    rewindThread(
      threadId: string,
      turnId: string,
    ): Effect.Effect<void, ThreadNotFound | ThreadArchived | TurnInProgress | TurnNotFound | GitCommandFailed>;
    /** Stops the thread's agent session if one is running; a stopped thread is left as is. */
    stopIfActive(threadId: string): Effect.Effect<void>;
    /**
     * Stops the thread if needed and drops its events and attachments, and so with its delegates. Nothing happens if there
     * is no such thread.
     */
    deleteThread(threadId: string): Effect.Effect<void>;
  }
>()("hiramake/server/ProviderService") {
  static readonly layer = Layer.effect(
    ProviderService,
    Effect.gen(function* () {
      const store = yield* EventStore;
      const attachments = yield* AttachmentStore;
      const cli = yield* CliAccess;
      const git = yield* Git;
      const checkpoints = yield* TurnCheckpoints;
      const discards = yield* DiscardedChanges;
      const idleTimeout = yield* ThreadIdleTimeout;
      const scope = yield* Effect.scope;
      const adapters: Record<ProviderKind, ProviderAdapter> = {
        claude: yield* ClaudeAdapter,
        antigravity: yield* AntigravityAdapter,
        grok: yield* GrokAdapter,
      };
      const skillLists = {
        claude: yield* makeSkillLists(adapters.claude),
        antigravity: yield* makeSkillLists(adapters.antigravity),
        grok: yield* makeSkillLists(adapters.grok),
      };
      const threads = new Map<string, ProviderAdapter>();
      const idleStops = yield* FiberMap.make<string>();
      const modelCache = new Map<ProviderKind, ProviderCatalogEntry>();
      const modelLocks = {
        claude: Semaphore.makeUnsafe(1),
        antigravity: Semaphore.makeUnsafe(1),
        grok: Semaphore.makeUnsafe(1),
      };
      /** What the folder of each delegate at work was when its work was handed over, by its thread. */
      const handedOver = new Map<string, WorkingTreeSnapshot>();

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
            error: serverMessages()("provider.serverRestarted"),
          });
        }
        yield* store.append({ _tag: "ThreadStopped", threadId: thread.threadId });
      }
      // No delegate is at work any more. As after any turn that was cut short, it is the user who has the agent go on,
      // and the agent hears of it with that message (`stoppedDelegates`).
      yield* store.appendFrom(({ threads }) =>
        [...threads.values()].flatMap(({ threadId, delegates }) =>
          delegates.map((delegateId): AppEvent => ({
            _tag: "DelegateEnded",
            threadId,
            delegateId,
            status: "interrupted",
          })),
        ),
      );

      yield* attachments.removeAbandoned;

      const openFiles = ({ attachmentIds, ...message }: OutgoingMessage) =>
        Effect.forEach(attachmentIds ?? [], attachments.open).pipe(
          Effect.map((files): TurnInput => ({ ...message, files })),
        );

      /**
       * The delegates of the thread that ended without a report since the last message to its agent, which knows
       * nothing of that yet.
       */
      const stoppedDelegates = Effect.fnUntraced(function* ({ threadId, delegatedBy, delegates }: ThreadState) {
        // Whoever was handed work has none to hand on.
        if (delegatedBy !== null) return [];
        const events = (yield* store.threadEvents(threadId, 0)).map(({ event }) => event);
        const last = events.findLastIndex(({ _tag }) => _tag === "TurnStarted" || _tag === "TurnSteered");
        const stopped = new Set(
          events
            .slice(last + 1)
            .flatMap((event) =>
              event._tag === "DelegateEnded" && event.status === "interrupted" ? [event.delegateId] : [],
            ),
        );
        return [...stopped]
          .filter((delegateId) => !delegates.includes(delegateId))
          .flatMap((delegateId) => {
            const started = events.findLast(
              (event) => event._tag === "DelegateStarted" && event.delegate.threadId === delegateId,
            );
            return started?._tag === "DelegateStarted" ? [started.delegate] : [];
          });
      });

      /** The message as the thread's adapter takes it, with what its agent is to know with it. */
      const openMessage = Effect.fnUntraced(function* (threadId: string, message: OutgoingMessage) {
        const turn = yield* openFiles(message);
        const { threads } = yield* store.workspace;
        const thread = threads.get(threadId);
        if (thread === undefined) return turn;
        const by = message.fromThread === undefined ? undefined : threads.get(message.fromThread);
        const project = yield* newsOfProject(thread, turn);
        const discarded = yield* discards.newsFor(thread);
        return {
          ...turn,
          delegated:
            by !== undefined && by.threadId === thread.delegatedBy ? { ownWorktree: by.cwd !== thread.cwd } : undefined,
          stopped: yield* stoppedDelegates(thread),
          ...project,
          notes: [...(project.notes ?? []), ...(discarded === undefined ? [] : [discarded])],
        } satisfies TurnInput;
      });

      /** What the agent of a project's thread is told with a message: what the user changed, and what was found since. */
      const newsOfProject = Effect.fnUntraced(function* (
        thread: ThreadState,
        { text, forAgent, fromThread }: TurnInput,
      ) {
        const workspace = yield* store.workspace;
        const project = projectOf(workspace, thread);
        if (project === undefined || thread.project === null) return {} satisfies Partial<TurnInput>;
        const isLead = thread.project.role === "lead";
        const outdated = thread.project.brief !== project.briefVersion;
        return {
          forAgent: forAgent ?? (fromThread === project.leadId && !isLead ? leadMessage(text) : undefined),
          brief: outdated ? project.briefVersion : undefined,
          notes: [
            ...(outdated ? [briefChanged(workspace, project)] : []),
            ...(isLead && project.patrol.report !== null ? [patrolNote(project.patrol.report)] : []),
          ],
        } satisfies Partial<TurnInput>;
      });

      /** Keeps what the folder of a delegate is now, unless it is at work already, to tell later what it changed. */
      const rememberFolder = Effect.fnUntraced(function* (threadId: string, cwd: string) {
        if (handedOver.has(threadId)) return;
        // A folder that is no repository, or one without a commit, has nothing to compare with.
        const snapshot = yield* git.snapshot(cwd).pipe(Effect.orElseSucceed(() => undefined));
        if (snapshot !== undefined) handedOver.set(threadId, snapshot);
      });

      /** The folders each running session of a project's lead was started with. */
      const givenFolders = new Map<string, string>();
      /** What the session of a project's thread starts with. */
      const sessionOfProject = (workspace: WorkspaceState, thread: ThreadState | undefined) => {
        const project = thread === undefined ? undefined : projectOf(workspace, thread);
        return project === undefined || thread?.project == null
          ? undefined
          : projectSession(workspace, project, thread.project);
      };
      const foldersOf = (workspace: WorkspaceState, thread: ThreadState | undefined) =>
        (sessionOfProject(workspace, thread)?.directories ?? []).join("\n");

      const startSession = Effect.fnUntraced(function* (
        adapter: ProviderAdapter,
        input: Omit<StartSessionInput, "attachmentsDirectory" | "environment" | "mcp" | "project" | "onUnexpectedExit">,
      ) {
        const { threadId } = input;
        const workspace = yield* store.workspace;
        const thread = workspace.threads.get(threadId);
        givenFolders.set(threadId, foldersOf(workspace, thread));
        yield* adapter.startSession({
          ...input,
          attachmentsDirectory: attachments.directory,
          environment: cli.environment({ _tag: "Thread", threadId }),
          mcp: cli.mcp(threadId),
          project: sessionOfProject(workspace, thread),
          onUnexpectedExit: () => handleUnexpectedExit(threadId),
        });
        yield* scheduleIdleStop(threadId);
      });

      const handleUnexpectedExit = Effect.fn("ProviderService.handleUnexpectedExit")(function* (threadId: string) {
        if (!threads.delete(threadId)) return;
        yield* store.append({ _tag: "ThreadStopped", threadId });
      });

      const startThread = Effect.fn("ProviderService.startThread")(function* (
        input: Parameters<ProviderService["Service"]["startThread"]>[0],
      ) {
        const adapter = adapters[input.provider];
        yield* adapter.checkInstalled;
        // Before the thread exists, so a missing file leaves no empty thread behind.
        const opened = input.initialMessage === undefined ? null : yield* openFiles(input.initialMessage);
        const cwd = normalizeCwd(input.cwd);
        const { settings, threads: others } = yield* store.workspace;
        const by = input.delegation === undefined ? undefined : others.get(input.delegation.by);
        const firstTurn =
          opened === null || by === undefined ? opened : { ...opened, delegated: { ownWorktree: by.cwd !== cwd } };
        const agentSettings = settings.agents[input.provider];
        const configuredMode = input.permissionMode ?? agentSettings.permissionMode;
        const configured = { provider: input.provider, mode: configuredMode };
        const mode = limitMode(configured, input.permissionModeLimit ?? configured);
        // "default" leaves it to the agent's own settings, which can be freer than the limit.
        const permissionMode = mode !== "default" || mode !== configuredMode ? mode : undefined;
        const model = input.model ?? (agentSettings.defaultModel || undefined);
        const effort = input.effort ?? agentSettings.defaultEffort ?? undefined;
        const { threadId = crypto.randomUUID(), delegation, project } = input;
        threads.set(threadId, adapter);
        yield* store.appendFrom((workspace) => {
          const { added, repositoryId, worktreeId } =
            project?.role === "lead"
              ? { added: [], repositoryId: null, worktreeId: null }
              : placeForThread(workspace, cwd);
          const brief = workspace.projects.get(project?.projectId ?? "")?.briefVersion ?? 0;
          return [
            ...added,
            {
              _tag: "ThreadStarted",
              threadId,
              repositoryId,
              ...(worktreeId !== null ? { worktreeId } : {}),
              provider: input.provider,
              cwd,
              ...(model !== undefined ? { model } : {}),
              ...(effort !== undefined ? { effort } : {}),
              ...(permissionMode !== undefined ? { permissionMode } : {}),
              ...(delegation !== undefined ? { delegatedBy: delegation.by } : {}),
              ...(project !== undefined
                ? { project: { projectId: project.projectId, role: project.role, brief } }
                : {}),
            },
            ...(project?.role === "member"
              ? [
                  {
                    _tag: "ProjectThreadChanged" as const,
                    projectId: project.projectId,
                    itemId: project.itemId,
                    change: { stage: "started" as const, threadId, report: null },
                  },
                ]
              : []),
            ...(input.title === undefined ? [] : [{ _tag: "ThreadRenamed" as const, threadId, title: input.title }]),
            ...(delegation === undefined
              ? []
              : delegated(delegation.by, {
                  threadId,
                  title: delegation.title,
                  provider: input.provider,
                  model: input.model ?? null,
                })),
          ];
        });
        yield* startSession(adapter, { threadId, cwd, model, effort, permissionMode });
        if (input.delegation !== undefined) yield* rememberFolder(threadId, cwd);
        if (firstTurn !== null) {
          const text = firstTurn.text.trim();
          if (text !== "" || firstTurn.files.length > 0 || firstTurn.project !== undefined) {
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
        const adapter = adapters[thread.provider];
        yield* adapter.checkInstalled;
        const permissionMode = newerAgentMode(yield* store.workspace, thread) ?? thread.permissionMode;
        // A thread without a session has said nothing yet, or went back to before some of what its session has.
        const rebuild =
          thread.providerSessionId === null &&
          (yield* store.threadEvents(threadId, 0)).some(({ event }) => event._tag === "ThreadRewound");
        threads.set(threadId, adapter);
        yield* store.append({ _tag: "ThreadResumed", threadId });
        if (permissionMode !== null && permissionMode !== thread.permissionMode) {
          yield* store.append({ _tag: "PermissionModeChanged", threadId, permissionMode });
        }
        yield* startSession(adapter, {
          threadId,
          cwd: thread.cwd,
          model: thread.model ?? undefined,
          effort: thread.effort ?? undefined,
          permissionMode: permissionMode ?? undefined,
          resumeSessionId: thread.providerSessionId ?? undefined,
          rebuild,
        });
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
        const before = yield* store.workspace;
        const thread = before.threads.get(threadId);
        // An agent can't be given another folder while its session runs, such as the worktree of a new thread.
        if (
          threads.has(threadId) &&
          thread?.activeTurnId === null &&
          givenFolders.get(threadId) !== foldersOf(before, thread)
        ) {
          yield* Effect.ignore(stopSession(threadId));
        }
        const existing = threads.get(threadId);
        if (existing) {
          const workspace = yield* store.workspace;
          const mode = thread === undefined ? null : newerAgentMode(workspace, thread);
          if (mode !== null && mode !== (thread?.permissionMode ?? "default")) {
            yield* existing.setPermissionMode(threadId, mode).pipe(Effect.ignore);
          }
          return yield* existing.sendTurn(threadId, turn);
        }
        const adapter = yield* resumeSession(threadId);
        return yield* adapter.sendTurn(threadId, turn);
      });

      const sendTurn = Effect.fn("ProviderService.sendTurn")(function* (threadId: string, message: OutgoingMessage) {
        return yield* startTurn(threadId, yield* openMessage(threadId, message));
      });

      const steerTurn = Effect.fn("ProviderService.steerTurn")(function* (threadId: string, message: OutgoingMessage) {
        const turn = yield* openMessage(threadId, message);
        const adapter = threads.get(threadId);
        if (adapter !== undefined && (yield* adapter.steer(threadId, turn))) return;
        yield* startTurn(threadId, turn);
      });

      const queueMessage = Effect.fn("ProviderService.queueMessage")(function* (
        threadId: string,
        message: OutgoingMessage,
      ) {
        const turn = yield* openMessage(threadId, message);
        const thread = yield* findWritable(yield* store.workspace, threadId);
        // Another agent does not get a thread to go on that stopped before the user's plan was used up.
        const held = message.fromThread !== undefined && thread.usageStop?.reached != null;
        if (thread.activeTurnId === null && !held) {
          yield* startTurn(threadId, turn);
          return;
        }
        const { text, files, gitAction, fromThread, fromApp } = turn;
        const attachments = files.map(({ attachment }) => attachment);
        yield* store.append({
          _tag: "MessageQueued",
          threadId,
          message: {
            messageId: crypto.randomUUID(),
            text,
            attachments,
            ...(gitAction !== undefined ? { gitAction } : {}),
            ...(fromThread !== undefined ? { fromThread } : {}),
            ...(fromApp !== undefined ? { fromApp } : {}),
          },
        });
      });

      /** The delegate as it was asked for. Its thread names its model as the provider does, which can be another name. */
      const delegateOf = Effect.fnUntraced(function* ({ threadId, title, provider, model }: ThreadState, by: string) {
        const started = (yield* store.threadEvents(by, 0)).findLast(
          ({ event }) => event._tag === "DelegateStarted" && event.delegate.threadId === threadId,
        );
        if (started?.event._tag === "DelegateStarted") return started.event.delegate;
        return { threadId, title: title ?? "", provider, model } satisfies Delegate;
      });

      const delegateAgain = Effect.fn("ProviderService.delegateAgain")(function* (
        delegate: ThreadState,
        by: string,
        text: string,
      ) {
        const { threadId } = delegate;
        const asked = yield* delegateOf(delegate, by);
        // Before the message, so that its report finds who waits for it.
        yield* store.appendFrom(({ threads }) =>
          threads.get(by)?.delegates.includes(threadId) === false
            ? [{ _tag: "DelegateStarted", threadId: by, delegate: asked }]
            : [],
        );
        yield* rememberFolder(threadId, delegate.cwd);
        yield* queueMessage(threadId, { text, fromThread: by }).pipe(
          Effect.tapError(() => {
            handedOver.delete(threadId);
            return store.append({ _tag: "DelegateEnded", threadId: by, delegateId: threadId, status: "error" });
          }),
        );
      });

      /** What the delegate left behind, which is no longer kept for it. */
      const outcomeOf = Effect.fnUntraced(function* (delegate: ThreadState, by: ThreadState) {
        const before = handedOver.get(delegate.threadId);
        handedOver.delete(delegate.threadId);
        const changes =
          before === undefined
            ? null
            : yield* git.changesSinceSnapshot(delegate.cwd, before).pipe(Effect.orElseSucceed(() => null));
        const own = delegate.worktreeId === null || delegate.worktreeId === by.worktreeId ? null : delegate.worktreeId;
        const worktree = own === null ? undefined : (yield* store.workspace).worktrees.get(own);
        return {
          changes,
          worktree:
            worktree === undefined || worktree.removed ? null : { path: worktree.path, branch: worktree.branch },
        } satisfies DelegateOutcome;
      });

      /** What the delegate said last in the turn, which is its report. */
      const lastWords = Effect.fnUntraced(function* (threadId: string, turnId: string | null) {
        const said = (yield* store.threadEvents(threadId, 0)).findLast(
          ({ event }) =>
            event._tag === "MessageCompleted" &&
            event.turnId === turnId &&
            event.parentToolUseId === undefined &&
            event.text.trim() !== "",
        );
        return said?.event._tag === "MessageCompleted" ? said.event.text : "(It ended without a word.)";
      });

      /**
       * A turn of a delegate is over: the agent it works for gets its report, in the running turn or in one of its own.
       * One that was interrupted has none, as it was the user who stopped it.
       */
      const endDelegate = Effect.fnUntraced(function* ({
        threadId,
        turnId,
        status,
        error,
      }: {
        readonly threadId: string;
        /** Null if it could not go on with its next message. */
        readonly turnId: string | null;
        readonly status: "completed" | "interrupted" | "error";
        readonly error?: string | undefined;
      }) {
        const { threads } = yield* store.workspace;
        const delegate = threads.get(threadId);
        const by = delegate?.delegatedBy == null ? undefined : threads.get(delegate.delegatedBy);
        if (delegate === undefined || by === undefined || !by.delegates.includes(threadId)) return;
        // It goes on with the next message.
        if (status === "completed" && delegate.queuedMessages.length > 0) return;
        yield* store.append({ _tag: "DelegateEnded", threadId: by.threadId, delegateId: threadId, status });
        if (status === "interrupted") {
          handedOver.delete(threadId);
          return;
        }
        const text = status === "error" ? (error ?? "Unknown error") : yield* lastWords(threadId, turnId);
        const report = { ...(yield* delegateOf(delegate, by.threadId)), status };
        yield* outcomeOf(delegate, by).pipe(
          Effect.flatMap((outcome) =>
            steerTurn(by.threadId, { text, report, outcome }).pipe(
              Effect.catch((err) => {
                const reason = err._tag === "ProviderUnavailable" ? err.message : err._tag;
                const message = serverMessages()("provider.delegateReportFailed", { reason });
                return store.append({ _tag: "ProviderError", threadId: by.threadId, message });
              }),
              withThreadLock(by.threadId),
            ),
          ),
          Effect.forkIn(scope),
        );
      });

      const findQueued = (threadId: string, messageId: string) =>
        store.workspace.pipe(
          Effect.map(({ threads }) =>
            threads.get(threadId)?.queuedMessages.find((message) => message.messageId === messageId),
          ),
        );

      /** It leaves the queue only once it is sent, so that it is not lost where that fails. */
      const sendQueued = Effect.fnUntraced(function* (threadId: string, queued: QueuedMessage) {
        const { messageId, text, attachments, gitAction, fromThread, fromApp } = queued;
        const attachmentIds = attachments.map(({ id }) => id);
        yield* steerTurn(threadId, { text, attachmentIds, gitAction, fromThread, fromApp });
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
        // It is to stop here, and goes on with the queue once it goes on.
        if (thread.usageStop?.reached != null) return;
        yield* sendQueued(threadId, next).pipe(
          Effect.catch((err) => {
            const reason = err._tag === "ProviderUnavailable" ? err.message : err._tag;
            const message = serverMessages()("provider.queueSendFailed", { reason });
            return store
              .append({ _tag: "ProviderError", threadId, message, unsent: true })
              .pipe(Effect.andThen(endDelegate({ threadId, turnId: null, status: "error", error: message })));
          }),
        );
      });

      yield* store.live.pipe(
        Stream.runForEach(
          Effect.fnUntraced(function* ({ event }) {
            if (event._tag !== "TurnCompleted") return;
            yield* endDelegate(event);
            if (!threads.has(event.threadId)) return;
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

      const setModel = Effect.fn("ProviderService.setModel")(function* (threadId: string, model: string) {
        yield* findWritable(yield* store.workspace, threadId);
        const adapter = threads.get(threadId);
        if (adapter) {
          yield* adapter.setModel(threadId, model);
          return;
        }
        yield* store.append({ _tag: "ModelChanged", threadId, model });
      });

      const setEffort = Effect.fn("ProviderService.setEffort")(function* (threadId: string, effort: EffortLevel) {
        yield* findWritable(yield* store.workspace, threadId);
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
            if (thread !== undefined && thread.activeTurnId !== null) {
              // Neither can change what it does without asking while it works.
              if (provider === "grok") return;
              if (
                provider === "antigravity" &&
                (permissionMode === SKIP_PERMISSIONS || thread.permissionMode === SKIP_PERMISSIONS)
              ) {
                return;
              }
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
      }: Parameters<ProviderService["Service"]["generateText"]>[0]) {
        const { agents } = (yield* store.workspace).settings;
        return yield* adapters[provider].generateText({
          cwd,
          model: model ?? agents[provider].defaultModel ?? undefined,
          effort: effort ?? agents[provider].defaultEffort ?? undefined,
          prompt,
        });
      });

      const fetchProviderCatalog = (provider: ProviderKind, refresh: boolean): Effect.Effect<ProviderCatalogEntry> => {
        return Semaphore.withPermits(
          modelLocks[provider],
          1,
        )(
          Effect.gen(function* () {
            const cached = modelCache.get(provider);
            if (!refresh && cached && cached.error === null) {
              return cached;
            }
            const entry = yield* adapters[provider].listModels().pipe(
              Effect.match({
                onSuccess: (catalog): ProviderCatalogEntry => ({
                  provider,
                  ...catalog,
                  error: null,
                }),
                onFailure: (err): ProviderCatalogEntry => ({
                  provider,
                  permissionModes: [],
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
        return yield* skillLists[provider](normalizeCwd(cwd) || cwd, options?.current === true);
      });

      const stopIfActive = Effect.fn("ProviderService.stopIfActive")(function* (threadId: string) {
        if (threads.has(threadId)) {
          yield* stopSession(threadId).pipe(Effect.ignore, withThreadLock(threadId));
        }
        yield* FiberMap.remove(idleStops, threadId);
      });

      const deleteThread: ProviderService["Service"]["deleteThread"] = Effect.fn("ProviderService.deleteThread")(
        function* (threadId) {
          yield* stopIfActive(threadId);
          handedOver.delete(threadId);
          // They are only shown in it.
          const delegates = [...(yield* store.workspace).threads.values()].filter((t) => t.delegatedBy === threadId);
          yield* Effect.forEach(delegates, (delegate) => deleteThread(delegate.threadId), { discard: true });
          yield* Effect.gen(function* () {
            if (!(yield* store.workspace).threads.has(threadId)) return;
            const files = yield* attachments.ofThread(threadId);
            yield* store.append({ _tag: "ThreadDeleted", threadId });
            yield* attachments.remove(files);
          }).pipe(withThreadLock(threadId));
          locks.delete(threadId);
        },
      );

      const rewindThread = Effect.fn("ProviderService.rewindThread")(function* (threadId: string, turnId: string) {
        const thread = yield* findWritable(yield* store.workspace, threadId);
        if (thread.activeTurnId !== null) return yield* new TurnInProgress({ threadId });
        const events = (yield* store.threadEvents(threadId, 0)).map(({ event }) => event);
        const from = events.findIndex((event) => event._tag === "TurnStarted" && event.turnId === turnId);
        if (from < 0) return yield* new TurnNotFound({ threadId, turnId });
        const kept = events.slice(0, from);
        const gone = events.slice(from);
        const startedIn = (part: ReadonlyArray<AppEvent>) =>
          new Set(part.flatMap((event) => (event._tag === "DelegateStarted" ? [event.delegate.threadId] : [])));
        const stillThere = startedIn(kept);
        const orphans = [...startedIn(gone)].filter((delegateId) => !stillThere.has(delegateId));
        // Nobody writes to the folder while it is put back. That is what can fail, so it comes before anything is gone.
        yield* Effect.forEach(orphans, stopIfActive, { discard: true });
        yield* checkpoints.restore({ threadId, turnId });
        if (threads.has(threadId)) yield* Effect.ignore(stopSession(threadId));
        yield* FiberMap.remove(idleStops, threadId);
        // Before the turn leaves the log, so that their last words leave it too.
        yield* Effect.forEach(orphans, deleteThread, { discard: true });
        yield* store.append({ _tag: "ThreadRewound", threadId, turnId });
        yield* checkpoints.keepOnly(
          threadId,
          new Set(kept.flatMap((event) => (event._tag === "TurnStarted" ? [event.turnId] : []))),
        );
        yield* attachments.remove(
          gone.flatMap((event) =>
            event._tag === "TurnStarted" || event._tag === "TurnSteered"
              ? (event.attachments ?? []).map(({ id }) => id)
              : [],
          ),
        );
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
        delegateAgain: (delegate, by, text) => withThreadLock(delegate.threadId)(delegateAgain(delegate, by, text)),
        sendQueuedMessage: (threadId, messageId) => withThreadLock(threadId)(sendQueuedMessage(threadId, messageId)),
        removeQueuedMessage: (threadId, messageId) =>
          withThreadLock(threadId)(removeQueuedMessage(threadId, messageId)),
        interrupt,
        respondToApproval: (threadId, requestId, response) =>
          Effect.flatMap(adapterFor(threadId), (a) => a.respondToApproval(threadId, requestId, response)),
        setModel: (threadId, model) => withThreadLock(threadId)(setModel(threadId, model)),
        setEffort: (threadId, effort) => withThreadLock(threadId)(setEffort(threadId, effort)),
        applyAgentPermissionMode,
        generateText,
        listProviderModels,
        getProviderModels: (provider) => fetchProviderCatalog(provider, false),
        listProviderSkills,
        rewindThread: (threadId, turnId) => withThreadLock(threadId)(rewindThread(threadId, turnId)),
        stopIfActive,
        deleteThread,
      });
    }),
  );
}
