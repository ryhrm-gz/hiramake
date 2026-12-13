import { Context, Duration, Effect, FiberMap, Layer, Semaphore, Stream } from "effect"
import {
  normalizeCwd,
  ProviderUnavailable,
  ThreadAlreadyActive,
  ThreadArchived,
  ThreadNotFound,
  type Decision,
  type PermissionMode,
  type ProviderKind,
  type TurnInProgress,
} from "@ade/protocol"
import { EventStore } from "./EventStore"
import { AntigravityAdapter } from "./providers/AntigravityAdapter"
import { ClaudeAdapter } from "./providers/ClaudeAdapter"
import type { ProviderAdapter } from "./providers/ProviderAdapter"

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
    readonly permissionMode?: PermissionMode | undefined
    readonly initialMessage?: string | undefined
  }): Effect.Effect<{ threadId: string }, ProviderUnavailable>
  sendTurn(
    threadId: string,
    text: string,
  ): Effect.Effect<{ turnId: string }, ThreadNotFound | TurnInProgress | ProviderUnavailable | ThreadArchived>
  interrupt: ProviderAdapter["interrupt"]
  respondToApproval: ProviderAdapter["respondToApproval"]
  stopThread: ProviderAdapter["stopSession"]
  resumeThread(
    threadId: string,
  ): Effect.Effect<void, ThreadNotFound | ThreadAlreadyActive | ProviderUnavailable | ThreadArchived>
  setPermissionMode: ProviderAdapter["setPermissionMode"]
  /** Stops the thread's agent session if one is running; a stopped thread is left as is. */
  stopIfActive(threadId: string): Effect.Effect<void>
  /** Stops the thread if needed, records ThreadDeleted and drops its events. */
  deleteThread(threadId: string): Effect.Effect<void>
}>()("ade/server/ProviderService") {
  static readonly layer = Layer.effect(
    ProviderService,
    Effect.gen(function*() {
      const store = yield* EventStore
      const idleTimeout = yield* ThreadIdleTimeout
      const adapters = new Map<ProviderKind, ProviderAdapter>([
        ["claude", yield* ClaudeAdapter],
        ["antigravity", yield* AntigravityAdapter],
      ])
      const threads = new Map<string, ProviderAdapter>()
      const idleStops = yield* FiberMap.make<string>()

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
            error: "Server restarted",
          })
        }
        yield* store.append({ _tag: "ThreadStopped", threadId: record.threadId })
      }

      const handleUnexpectedExit = Effect.fn("ProviderService.handleUnexpectedExit")(function*(threadId: string) {
        if (!threads.delete(threadId)) return
        yield* store.append({ _tag: "ThreadStopped", threadId })
      })

      const startThread = Effect.fn("ProviderService.startThread")(function*(input: {
        readonly provider: ProviderKind
        readonly cwd: string
        readonly model?: string | undefined
        readonly permissionMode?: PermissionMode | undefined
        readonly initialMessage?: string | undefined
      }) {
        const adapter = adapters.get(input.provider)
        if (!adapter) return yield* new ProviderUnavailable({ provider: input.provider })
        const cwd = normalizeCwd(input.cwd) || input.cwd
        const threadId = crypto.randomUUID()
        threads.set(threadId, adapter)
        yield* store.append({
          _tag: "ThreadStarted",
          threadId,
          provider: input.provider,
          cwd,
          ...(input.model !== undefined ? { model: input.model } : {}),
          ...(input.permissionMode !== undefined ? { permissionMode: input.permissionMode } : {}),
        })
        yield* adapter.startSession({
          threadId,
          cwd,
          model: input.model,
          permissionMode: input.permissionMode,
          onUnexpectedExit: () => handleUnexpectedExit(threadId),
        })
        yield* scheduleIdleStop(threadId)
        if (input.initialMessage !== undefined) {
          const initialText = input.initialMessage.trim()
          if (initialText !== "") {
            yield* adapter.sendTurn(threadId, initialText).pipe(Effect.orDie)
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
        threads.set(threadId, adapter)
        yield* store.append({ _tag: "ThreadResumed", threadId })
        yield* adapter.startSession({
          threadId,
          cwd: record.cwd,
          model: record.model,
          permissionMode: record.permissionMode,
          resumeSessionId: record.providerSessionId,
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

      const sendTurn = Effect.fn("ProviderService.sendTurn")(function*(threadId: string, text: string) {
        const adapter = threads.get(threadId) ?? (yield* resumeSession(threadId))
        return yield* adapter.sendTurn(threadId, text)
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
          yield* store.append({ _tag: "ThreadDeleted", threadId })
          yield* store.purgeThread(threadId)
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
        sendTurn: (threadId, text) => withThreadLock(threadId)(sendTurn(threadId, text)),
        interrupt,
        respondToApproval: (threadId, requestId, decision: Decision, message) =>
          Effect.flatMap(adapterFor(threadId), (a) => a.respondToApproval(threadId, requestId, decision, message)),
        stopThread,
        resumeThread: (threadId) => withThreadLock(threadId)(resumeThread(threadId)),
        setPermissionMode: (threadId, permissionMode) =>
          withThreadLock(threadId)(setPermissionMode(threadId, permissionMode)),
        stopIfActive,
        deleteThread,
      })
    }),
  )
}
