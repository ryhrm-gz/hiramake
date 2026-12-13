import { expect, test } from "bun:test"
import { mkdtempSync, rmSync } from "node:fs"
import { tmpdir } from "node:os"
import { join } from "node:path"
import type { query, SDKUserMessage } from "@anthropic-ai/claude-agent-sdk"
import { BunHttpServer } from "@effect/platform-bun"
import { Duration, Effect, Layer } from "effect"
import { Sse } from "effect/encoding"
import { HttpRouter, HttpServer } from "effect/http"
import { HttpApiClient } from "effect/http-api"
import { Api, type AppEvent, type PermissionMode, type StoredEvent } from "@ade/protocol"
import { EventStore } from "../src/EventStore"
import { HttpLive } from "../src/Http"
import { ProjectService } from "../src/ProjectService"
import { ProviderService, ThreadIdleTimeout } from "../src/ProviderService"
import { AcpError } from "../src/providers/AcpClient"
import { AntigravityAdapter } from "../src/providers/AntigravityAdapter"
import { ClaudeAdapter } from "../src/providers/ClaudeAdapter"

interface QuerySpyCall {
  readonly cwd?: string | undefined
  readonly model?: string | undefined
  readonly permissionMode?: string | undefined
  readonly allowDangerouslySkipPermissions?: boolean | undefined
  readonly forwardSubagentText?: boolean | undefined
  readonly sessionId?: string | undefined
  readonly resume?: string | undefined
}

const makeFakeQuery = (hooks?: {
  readonly onCall?: (call: QuerySpyCall) => void
  readonly onInterrupt?: () => void
  readonly onSetPermissionMode?: (mode: PermissionMode) => void
  readonly failOnTurn?: (callIndex: number, turnIndex: number) => Error | undefined
  readonly extraMessages?: (turnIndex: number) => ReadonlyArray<unknown>
}) => {
  let callIndex = 0
  return (({ prompt, options }: any) => {
    const currentCall = ++callIndex
    hooks?.onCall?.({
      cwd: options.cwd,
      model: options.model,
      permissionMode: options.permissionMode,
      allowDangerouslySkipPermissions: options.allowDangerouslySkipPermissions,
      forwardSubagentText: options.forwardSubagentText,
      sessionId: options.sessionId,
      resume: options.resume,
    })
    const gen = (async function*() {
      let first = true
      let turnIndex = 0
      for await (const _msg of prompt as AsyncIterable<SDKUserMessage>) {
        turnIndex++
        if (first) {
          first = false
          yield {
            type: "system",
            subtype: "init",
            model: options.model ?? "fake-model",
            permissionMode: options.permissionMode ?? "default",
            session_id: options.resume ?? options.sessionId,
          }
        }
        const err = hooks?.failOnTurn?.(currentCall, turnIndex)
        if (err) throw err
        if (hooks?.extraMessages) {
          for (const extra of hooks.extraMessages(turnIndex)) {
            yield extra
          }
        }
        for (const text of ["Let me ", "check."]) {
          yield {
            type: "stream_event",
            parent_tool_use_id: null,
            event: { type: "content_block_delta", index: 0, delta: { type: "text_delta", text } },
          }
        }
        yield {
          type: "assistant",
          parent_tool_use_id: null,
          message: { content: [{ type: "text", text: "Let me check." }] },
        }
        yield {
          type: "assistant",
          parent_tool_use_id: null,
          message: { content: [{ type: "tool_use", id: `tu-${turnIndex}`, name: "Bash", input: { command: "ls" } }] },
        }
        const decision = await options.canUseTool("Bash", { command: "ls" }, { signal: new AbortController().signal })
        const allowed = decision.behavior === "allow"
        yield {
          type: "user",
          parent_tool_use_id: null,
          message: {
            role: "user",
            content: [
              {
                type: "tool_result",
                tool_use_id: `tu-${turnIndex}`,
                content: allowed ? "a.txt\nb.txt" : decision.message,
                is_error: !allowed,
              },
            ],
          },
        }
        yield { type: "result", subtype: "success", is_error: false, total_cost_usd: 0.01, duration_ms: 1200 }
      }
    })()
    return Object.assign(gen, {
      interrupt: async () => {
        hooks?.onInterrupt?.()
      },
      setPermissionMode: async (mode: PermissionMode) => {
        hooks?.onSetPermissionMode?.(mode)
      },
      close: () => void gen.return(undefined),
    })
  }) as unknown as typeof query
}

const fakeQuery = makeFakeQuery()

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
      const waitFor = async (pred: (e: AppEvent) => boolean, fromIndex = 0) => {
        for (;;) {
          for (let i = fromIndex; i < events.length; i++) {
            const hit = events[i]
            if (hit && pred(hit.event)) return hit.event
          }
          await new Promise<void>((r) => (wake = r))
        }
      }
      return { events, waitFor, close: () => controller.abort() }
    }),
    (sse) => Effect.sync(sse.close),
  )

const unusedAntigravityLayer = AntigravityAdapter.layerWith(() =>
  Effect.fail(new AcpError({ message: "Antigravity transport not configured in Claude tests" }))
)

const makeTestLive = (queryFn: typeof query, dbPath = ":memory:", idleTimeout?: Duration.Input) =>
  HttpRouter.serve(HttpLive, { disableLogger: true, disableListenLog: true }).pipe(
    Layer.provide(
      Layer.mergeAll(ProviderService.layer, ProjectService.layer).pipe(
        Layer.provide(idleTimeout === undefined ? Layer.empty : Layer.succeed(ThreadIdleTimeout, idleTimeout)),
        Layer.provideMerge(ClaudeAdapter.layerWith(queryFn)),
        Layer.provideMerge(unusedAntigravityLayer),
        Layer.provideMerge(EventStore.layer(dbPath)),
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

  await Effect.runPromise(program.pipe(Effect.scoped, Effect.provide(makeTestLive(fakeQuery))))
})

test("approval deny propagates reason and unknown/resolved approvals return 404", async () => {
  const program = Effect.gen(function*() {
    const client = yield* HttpApiClient.make(Api)
    const base = yield* HttpServer.addressFormattedWith(Effect.succeed)

    const { threadId } = yield* client.startThread({ payload: { provider: "claude", cwd: "/tmp" } })
    const sse = yield* openEvents(`${base}/events?threadId=${threadId}`)

    const missing = yield* Effect.flip(
      client.respondToApproval({
        params: { threadId, requestId: "missing" },
        payload: { decision: "allow" },
      }),
    )
    expect(missing._tag).toBe("ApprovalNotFound")

    yield* client.sendTurn({ params: { threadId }, payload: { text: "run bash" } })
    const approval = yield* Effect.promise(() => sse.waitFor((e) => e._tag === "ApprovalRequested"))
    if (approval._tag !== "ApprovalRequested") throw new Error("unreachable")

    yield* client.respondToApproval({
      params: { threadId, requestId: approval.requestId },
      payload: { decision: "deny", message: "No shell" },
    })
    yield* Effect.promise(() => sse.waitFor((e) => e._tag === "TurnCompleted"))

    const resolved = sse.events.find((s) => s.event._tag === "ApprovalResolved")?.event
    expect(resolved).toEqual({
      _tag: "ApprovalResolved",
      threadId,
      requestId: approval.requestId,
      decision: "deny",
    })

    const toolDone = sse.events.find((s) => s.event._tag === "ToolCompleted")?.event
    expect(toolDone).toEqual({
      _tag: "ToolCompleted",
      threadId,
      turnId: expect.any(String),
      toolUseId: "tu-1",
      isError: true,
      output: "No shell",
    })

    const alreadyResolved = yield* Effect.flip(
      client.respondToApproval({
        params: { threadId, requestId: approval.requestId },
        payload: { decision: "allow" },
      }),
    )
    expect(alreadyResolved._tag).toBe("ApprovalNotFound")
  })

  await Effect.runPromise(program.pipe(Effect.scoped, Effect.provide(makeTestLive(fakeQuery))))
})

test("interrupt denies pending approvals, interrupts query, and permits follow-up turns", async () => {
  let interruptCalls = 0
  const spyQuery = makeFakeQuery({
    onInterrupt: () => {
      interruptCalls++
    },
  })

  const program = Effect.gen(function*() {
    const client = yield* HttpApiClient.make(Api)
    const base = yield* HttpServer.addressFormattedWith(Effect.succeed)

    const { threadId } = yield* client.startThread({ payload: { provider: "claude", cwd: "/tmp" } })
    const sse = yield* openEvents(`${base}/events?threadId=${threadId}`)

    yield* client.sendTurn({ params: { threadId }, payload: { text: "first turn" } })
    yield* Effect.promise(() => sse.waitFor((e) => e._tag === "ApprovalRequested"))

    yield* client.interrupt({ params: { threadId } })
    const interrupted = yield* Effect.promise(() => sse.waitFor((e) => e._tag === "TurnCompleted"))
    expect(interrupted._tag === "TurnCompleted" && interrupted.status).toBe("interrupted")
    expect(interruptCalls).toBe(1)

    const resolved = sse.events.find((s) => s.event._tag === "ApprovalResolved")?.event
    expect(resolved?._tag === "ApprovalResolved" && resolved.decision).toBe("deny")

    const turn2Start = sse.events.length
    yield* client.sendTurn({ params: { threadId }, payload: { text: "second turn" } })
    const approval2 = yield* Effect.promise(() => sse.waitFor((e) => e._tag === "ApprovalRequested", turn2Start))
    if (approval2._tag !== "ApprovalRequested") throw new Error("unreachable")
    yield* client.respondToApproval({
      params: { threadId, requestId: approval2.requestId },
      payload: { decision: "allow" },
    })
    const completed2 = yield* Effect.promise(() => sse.waitFor((e) => e._tag === "TurnCompleted", turn2Start))
    expect(completed2._tag === "TurnCompleted" && completed2.status).toBe("completed")
  })

  await Effect.runPromise(program.pipe(Effect.scoped, Effect.provide(makeTestLive(spyQuery))))
})

test("resumeThread validates errors, starts fresh if uninitialized, and resumes existing session", async () => {
  const calls: Array<QuerySpyCall> = []
  const spyQuery = makeFakeQuery({ onCall: (call) => calls.push(call) })

  const program = Effect.gen(function*() {
    const client = yield* HttpApiClient.make(Api)
    const base = yield* HttpServer.addressFormattedWith(Effect.succeed)

    const notFound = yield* Effect.flip(client.resumeThread({ params: { threadId: "missing" } }))
    expect(notFound._tag).toBe("ThreadNotFound")

    const { threadId } = yield* client.startThread({
      payload: { provider: "claude", cwd: "/tmp/proj", model: "claude-sonnet-4-5" },
    })
    const sse = yield* openEvents(`${base}/events?threadId=${threadId}`)

    const active = yield* Effect.flip(client.resumeThread({ params: { threadId } }))
    expect(active._tag).toBe("ThreadAlreadyActive")

    // Stopped before any turn (no SessionReady yet) -> resume starts with sessionId, not resume
    yield* client.stopThread({ params: { threadId } })
    yield* Effect.promise(() => sse.waitFor((e) => e._tag === "ThreadStopped"))

    const afterUninitStop = sse.events.length
    yield* client.resumeThread({ params: { threadId } })
    yield* Effect.promise(() => sse.waitFor((e) => e._tag === "ThreadResumed", afterUninitStop))
    expect(calls[1]).toEqual({
      cwd: "/tmp/proj",
      model: "claude-sonnet-4-5",
      permissionMode: undefined,
      allowDangerouslySkipPermissions: true,
      forwardSubagentText: true,
      sessionId: threadId,
      resume: undefined,
    })

    // Run turn 1 so SessionReady stores providerSessionId, then stop and resume
    const turn1Start = sse.events.length
    yield* client.sendTurn({ params: { threadId }, payload: { text: "turn 1" } })
    const approval1 = yield* Effect.promise(() => sse.waitFor((e) => e._tag === "ApprovalRequested", turn1Start))
    if (approval1._tag !== "ApprovalRequested") throw new Error("unreachable")
    yield* client.respondToApproval({
      params: { threadId, requestId: approval1.requestId },
      payload: { decision: "allow" },
    })
    yield* Effect.promise(() => sse.waitFor((e) => e._tag === "TurnCompleted", turn1Start))

    const stop2Start = sse.events.length
    yield* client.stopThread({ params: { threadId } })
    yield* Effect.promise(() => sse.waitFor((e) => e._tag === "ThreadStopped", stop2Start))

    const resume2Start = sse.events.length
    yield* client.resumeThread({ params: { threadId } })
    yield* Effect.promise(() => sse.waitFor((e) => e._tag === "ThreadResumed", resume2Start))
    expect(calls[2]).toEqual({
      cwd: "/tmp/proj",
      model: "claude-sonnet-4-5",
      permissionMode: "default",
      allowDangerouslySkipPermissions: true,
      forwardSubagentText: true,
      sessionId: undefined,
      resume: threadId,
    })

    const turn2Start = sse.events.length
    yield* client.sendTurn({ params: { threadId }, payload: { text: "turn 2" } })
    const approval2 = yield* Effect.promise(() => sse.waitFor((e) => e._tag === "ApprovalRequested", turn2Start))
    if (approval2._tag !== "ApprovalRequested") throw new Error("unreachable")
    yield* client.respondToApproval({
      params: { threadId, requestId: approval2.requestId },
      payload: { decision: "allow" },
    })
    const completed2 = yield* Effect.promise(() => sse.waitFor((e) => e._tag === "TurnCompleted", turn2Start))
    expect(completed2._tag === "TurnCompleted" && completed2.status).toBe("completed")
  })

  await Effect.runPromise(program.pipe(Effect.scoped, Effect.provide(makeTestLive(spyQuery))))
})

test("crash recovery closes stale threads on startup and allows resuming from SQLite", async () => {
  const dir = mkdtempSync(join(tmpdir(), "ade-server-test-"))
  const dbPath = join(dir, "state.sqlite")
  const crashedThreadId = "crashed-thread-1"
  const calls: Array<QuerySpyCall> = []
  const spyQuery = makeFakeQuery({ onCall: (call) => calls.push(call) })

  try {
    // Phase 1: write an incomplete mid-turn log directly to SQLite (simulating SIGKILL)
    await Effect.gen(function*() {
      const store = yield* EventStore
      yield* store.append({
        _tag: "ThreadStarted",
        threadId: crashedThreadId,
        provider: "claude",
        cwd: "/tmp/recover",
        model: "claude-opus-4-5",
      })
      yield* store.append({
        _tag: "SessionReady",
        threadId: crashedThreadId,
        model: "claude-opus-4-5",
        providerSessionId: "ps-crash",
      })
      yield* store.append({
        _tag: "TurnStarted",
        threadId: crashedThreadId,
        turnId: "turn-crash",
        text: "halfway",
      })
      yield* store.append({
        _tag: "ApprovalRequested",
        threadId: crashedThreadId,
        requestId: "req-crash",
        toolName: "Bash",
        input: { command: "ls" },
      })
    }).pipe(Effect.scoped, Effect.provide(EventStore.layer(dbPath)), Effect.runPromise)

    // Phase 2: boot server against the same SQLite file and verify recovery + resume
    await Effect.gen(function*() {
      const client = yield* HttpApiClient.make(Api)
      const base = yield* HttpServer.addressFormattedWith(Effect.succeed)
      const sse = yield* openEvents(`${base}/events?threadId=${crashedThreadId}`)

      const stopped = yield* Effect.promise(() => sse.waitFor((e) => e._tag === "ThreadStopped"))
      expect(stopped._tag).toBe("ThreadStopped")

      const recoveredTurn = sse.events.find((s) => s.event._tag === "TurnCompleted")?.event
      expect(recoveredTurn).toEqual({
        _tag: "TurnCompleted",
        threadId: crashedThreadId,
        turnId: "turn-crash",
        status: "interrupted",
        error: "Server restarted",
      })

      const resumeStart = sse.events.length
      yield* client.resumeThread({ params: { threadId: crashedThreadId } })
      yield* Effect.promise(() => sse.waitFor((e) => e._tag === "ThreadResumed", resumeStart))
      expect(calls[0]).toEqual({
        cwd: "/tmp/recover",
        model: "claude-opus-4-5",
        permissionMode: undefined,
        allowDangerouslySkipPermissions: true,
        forwardSubagentText: true,
        sessionId: undefined,
        resume: "ps-crash",
      })

      const turnStart = sse.events.length
      yield* client.sendTurn({ params: { threadId: crashedThreadId }, payload: { text: "after restart" } })
      const approval = yield* Effect.promise(() => sse.waitFor((e) => e._tag === "ApprovalRequested", turnStart))
      if (approval._tag !== "ApprovalRequested") throw new Error("unreachable")
      yield* client.respondToApproval({
        params: { threadId: crashedThreadId, requestId: approval.requestId },
        payload: { decision: "allow" },
      })
      const done = yield* Effect.promise(() => sse.waitFor((e) => e._tag === "TurnCompleted", turnStart))
      expect(done._tag === "TurnCompleted" && done.status).toBe("completed")
    }).pipe(Effect.scoped, Effect.provide(makeTestLive(spyQuery, dbPath)), Effect.runPromise)
  } finally {
    rmSync(dir, { recursive: true, force: true })
  }
})

test("unexpected SDK stream failure stops the thread cleanly and the next turn resumes it", async () => {
  const spyQuery = makeFakeQuery({
    failOnTurn: (callIndex) => (callIndex === 1 ? new Error("boom") : undefined),
  })

  const program = Effect.gen(function*() {
    const client = yield* HttpApiClient.make(Api)
    const base = yield* HttpServer.addressFormattedWith(Effect.succeed)

    const { threadId } = yield* client.startThread({ payload: { provider: "claude", cwd: "/tmp" } })
    const sse = yield* openEvents(`${base}/events?threadId=${threadId}`)

    yield* client.sendTurn({ params: { threadId }, payload: { text: "crash please" } })
    yield* Effect.promise(() => sse.waitFor((e) => e._tag === "ThreadStopped"))

    const postCrashTags = sse.events.map((s) => s.event._tag)
    expect(postCrashTags).toEqual([
      "ThreadStarted",
      "TurnStarted",
      "SessionReady",
      "ProviderError",
      "TurnCompleted",
      "ThreadStopped",
    ])
    const turnErr = sse.events.find((s) => s.event._tag === "TurnCompleted")?.event
    expect(turnErr?._tag === "TurnCompleted" && turnErr.status).toBe("error")

    // Sending to the crashed thread resumes a fresh SDK session first, then runs the turn
    const resumeStart = sse.events.length
    yield* client.sendTurn({ params: { threadId }, payload: { text: "try again" } })
    yield* Effect.promise(() => sse.waitFor((e) => e._tag === "TurnStarted", resumeStart))
    expect(sse.events.slice(resumeStart, resumeStart + 2).map((s) => s.event._tag)).toEqual([
      "ThreadResumed",
      "TurnStarted",
    ])

    const approval = yield* Effect.promise(() => sse.waitFor((e) => e._tag === "ApprovalRequested", resumeStart))
    if (approval._tag !== "ApprovalRequested") throw new Error("unreachable")
    yield* client.respondToApproval({
      params: { threadId, requestId: approval.requestId },
      payload: { decision: "allow" },
    })
    const completed = yield* Effect.promise(() => sse.waitFor((e) => e._tag === "TurnCompleted", resumeStart))
    expect(completed._tag === "TurnCompleted" && completed.status).toBe("completed")
  })

  await Effect.runPromise(program.pipe(Effect.scoped, Effect.provide(makeTestLive(spyQuery))))
})

test("an idle thread stops after ThreadIdleTimeout, never mid-turn, and the next turn resumes it", async () => {
  const calls: Array<QuerySpyCall> = []
  const spyQuery = makeFakeQuery({ onCall: (call) => calls.push(call) })

  const program = Effect.gen(function*() {
    const client = yield* HttpApiClient.make(Api)
    const base = yield* HttpServer.addressFormattedWith(Effect.succeed)

    const { threadId } = yield* client.startThread({
      payload: { provider: "claude", cwd: "/tmp/idle", initialMessage: "turn 1" },
    })
    const sse = yield* openEvents(`${base}/events?threadId=${threadId}`)

    // A turn waiting on an approval outlives the timeout without being stopped.
    const approval1 = yield* Effect.promise(() => sse.waitFor((e) => e._tag === "ApprovalRequested"))
    if (approval1._tag !== "ApprovalRequested") throw new Error("unreachable")
    yield* Effect.sleep("600 millis")
    expect(sse.events.some((s) => s.event._tag === "ThreadStopped")).toBe(false)
    yield* client.respondToApproval({
      params: { threadId, requestId: approval1.requestId },
      payload: { decision: "allow" },
    })
    yield* Effect.promise(() => sse.waitFor((e) => e._tag === "TurnCompleted"))

    // Once the turn is over, the idle timer stops the session.
    const stopped = sse.events.length
    yield* Effect.promise(() => sse.waitFor((e) => e._tag === "ThreadStopped", stopped))

    // A stopped thread still takes a permission mode (applied on resume) and ignores interrupts.
    yield* client.setPermissionMode({ params: { threadId }, payload: { permissionMode: "acceptEdits" } })
    yield* Effect.promise(() => sse.waitFor((e) => e._tag === "PermissionModeChanged", stopped))
    yield* client.interrupt({ params: { threadId } })
    expect(calls).toHaveLength(1)

    const resumeStart = sse.events.length
    yield* client.sendTurn({ params: { threadId }, payload: { text: "turn 2" } })
    yield* Effect.promise(() => sse.waitFor((e) => e._tag === "TurnStarted", resumeStart))
    expect(sse.events.slice(resumeStart, resumeStart + 2).map((s) => s.event._tag)).toEqual([
      "ThreadResumed",
      "TurnStarted",
    ])
    expect(calls[1]).toMatchObject({ cwd: "/tmp/idle", permissionMode: "acceptEdits", resume: threadId })

    const approval2 = yield* Effect.promise(() => sse.waitFor((e) => e._tag === "ApprovalRequested", resumeStart))
    if (approval2._tag !== "ApprovalRequested") throw new Error("unreachable")
    yield* client.respondToApproval({
      params: { threadId, requestId: approval2.requestId },
      payload: { decision: "allow" },
    })
    const completed = yield* Effect.promise(() => sse.waitFor((e) => e._tag === "TurnCompleted", resumeStart))
    expect(completed._tag === "TurnCompleted" && completed.status).toBe("completed")

    const missing = yield* Effect.flip(client.sendTurn({ params: { threadId: "missing" }, payload: { text: "hi" } }))
    expect(missing._tag).toBe("ThreadNotFound")
  })

  await Effect.runPromise(program.pipe(Effect.scoped, Effect.provide(makeTestLive(spyQuery, ":memory:", "300 millis"))))
})

test("permissionMode can be set at start, updated mid-session, and preserved across resume", async () => {
  const calls: Array<QuerySpyCall> = []
  const modeUpdates: Array<PermissionMode> = []
  const spyQuery = makeFakeQuery({
    onCall: (call) => calls.push(call),
    onSetPermissionMode: (mode) => modeUpdates.push(mode),
  })

  const program = Effect.gen(function*() {
    const client = yield* HttpApiClient.make(Api)
    const base = yield* HttpServer.addressFormattedWith(Effect.succeed)

    const { threadId } = yield* client.startThread({
      payload: { provider: "claude", cwd: "/tmp/perm", permissionMode: "auto" },
    })
    const sse = yield* openEvents(`${base}/events?threadId=${threadId}`)

    expect(calls[0]?.permissionMode).toBe("auto")
    expect(calls[0]?.allowDangerouslySkipPermissions).toBe(true)

    yield* client.setPermissionMode({
      params: { threadId },
      payload: { permissionMode: "bypassPermissions" },
    })
    const changed = yield* Effect.promise(() => sse.waitFor((e) => e._tag === "PermissionModeChanged"))
    expect(changed).toEqual({
      _tag: "PermissionModeChanged",
      threadId,
      permissionMode: "bypassPermissions",
    })
    expect(modeUpdates).toEqual(["bypassPermissions"])

    const stopStart = sse.events.length
    yield* client.stopThread({ params: { threadId } })
    yield* Effect.promise(() => sse.waitFor((e) => e._tag === "ThreadStopped", stopStart))

    const resumeStart = sse.events.length
    yield* client.resumeThread({ params: { threadId } })
    yield* Effect.promise(() => sse.waitFor((e) => e._tag === "ThreadResumed", resumeStart))
    expect(calls[1]?.permissionMode).toBe("bypassPermissions")
  })

  await Effect.runPromise(program.pipe(Effect.scoped, Effect.provide(makeTestLive(spyQuery))))
})

test("forwards thinking deltas/blocks and subagent messages with parentToolUseId", async () => {
  const spyQuery = makeFakeQuery({
    extraMessages: () => [
      {
        type: "stream_event",
        parent_tool_use_id: null,
        event: { type: "content_block_delta", index: 0, delta: { type: "thinking_delta", thinking: "Step 1. " } },
      },
      {
        type: "assistant",
        parent_tool_use_id: null,
        message: { content: [{ type: "thinking", thinking: "Step 1. Done.", signature: "sig" }] },
      },
      {
        type: "stream_event",
        parent_tool_use_id: "tu-agent",
        event: { type: "content_block_delta", index: 0, delta: { type: "text_delta", text: "Sub " } },
      },
      {
        type: "assistant",
        parent_tool_use_id: "tu-agent",
        message: {
          content: [
            { type: "text", text: "Sub reply" },
            { type: "tool_use", id: "tu-sub-1", name: "Read", input: { file_path: "a.ts" } },
          ],
        },
      },
      {
        type: "user",
        parent_tool_use_id: "tu-agent",
        message: {
          role: "user",
          content: [{ type: "tool_result", tool_use_id: "tu-sub-1", content: "const a = 1", is_error: false }],
        },
      },
    ],
  })

  const program = Effect.gen(function*() {
    const client = yield* HttpApiClient.make(Api)
    const base = yield* HttpServer.addressFormattedWith(Effect.succeed)

    const { threadId } = yield* client.startThread({ payload: { provider: "claude", cwd: "/tmp" } })
    const sse = yield* openEvents(`${base}/events?threadId=${threadId}`)

    yield* client.sendTurn({ params: { threadId }, payload: { text: "analyze" } })
    const approval = yield* Effect.promise(() => sse.waitFor((e) => e._tag === "ApprovalRequested"))
    if (approval._tag !== "ApprovalRequested") throw new Error("unreachable")
    yield* client.respondToApproval({ params: { threadId, requestId: approval.requestId }, payload: { decision: "allow" } })
    yield* Effect.promise(() => sse.waitFor((e) => e._tag === "TurnCompleted"))

    const events = sse.events.map((s) => s.event)
    expect(events.find((e) => e._tag === "ThinkingDelta")).toMatchObject({
      _tag: "ThinkingDelta",
      text: "Step 1. ",
    })
    expect(events.find((e) => e._tag === "ThinkingCompleted")).toMatchObject({
      _tag: "ThinkingCompleted",
      text: "Step 1. Done.",
    })
    expect(events.find((e) => e._tag === "MessageDelta" && e.parentToolUseId === "tu-agent")).toMatchObject({
      _tag: "MessageDelta",
      text: "Sub ",
      parentToolUseId: "tu-agent",
    })
    expect(events.find((e) => e._tag === "MessageCompleted" && e.parentToolUseId === "tu-agent")).toMatchObject({
      _tag: "MessageCompleted",
      text: "Sub reply",
      parentToolUseId: "tu-agent",
    })
    expect(events.find((e) => e._tag === "ToolStarted" && e.parentToolUseId === "tu-agent")).toMatchObject({
      _tag: "ToolStarted",
      toolUseId: "tu-sub-1",
      name: "Read",
      parentToolUseId: "tu-agent",
    })
    expect(events.find((e) => e._tag === "ToolCompleted" && e.parentToolUseId === "tu-agent")).toMatchObject({
      _tag: "ToolCompleted",
      toolUseId: "tu-sub-1",
      output: "const a = 1",
      parentToolUseId: "tu-agent",
    })
  })

  await Effect.runPromise(program.pipe(Effect.scoped, Effect.provide(makeTestLive(spyQuery))))
})

test("projects endpoints manage normalized folders, SSE emission, thread-filtered SSE exclusion, and SQLite persistence", async () => {
  const dir = mkdtempSync(join(tmpdir(), "ade-project-test-"))
  const dbPath = join(dir, "state.sqlite")

  try {
    // Phase 1: add, idempotently re-add, validate errors, filter SSE, and remove
    await Effect.gen(function*() {
      const client = yield* HttpApiClient.make(Api)
      const base = yield* HttpServer.addressFormattedWith(Effect.succeed)
      const globalSse = yield* openEvents(`${base}/events`)

      const invalidAdd = yield* Effect.flip(client.addProject({ payload: { cwd: "   " } }))
      expect(invalidAdd._tag).toBe("InvalidProjectPath")

      const added1 = yield* client.addProject({ payload: { cwd: "/tmp/proj-a/" } })
      expect(added1).toEqual({ cwd: "/tmp/proj-a", seq: 1 })
      const addedEv = yield* Effect.promise(() => globalSse.waitFor((e) => e._tag === "ProjectAdded"))
      expect(addedEv).toEqual({ _tag: "ProjectAdded", cwd: "/tmp/proj-a" })

      // Idempotent add returns existing seq and does not append a duplicate event
      const addedDup = yield* client.addProject({ payload: { cwd: "/tmp/proj-a" } })
      expect(addedDup).toEqual({ cwd: "/tmp/proj-a", seq: 1 })

      // Thread-filtered SSE excludes ProjectAdded/ProjectRemoved
      const { threadId } = yield* client.startThread({ payload: { provider: "claude", cwd: "/tmp/proj-b/" } })
      const threadSse = yield* openEvents(`${base}/events?threadId=${threadId}`)
      yield* Effect.promise(() => threadSse.waitFor((e) => e._tag === "ThreadStarted"))

      const projC = yield* client.addProject({ payload: { cwd: "/tmp/proj-c" } })
      expect(projC.cwd).toBe("/tmp/proj-c")
      yield* Effect.promise(() =>
        globalSse.waitFor((e) => e._tag === "ProjectAdded" && e.cwd === "/tmp/proj-c")
      )

      // Legacy/API-created thread cwd (/tmp/proj-b) is also recognized as a project and can be removed
      yield* client.removeProject({ query: { cwd: "/tmp/proj-b" } })
      yield* Effect.promise(() =>
        globalSse.waitFor((e) => e._tag === "ProjectRemoved" && e.cwd === "/tmp/proj-b")
      )

      // Missing / invalid remove errors
      const missingRemove = yield* Effect.flip(client.removeProject({ query: { cwd: "/tmp/proj-b" } }))
      expect(missingRemove._tag).toBe("ProjectNotFound")
      const invalidRemove = yield* Effect.flip(client.removeProject({ query: { cwd: "  " } }))
      expect(invalidRemove._tag).toBe("InvalidProjectPath")

      // Thread-filtered SSE saw only ThreadStarted, never ProjectAdded/ProjectRemoved
      expect(threadSse.events.map((s) => s.event._tag)).toEqual(["ThreadStarted"])
      expect(globalSse.events.filter((s) => s.event._tag === "ProjectAdded")).toHaveLength(2)
    }).pipe(Effect.scoped, Effect.provide(makeTestLive(fakeQuery, dbPath)), Effect.runPromise)

    // Phase 2: restart against same SQLite file and verify persisted projects
    await Effect.gen(function*() {
      const client = yield* HttpApiClient.make(Api)

      // proj-a survived restart with its original seq=1
      const persisted = yield* client.addProject({ payload: { cwd: "/tmp/proj-a" } })
      expect(persisted).toEqual({ cwd: "/tmp/proj-a", seq: 1 })

      // proj-b was removed before restart so removing it again fails with 404
      const removedBeforeRestart = yield* Effect.flip(client.removeProject({ query: { cwd: "/tmp/proj-b" } }))
      expect(removedBeforeRestart._tag).toBe("ProjectNotFound")

      // proj-c survived restart and can now be removed
      yield* client.removeProject({ query: { cwd: "/tmp/proj-c" } })
    }).pipe(Effect.scoped, Effect.provide(makeTestLive(fakeQuery, dbPath)), Effect.runPromise)
  } finally {
    rmSync(dir, { recursive: true, force: true })
  }
})

test("startThread with initialMessage atomically emits ThreadStarted + TurnStarted and runs the first turn", async () => {
  const program = Effect.gen(function*() {
    const client = yield* HttpApiClient.make(Api)
    const base = yield* HttpServer.addressFormattedWith(Effect.succeed)

    const { threadId } = yield* client.startThread({
      payload: {
        provider: "claude",
        cwd: "/tmp/init-msg/",
        initialMessage: "hello first turn",
      },
    })
    const sse = yield* openEvents(`${base}/events?threadId=${threadId}`)

    const approval = yield* Effect.promise(() => sse.waitFor((e) => e._tag === "ApprovalRequested"))
    if (approval._tag !== "ApprovalRequested") throw new Error("unreachable")
    yield* client.respondToApproval({
      params: { threadId, requestId: approval.requestId },
      payload: { decision: "allow" },
    })

    const done = yield* Effect.promise(() => sse.waitFor((e) => e._tag === "TurnCompleted"))
    expect(done._tag === "TurnCompleted" && done.status).toBe("completed")

    const started = sse.events.find((s) => s.event._tag === "ThreadStarted")?.event
    expect(started).toEqual({
      _tag: "ThreadStarted",
      threadId,
      provider: "claude",
      cwd: "/tmp/init-msg",
    })
    const turnStarted = sse.events.find((s) => s.event._tag === "TurnStarted")?.event
    expect(turnStarted).toMatchObject({
      _tag: "TurnStarted",
      threadId,
      text: "hello first turn",
    })
  })

  await Effect.runPromise(program.pipe(Effect.scoped, Effect.provide(makeTestLive(fakeQuery))))
})
