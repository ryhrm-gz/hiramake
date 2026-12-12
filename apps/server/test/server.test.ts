import { expect, test } from "bun:test"
import type { query, SDKUserMessage } from "@anthropic-ai/claude-agent-sdk"
import { BunHttpServer } from "@effect/platform-bun"
import { Effect, Layer } from "effect"
import { Sse } from "effect/encoding"
import { HttpRouter, HttpServer } from "effect/http"
import { HttpApiClient } from "effect/http-api"
import { Api, type AppEvent, type StoredEvent } from "@ade/protocol"
import { EventStore } from "../src/EventStore"
import { HttpLive } from "../src/Http"
import { ProviderService } from "../src/ProviderService"
import { ClaudeAdapter } from "../src/providers/ClaudeAdapter"

const fakeQuery = (({ prompt, options }: any) => {
  const gen = (async function*() {
    let first = true
    for await (const _msg of prompt as AsyncIterable<SDKUserMessage>) {
      if (first) {
        first = false
        yield { type: "system", subtype: "init", model: "fake-model", session_id: options.sessionId }
      }
      for (const text of ["Let me ", "check."]) {
        yield {
          type: "stream_event",
          parent_tool_use_id: null,
          event: { type: "content_block_delta", index: 0, delta: { type: "text_delta", text } },
        }
      }
      yield { type: "assistant", parent_tool_use_id: null, message: { content: [{ type: "text", text: "Let me check." }] } }
      yield {
        type: "assistant",
        parent_tool_use_id: null,
        message: { content: [{ type: "tool_use", id: "tu1", name: "Bash", input: { command: "ls" } }] },
      }
      const decision = await options.canUseTool("Bash", { command: "ls" }, { signal: new AbortController().signal })
      const allowed = decision.behavior === "allow"
      yield {
        type: "user",
        parent_tool_use_id: null,
        message: {
          role: "user",
          content: [{ type: "tool_result", tool_use_id: "tu1", content: allowed ? "a.txt\nb.txt" : decision.message, is_error: !allowed }],
        },
      }
      yield { type: "result", subtype: "success", is_error: false, total_cost_usd: 0.01, duration_ms: 1200 }
    }
  })()
  return Object.assign(gen, { interrupt: async () => {}, close: () => void gen.return(undefined) })
}) as unknown as typeof query

/** Minimal SSE client on top of fetch, using Effect's SSE parser. */
const openEvents = (url: string, headers: Record<string, string> = {}) =>
  Effect.acquireRelease(
    Effect.promise(async () => {
      const controller = new AbortController()
      const events: StoredEvent[] = []
      let wake = () => {}
      const parser = Sse.makeParser((e) => {
        if (e._tag === "Event") {
          events.push(JSON.parse(e.data))
          wake()
        }
      })
      const res = await fetch(url, { headers, signal: controller.signal })
      ;(async () => {
        for await (const chunk of res.body!.pipeThrough(new TextDecoderStream())) parser.feed(chunk)
      })().catch(() => {})
      const waitFor = async (pred: (e: AppEvent) => boolean) => {
        for (;;) {
          const hit = events.find((s) => pred(s.event))
          if (hit) return hit.event
          await new Promise<void>((r) => (wake = r))
        }
      }
      return { events, waitFor, close: () => controller.abort() }
    }),
    (sse) => Effect.sync(sse.close),
  )

const TestLive = HttpRouter.serve(HttpLive, { disableLogger: true, disableListenLog: true }).pipe(
  Layer.provide(
    ProviderService.layer.pipe(
      Layer.provideMerge(ClaudeAdapter.layerWith(fakeQuery)),
      Layer.provideMerge(EventStore.layer(":memory:")),
    ),
  ),
  Layer.provideMerge(BunHttpServer.layerTest),
)

test("thread round trip over HTTP + SSE", async () => {
  const program = Effect.gen(function*() {
    const client = yield* HttpApiClient.make(Api)
    const base = yield* HttpServer.addressFormattedWith(Effect.succeed)

    // unknown thread → typed 404 error
    const notFound = yield* Effect.flip(client.sendTurn({ params: { threadId: "nope" }, payload: { text: "hi" } }))
    expect(notFound._tag).toBe("ThreadNotFound")

    const { threadId } = yield* client.startThread({ payload: { provider: "claude", cwd: "/tmp" } })
    const sse = yield* openEvents(`${base}/events?threadId=${threadId}`)

    yield* client.sendTurn({ params: { threadId }, payload: { text: "list files" } })

    // a second turn while one is running → 409
    const busy = yield* Effect.flip(client.sendTurn({ params: { threadId }, payload: { text: "again" } }))
    expect(busy._tag).toBe("TurnInProgress")

    const approval = yield* Effect.promise(() => sse.waitFor((e) => e._tag === "ApprovalRequested"))
    if (approval._tag !== "ApprovalRequested") throw new Error("unreachable")
    expect(approval.toolName).toBe("Bash")
    yield* client.respondToApproval({ params: { threadId, requestId: approval.requestId }, payload: { decision: "allow" } })

    const done = yield* Effect.promise(() => sse.waitFor((e) => e._tag === "TurnCompleted"))
    expect(done._tag === "TurnCompleted" && done.status).toBe("completed")

    const tags = sse.events.map((s) => s.event._tag)
    expect(tags).toEqual([
      "ThreadStarted",
      "TurnStarted",
      "SessionReady",
      "MessageDelta",
      "MessageDelta",
      "MessageCompleted",
      "ToolStarted",
      "ApprovalRequested",
      "ApprovalResolved",
      "ToolCompleted",
      "TurnCompleted",
    ])
    expect(sse.events.map((s) => s.seq)).toEqual(tags.map((_, i) => i + 1))

    // a reconnecting client sends Last-Event-ID and only gets what it missed
    const resumed = yield* openEvents(`${base}/events?threadId=${threadId}`, { "last-event-id": "9" })
    yield* Effect.promise(() => resumed.waitFor((e) => e._tag === "TurnCompleted"))
    expect(resumed.events.map((s) => s.seq)).toEqual([10, 11])

    yield* client.stopThread({ params: { threadId } })
    yield* Effect.promise(() => resumed.waitFor((e) => e._tag === "ThreadStopped"))
  })

  await Effect.runPromise(program.pipe(Effect.scoped, Effect.provide(TestLive)))
})
