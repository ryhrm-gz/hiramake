import { Context, Duration, Effect, FiberMap, Layer, Semaphore, Stream } from "effect"
import {
  type AttachmentNotFound,
  type EffortLevel,
  type GitAction,
  type MessageInput,
  normalizeCwd,
  type ProviderCatalogEntry,
  ProviderKinds,
  type ProviderModelsResponse,
  type ProviderSkill,
  ProviderSkillsFailed,
  ProviderUnavailable,
  ThreadAlreadyActive,
  ThreadArchived,
  ThreadNotFound,
  TurnInProgress,
  type PermissionMode,
  type ProviderKind,
} from "@ade/protocol"
import { AttachmentStore } from "./AttachmentStore"
import { EventStore } from "./EventStore"
import { AntigravityAdapter } from "./providers/AntigravityAdapter"
import { ClaudeAdapter } from "./providers/ClaudeAdapter"
import { type ProviderAdapter, TextGenerationFailed } from "./providers/ProviderAdapter"

/** How long a thread may sit with no turn running before its agent process is stopped. */
export const ThreadIdleTimeout = Context.Reference<Duration.Input>("ade/server/ThreadIdleTimeout", {
  defaultValue: () => Duration.minutes(5),
})

/**
 * Single entry point for thread operations: routes each thread to its adapter.
 *
 * An agent session is an internal resource, not something clients manage: a
 * thread idle for ThreadIdleTimeout is stopped, and the next turn sent to a
 * stopped thread resumes its session first.
 */
export class ProviderService extends Context.Service<ProviderService, {
  startThread(input: {
    readonly provider: ProviderKind
    readonly cwd: string
    readonly model?: string | undefined
    readonly effort?: EffortLevel | undefined
    readonly permissionMode?: PermissionMode | undefined
    readonly gitAction?: GitAction | undefined
    readonly initialMessage?: MessageInput | undefined
  }): Effect.Effect<{ threadId: string }, ProviderUnavailable | AttachmentNotFound>
  sendTurn(
    threadId: string,
    message: MessageInput,
  ): Effect.Effect<
    { turnId: string },
    ThreadNotFound | TurnInProgress | ProviderUnavailable | ThreadArchived | AttachmentNotFound
  >
  interrupt: ProviderAdapter["interrupt"]
  respondToApproval: ProviderAdapter["respondToApproval"]
  stopThread: ProviderAdapter["stopSession"]
  resumeThread(
    threadId: string,
  ): Effect.Effect<void, ThreadNotFound | ThreadAlreadyActive | ProviderUnavailable | ThreadArchived>
  setPermissionMode: ProviderAdapter["setPermissionMode"]
  setModel(threadId: string, model: string): Effect.Effect<void, ThreadNotFound | TurnInProgress | ThreadArchived>
  setEffort(threadId: string, effort: EffortLevel): Effect.Effect<void, ThreadNotFound | TurnInProgress | ThreadArchived>
  applyAgentPermissionMode(provider: ProviderKind, permissionMode: PermissionMode): Effect.Effect<void>
  /**
   * Has an agent answer one prompt outside any thread. `model` and `effort` are null for the
   * provider's defaults, as for a new thread.
   */
  generateText(input: {
    readonly provider: ProviderKind
    readonly model: string | null
    readonly effort: EffortLevel | null
    readonly cwd: string
    readonly prompt: string
  }): Effect.Effect<string, TextGenerationFailed>
  listProviderModels(options?: { readonly refresh?: boolean | undefined }): Effect.Effect<ProviderModelsResponse>
  listProviderSkills(
    provider: ProviderKind,
    cwd: string,
  ): Effect.Effect<ReadonlyArray<ProviderSkill>, ProviderSkillsFailed>
  /** Stops the thread's agent session if one is running; a stopped thread is left as is. */
  stopIfActive(threadId: string): Effect.Effect<void>
  /** Stops the thread if needed and drops its events and attachments. Nothing happens if there is no such thread. */
  deleteThread(threadId: string): Effect.Effect<void>
}>()("ade/server/ProviderService") {
  static readonly layer = Layer.effect(
    ProviderService,
    Effect.gen(function*() {
      const store = yield* EventStore
      const attachments = yield* AttachmentStore
      const idleTimeout = yield* ThreadIdleTimeout
      const adapters = new Map<ProviderKind, ProviderAdapter>([
        ["claude", yield* ClaudeAdapter],
        ["antigravity", yield* AntigravityAdapter],
      ])
      const threads = new Map<string, ProviderAdapter>()
      const idleStops = yield* FiberMap.make<string>()
      const modelCache = new Map<ProviderKind, ProviderCatalogEntry>()
      const modelLocks = new Map<ProviderKind, Semaphore.Semaphore>([
        ["claude", Semaphore.makeUnsafe(1)],
        ["antigravity", Semaphore.makeUnsafe(1)],
      ])

      // Starting, stopping and sending to one thread never interleave.
      const locks = new Map<string, Semaphore.Semaphore>()
      const withThreadLock = (threadId: string) => {
        let lock = locks.get(threadId)
        if (!lock) {
          lock = Semaphore.makeUnsafe(1)
          locks.set(threadId, lock)
        }
        return Semaphore.withPermits(lock, 1)
      }

      const adapterFor = (threadId: string) => {
        const adapter = threads.get(threadId)
        return adapter ? Effect.succeed(adapter) : Effect.fail(new ThreadNotFound({ threadId }))
      }

      // Close any threads left open by an ungraceful previous shutdown so clients and resume work cleanly.
      const stale = yield* store.openThreads()
      for (const record of stale) {
        if (record.activeTurnId !== undefined) {
          yield* store.append({
            _tag: "TurnCompleted",
            threadId: record.threadId,
            turnId: record.activeTurnId,
            status: "interrupted",
            error: "サーバーが再起動されました",
          })
        }
        yield* store.append({ _tag: "ThreadStopped", threadId: record.threadId })
      }

      yield* attachments.removeAbandoned(yield* store.attachmentIds())

      const openMessage = ({ text, attachmentIds }: MessageInput) =>
        Effect.forEach(attachmentIds ?? [], attachments.open).pipe(Effect.map((files) => ({ text, files })))

      const handleUnexpectedExit = Effect.fn("ProviderService.handleUnexpectedExit")(function*(threadId: string) {
        if (!threads.delete(threadId)) return
        yield* store.append({ _tag: "ThreadStopped", threadId })
      })

      const startThread = Effect.fn("ProviderService.startThread")(function*(input: {
        readonly provider: ProviderKind
        readonly cwd: string
        readonly model?: string | undefined
        readonly effort?: EffortLevel | undefined
        readonly permissionMode?: PermissionMode | undefined
        readonly gitAction?: GitAction | undefined
        readonly initialMessage?: MessageInput | undefined
      }) {
        const adapter = adapters.get(input.provider)
        if (!adapter) return yield* new ProviderUnavailable({ provider: input.provider })
        // Before the thread exists, so a missing file leaves no empty thread behind.
        const firstTurn = input.initialMessage === undefined ? null : yield* openMessage(input.initialMessage)
        const cwd = normalizeCwd(input.cwd) || input.cwd
        const settings = yield* store.settings()
        const agentSettings = settings.agents[input.provider]
        const configuredMode = agentSettings.permissionMode
        const permissionMode = input.permissionMode ?? (configuredMode !== "default" ? configuredMode : undefined)
        const model = input.model ?? (agentSettings.defaultModel || undefined)
        const effort = input.effort ?? agentSettings.defaultEffort ?? undefined
        const threadId = crypto.randomUUID()
        threads.set(threadId, adapter)
        yield* store.append({
          _tag: "ThreadStarted",
          threadId,
          provider: input.provider,
          cwd,
          ...(model !== undefined ? { model } : {}),
          ...(effort !== undefined ? { effort } : {}),
          ...(permissionMode !== undefined ? { permissionMode } : {}),
          ...(input.gitAction !== undefined ? { gitAction: input.gitAction } : {}),
        })
        yield* adapter.startSession({
          threadId,
          cwd,
          model,
          effort,
          permissionMode,
          attachmentsDirectory: attachments.directory,
          onUnexpectedExit: () => handleUnexpectedExit(threadId),
        })
        yield* scheduleIdleStop(threadId)
        if (firstTurn !== null) {
          const text = firstTurn.text.trim()
          if (text !== "" || firstTurn.files.length > 0) {
            yield* adapter.sendTurn(threadId, { text, files: firstTurn.files }).pipe(Effect.orDie)
          }
        }
        return { threadId }
      })

      const stopSession = Effect.fnUntraced(function*(threadId: string) {
        const adapter = yield* adapterFor(threadId)
        threads.delete(threadId)
        yield* adapter.stopSession(threadId)
        yield* store.append({ _tag: "ThreadStopped", threadId })
      })

      const resumeSession = Effect.fnUntraced(function*(threadId: string) {
        const record = yield* store.threadRecord(threadId)
        if (!record) return yield* new ThreadNotFound({ threadId })
        const cwd = normalizeCwd(record.cwd)
        if ((yield* store.worktrees()).some((wt) => wt.removed && wt.path === cwd)) {
          return yield* new ThreadArchived({ threadId })
        }
        const adapter = adapters.get(record.provider)
        if (!adapter) return yield* new ProviderUnavailable({ provider: record.provider })
        const { settings, agentPermissionModeSeq } = yield* store.settingsState()
        const useAgentSetting = agentPermissionModeSeq[record.provider] > record.permissionModeSeq
        const permissionMode = useAgentSetting ? settings.agents[record.provider].permissionMode : record.permissionMode
        threads.set(threadId, adapter)
        yield* store.append({ _tag: "ThreadResumed", threadId })
        if (useAgentSetting && permissionMode !== undefined && permissionMode !== record.permissionMode) {
          yield* store.append({ _tag: "PermissionModeChanged", threadId, permissionMode })
        }
        yield* adapter.startSession({
          threadId,
          cwd: record.cwd,
          model: record.model,
          effort: record.effort,
          permissionMode,
          resumeSessionId: record.providerSessionId,
          attachmentsDirectory: attachments.directory,
          onUnexpectedExit: () => handleUnexpectedExit(threadId),
        })
        yield* scheduleIdleStop(threadId)
        return adapter
      })

      // Replaces any earlier timer for the thread; a timer that fires mid-turn does nothing,
      // and the turn's TurnCompleted starts a new one.
      const scheduleIdleStop = (threadId: string) =>
        FiberMap.run(
          idleStops,
          threadId,
          Effect.sleep(idleTimeout).pipe(
            Effect.andThen(
              Effect.gen(function*() {
                if (!threads.has(threadId)) return
                const record = yield* store.threadRecord(threadId)
                if (record?.activeTurnId !== undefined) return
                yield* stopSession(threadId)
              }).pipe(Effect.uninterruptible, withThreadLock(threadId)),
            ),
            Effect.ignore,
          ),
        ).pipe(Effect.asVoid)

      yield* store.live.pipe(
        Stream.runForEach(({ event }) =>
          event._tag === "TurnCompleted" && threads.has(event.threadId)
            ? scheduleIdleStop(event.threadId)
            : Effect.void
        ),
        Effect.forkScoped({ startImmediately: true }),
      )

      const sendTurn = Effect.fn("ProviderService.sendTurn")(function*(threadId: string, message: MessageInput) {
        const turn = yield* openMessage(message)
        const existing = threads.get(threadId)
        if (existing) {
          const record = yield* store.threadRecord(threadId)
          const { settings, agentPermissionModeSeq } = yield* store.settingsState()
          if (
            record &&
            agentPermissionModeSeq[record.provider] > record.permissionModeSeq &&
            (record.permissionMode ?? "default") !== settings.agents[record.provider].permissionMode
          ) {
            yield* existing.setPermissionMode(threadId, settings.agents[record.provider].permissionMode).pipe(
              Effect.ignore,
            )
          }
          return yield* existing.sendTurn(threadId, turn)
        }
        const adapter = yield* resumeSession(threadId)
        return yield* adapter.sendTurn(threadId, turn)
      })

      const interrupt = Effect.fn("ProviderService.interrupt")(function*(threadId: string) {
        const adapter = threads.get(threadId)
        if (adapter) return yield* adapter.interrupt(threadId)
        // A stopped thread has no turn to interrupt.
        if (!(yield* store.threadRecord(threadId))) return yield* new ThreadNotFound({ threadId })
      })

      const setPermissionMode = Effect.fn("ProviderService.setPermissionMode")(function*(
        threadId: string,
        permissionMode: PermissionMode,
      ) {
        const adapter = threads.get(threadId)
        if (adapter) return yield* adapter.setPermissionMode(threadId, permissionMode)
        // Stopped: record the mode so the next resume starts with it.
        if (!(yield* store.threadRecord(threadId))) return yield* new ThreadNotFound({ threadId })
        yield* store.append({ _tag: "PermissionModeChanged", threadId, permissionMode })
      })

      const setModel = Effect.fn("ProviderService.setModel")(function*(threadId: string, model: string) {
        const record = yield* store.threadRecord(threadId)
        if (!record) return yield* new ThreadNotFound({ threadId })
        const cwd = normalizeCwd(record.cwd)
        if ((yield* store.worktrees()).some((wt) => wt.removed && wt.path === cwd)) {
          return yield* new ThreadArchived({ threadId })
        }
        if (record.activeTurnId !== undefined) return yield* new TurnInProgress({ threadId })
        const adapter = threads.get(threadId)
        if (adapter) {
          yield* adapter.setModel(threadId, model)
          return
        }
        yield* store.append({ _tag: "ModelChanged", threadId, model })
      })

      const setEffort = Effect.fn("ProviderService.setEffort")(function*(threadId: string, effort: EffortLevel) {
        const record = yield* store.threadRecord(threadId)
        if (!record) return yield* new ThreadNotFound({ threadId })
        const cwd = normalizeCwd(record.cwd)
        if ((yield* store.worktrees()).some((wt) => wt.removed && wt.path === cwd)) {
          return yield* new ThreadArchived({ threadId })
        }
        if (record.activeTurnId !== undefined) return yield* new TurnInProgress({ threadId })
        const adapter = threads.get(threadId)
        if (adapter) {
          yield* adapter.setEffort(threadId, effort)
          return
        }
        yield* store.append({ _tag: "EffortChanged", threadId, effort })
      })

      const applyAgentPermissionMode = Effect.fn("ProviderService.applyAgentPermissionMode")(function*(
        provider: ProviderKind,
        permissionMode: PermissionMode,
      ) {
        for (const [threadId, adapter] of [...threads.entries()]) {
          if (adapter.kind !== provider) continue
          yield* Effect.gen(function*() {
            if (threads.get(threadId) !== adapter) return
            const record = yield* store.threadRecord(threadId)
            if (
              provider === "antigravity" &&
              record?.activeTurnId !== undefined &&
              (permissionMode === "bypassPermissions" || record.permissionMode === "bypassPermissions")
            ) {
              return
            }
            yield* adapter.setPermissionMode(threadId, permissionMode).pipe(Effect.ignore)
          }).pipe(withThreadLock(threadId))
        }
      })

      const generateText = Effect.fn("ProviderService.generateText")(function*({ provider, model, effort, cwd, prompt }: {
        readonly provider: ProviderKind
        readonly model: string | null
        readonly effort: EffortLevel | null
        readonly cwd: string
        readonly prompt: string
      }) {
        const adapter = adapters.get(provider)
        if (!adapter) return yield* new TextGenerationFailed({ message: `Provider ${provider} を利用できません` })
        const { agents } = yield* store.settings()
        return yield* adapter.generateText({
          cwd,
          model: model ?? agents[provider].defaultModel ?? undefined,
          effort: effort ?? agents[provider].defaultEffort ?? undefined,
          prompt,
        })
      })

      const fetchProviderCatalog = (provider: ProviderKind, refresh: boolean): Effect.Effect<ProviderCatalogEntry> => {
        const adapter = adapters.get(provider)
        if (!adapter) {
          return Effect.succeed({
            provider,
            models: [],
            defaultModelId: null,
            defaultEffort: null,
            error: `Provider ${provider} を利用できません`,
          })
        }
        const lock = modelLocks.get(provider)!
        return Semaphore.withPermits(lock, 1)(
          Effect.gen(function*() {
            const cached = modelCache.get(provider)
            if (!refresh && cached && cached.error === null) {
              return cached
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
            )
            modelCache.set(provider, entry)
            return entry
          }),
        )
      }

      const listProviderModels = Effect.fn("ProviderService.listProviderModels")(function*(options?: {
        readonly refresh?: boolean | undefined
      }) {
        const refresh = options?.refresh === true
        const providers = yield* Effect.forEach(ProviderKinds, (p) => fetchProviderCatalog(p, refresh), {
          concurrency: "unbounded",
        })
        return { providers }
      })

      const listProviderSkills = Effect.fn("ProviderService.listProviderSkills")(function*(
        provider: ProviderKind,
        cwd: string,
      ) {
        const adapter = adapters.get(provider)
        if (!adapter) {
          return yield* new ProviderSkillsFailed({ provider, message: `Provider ${provider} を利用できません` })
        }
        return yield* adapter.listSkills(normalizeCwd(cwd) || cwd)
      })

      const stopThread = Effect.fn("ProviderService.stopThread")(function*(threadId: string) {
        yield* stopSession(threadId).pipe(withThreadLock(threadId))
        yield* FiberMap.remove(idleStops, threadId)
      })

      const resumeThread = Effect.fn("ProviderService.resumeThread")(function*(threadId: string) {
        if (threads.has(threadId)) return yield* new ThreadAlreadyActive({ threadId })
        yield* resumeSession(threadId)
      })

      const stopIfActive = Effect.fn("ProviderService.stopIfActive")(function*(threadId: string) {
        if (threads.has(threadId)) {
          yield* stopSession(threadId).pipe(Effect.ignore, withThreadLock(threadId))
        }
        yield* FiberMap.remove(idleStops, threadId)
      })

      const deleteThread = Effect.fn("ProviderService.deleteThread")(function*(threadId: string) {
        yield* stopIfActive(threadId)
        yield* Effect.gen(function*() {
          if (!(yield* store.threadRecord(threadId))) return
          yield* attachments.remove(yield* store.attachmentIds(threadId))
          yield* store.append({ _tag: "ThreadDeleted", threadId })
        }).pipe(withThreadLock(threadId))
        locks.delete(threadId)
      })

      // On shutdown, stop every thread so the log ends with ThreadStopped.
      yield* Effect.addFinalizer(() =>
        Effect.forEach([...threads.keys()], (id) => Effect.ignore(withThreadLock(id)(stopSession(id))), {
          discard: true,
        })
      )

      return ProviderService.of({
        startThread,
        sendTurn: (threadId, message) => withThreadLock(threadId)(sendTurn(threadId, message)),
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
      })
    }),
  )
}
