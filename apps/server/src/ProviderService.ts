import { Context, Effect, Layer } from "effect"
import { ProviderUnavailable, ThreadNotFound, type Decision, type ProviderKind } from "@ade/protocol"
import { EventStore } from "./EventStore"
import { ClaudeAdapter } from "./providers/ClaudeAdapter"
import type { ProviderAdapter } from "./providers/ProviderAdapter"

/** Single entry point for thread operations: routes each thread to its adapter. */
export class ProviderService extends Context.Service<ProviderService, {
  startThread(input: {
    readonly provider: ProviderKind
    readonly cwd: string
    readonly model?: string | undefined
  }): Effect.Effect<{ threadId: string }, ProviderUnavailable>
  sendTurn: ProviderAdapter["sendTurn"]
  interrupt: ProviderAdapter["interrupt"]
  respondToApproval: ProviderAdapter["respondToApproval"]
  stopThread: ProviderAdapter["stopSession"]
}>()("ade/server/ProviderService") {
  static readonly layer = Layer.effect(
    ProviderService,
    Effect.gen(function*() {
      const store = yield* EventStore
      const adapters = new Map<ProviderKind, ProviderAdapter>([
        ["claude", yield* ClaudeAdapter],
        // ["codex", yield* CodexAdapter], ...
      ])
      const threads = new Map<string, ProviderAdapter>()

      const adapterFor = (threadId: string) => {
        const adapter = threads.get(threadId)
        return adapter ? Effect.succeed(adapter) : Effect.fail(new ThreadNotFound({ threadId }))
      }

      const startThread = Effect.fn("ProviderService.startThread")(function*(input: {
        readonly provider: ProviderKind
        readonly cwd: string
        readonly model?: string | undefined
      }) {
        const adapter = adapters.get(input.provider)
        if (!adapter) return yield* new ProviderUnavailable({ provider: input.provider })
        const threadId = crypto.randomUUID()
        threads.set(threadId, adapter)
        yield* store.append({ _tag: "ThreadStarted", threadId, provider: input.provider, cwd: input.cwd })
        yield* adapter.startSession({ threadId, cwd: input.cwd, model: input.model })
        return { threadId }
      })

      const stopThread = Effect.fn("ProviderService.stopThread")(function*(threadId: string) {
        const adapter = yield* adapterFor(threadId)
        yield* adapter.stopSession(threadId)
        threads.delete(threadId)
        yield* store.append({ _tag: "ThreadStopped", threadId })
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
      })
    }),
  )
}
