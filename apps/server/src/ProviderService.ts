import { Context, Effect, Layer } from "effect"
import {
  normalizeCwd,
  ProviderUnavailable,
  ThreadAlreadyActive,
  ThreadNotFound,
  type Decision,
  type PermissionMode,
  type ProviderKind,
} from "@ade/protocol"
import { EventStore } from "./EventStore"
import { AntigravityAdapter } from "./providers/AntigravityAdapter"
import { ClaudeAdapter } from "./providers/ClaudeAdapter"
import type { ProviderAdapter } from "./providers/ProviderAdapter"

/** Single entry point for thread operations: routes each thread to its adapter. */
export class ProviderService extends Context.Service<ProviderService, {
  startThread(input: {
    readonly provider: ProviderKind
    readonly cwd: string
    readonly model?: string | undefined
    readonly permissionMode?: PermissionMode | undefined
    readonly initialMessage?: string | undefined
  }): Effect.Effect<{ threadId: string }, ProviderUnavailable>
  sendTurn: ProviderAdapter["sendTurn"]
  interrupt: ProviderAdapter["interrupt"]
  respondToApproval: ProviderAdapter["respondToApproval"]
  stopThread: ProviderAdapter["stopSession"]
  resumeThread(threadId: string): Effect.Effect<void, ThreadNotFound | ThreadAlreadyActive | ProviderUnavailable>
  setPermissionMode: ProviderAdapter["setPermissionMode"]
}>()("ade/server/ProviderService") {
  static readonly layer = Layer.effect(
    ProviderService,
    Effect.gen(function*() {
      const store = yield* EventStore
      const adapters = new Map<ProviderKind, ProviderAdapter>([
        ["claude", yield* ClaudeAdapter],
        ["antigravity", yield* AntigravityAdapter],
      ])
      const threads = new Map<string, ProviderAdapter>()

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
        if (input.initialMessage !== undefined) {
          const initialText = input.initialMessage.trim()
          if (initialText !== "") {
            yield* adapter.sendTurn(threadId, initialText).pipe(Effect.orDie)
          }
        }
        return { threadId }
      })

      const stopThread = Effect.fn("ProviderService.stopThread")(function*(threadId: string) {
        const adapter = yield* adapterFor(threadId)
        threads.delete(threadId)
        yield* adapter.stopSession(threadId)
        yield* store.append({ _tag: "ThreadStopped", threadId })
      })

      const resumeThread = Effect.fn("ProviderService.resumeThread")(function*(threadId: string) {
        if (threads.has(threadId)) return yield* new ThreadAlreadyActive({ threadId })
        const record = yield* store.threadRecord(threadId)
        if (!record) return yield* new ThreadNotFound({ threadId })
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
      })

      // On shutdown, stop every thread so the log ends with ThreadStopped.
      yield* Effect.addFinalizer(() =>
        Effect.forEach([...threads.keys()], (id) => Effect.ignore(stopThread(id)), { discard: true })
      )

      return ProviderService.of({
        startThread,
        sendTurn: (threadId, text) => Effect.flatMap(adapterFor(threadId), (a) => a.sendTurn(threadId, text)),
        interrupt: (threadId) => Effect.flatMap(adapterFor(threadId), (a) => a.interrupt(threadId)),
        respondToApproval: (threadId, requestId, decision: Decision, message) =>
          Effect.flatMap(adapterFor(threadId), (a) => a.respondToApproval(threadId, requestId, decision, message)),
        stopThread,
        resumeThread,
        setPermissionMode: (threadId, permissionMode) =>
          Effect.flatMap(adapterFor(threadId), (a) => a.setPermissionMode(threadId, permissionMode)),
      })
    }),
  )
}
