import { expect, test } from "bun:test"
import { Database } from "bun:sqlite"
import { mkdtempSync, rmSync, statSync } from "node:fs"
import { tmpdir } from "node:os"
import { join } from "node:path"
import { Effect, Fiber, Stream } from "effect"
import type { AppEvent, StoredEvent } from "@ade/protocol"
import { EventStore } from "../src/EventStore"
import { sessionHistory } from "../src/providers/sessionHistory"

const run = <A>(body: Effect.Effect<A, never, EventStore>, filename = ":memory:") =>
  body.pipe(Effect.provide(EventStore.layer(filename)), Effect.runPromise)

const turn = { threadId: "t1", turnId: "turn-1" }

test("a completed message or thought replaces its own deltas in the log, and no others", async () => {
  await run(Effect.gen(function*() {
    const store = yield* EventStore
    const events: ReadonlyArray<AppEvent> = [
      { _tag: "MessageDelta", ...turn, text: "Hel" },
      { _tag: "MessageDelta", ...turn, text: "lo" },
      { _tag: "ThinkingDelta", ...turn, text: "hm" },
      { _tag: "MessageDelta", ...turn, text: "from a subagent", parentToolUseId: "tool-1" },
      { _tag: "MessageDelta", threadId: "t2", turnId: "turn-1", text: "elsewhere" },
      { _tag: "MessageDelta", threadId: "t1", turnId: "turn-0", text: "cut off" },
      { _tag: "MessageCompleted", ...turn, text: "Hello" },
    ]
    yield* Effect.forEach(events, store.append)
    expect((yield* store.since(0)).map(({ seq }) => seq)).toEqual([3, 4, 5, 6, 7])
    yield* store.append({ _tag: "ThinkingCompleted", ...turn, text: "hmm" })
    yield* store.append({ _tag: "MessageCompleted", ...turn, text: "done", parentToolUseId: "tool-1" })
    expect((yield* store.since(0)).map(({ seq }) => seq)).toEqual([5, 6, 7, 8, 9])
  }))
})

test("a stream sends the outline it missed, the mark that it has caught up, and then every event", async () => {
  await run(Effect.gen(function*() {
    const store = yield* EventStore
    const approval = (requestId: string): AppEvent => ({
      _tag: "ApprovalRequested",
      threadId: "t1",
      requestId,
      toolName: "Bash",
      input: {},
    })
    const events: ReadonlyArray<AppEvent> = [
      { _tag: "ThreadStarted", threadId: "t1", provider: "claude", cwd: "/tmp" },
      { _tag: "TurnStarted", ...turn, text: "hi" },
      { _tag: "MessageCompleted", ...turn, text: "Hello" },
      approval("settled"),
      { _tag: "TurnCompleted", ...turn, status: "completed" },
      { _tag: "TurnStarted", threadId: "t1", turnId: "turn-2", text: "more" },
      approval("waiting"),
      { _tag: "ToolStarted", threadId: "t1", turnId: "turn-2", toolUseId: "tool", name: "Bash", input: {} },
    ]
    yield* Effect.forEach(events, store.append)
    const collect = (take: number, after: number, threadId?: string) =>
      store.stream(after, threadId).pipe(
        Stream.map((message) => "seq" in message ? message.seq : message._tag),
        Stream.take(take),
        Stream.runCollect,
        Effect.forkChild({ startImmediately: true }),
      )

    const outline = yield* collect(7, 0)
    const thread = yield* collect(6, 5, "t1")
    const upToDate = yield* collect(2, 8)
    yield* Effect.yieldNow
    yield* store.append({ _tag: "MessageDelta", threadId: "t1", turnId: "turn-2", text: "now" })
    yield* store.append({ _tag: "ThreadStopped", threadId: "t1" })

    expect(yield* Fiber.join(outline)).toEqual([1, 2, 5, 6, 7, "CaughtUp", 9])
    expect(yield* Fiber.join(thread)).toEqual([6, 7, 8, "CaughtUp", 9, 10])
    expect(yield* Fiber.join(upToDate)).toEqual(["CaughtUp", 9])
  }).pipe(Effect.scoped))
})

const withFile = async (body: (filename: string) => Promise<void>) => {
  const dir = mkdtempSync(join(tmpdir(), "ade-event-store-"))
  try {
    await body(join(dir, "state.sqlite"))
  } finally {
    rmSync(dir, { recursive: true, force: true })
  }
}

test("events of one type are found by an index", () =>
  withFile(async (filename) => {
    await run(Effect.asVoid(EventStore), filename)
    const db = new Database(filename, { readonly: true })
    const plan = db.query("EXPLAIN QUERY PLAN SELECT payload FROM events WHERE type = 'SettingsUpdated' ORDER BY seq").all()
    db.close()
    expect(plan).toMatchObject([{ detail: "SEARCH events USING INDEX events_type (type=?)" }])
  }))

test("of a deleted thread only its ThreadDeleted stays in the log", async () => {
  await run(Effect.gen(function*() {
    const store = yield* EventStore
    yield* Effect.forEach([
      { _tag: "ThreadStarted", threadId: "t1", provider: "claude", cwd: "/tmp" },
      { _tag: "ThreadStarted", threadId: "t2", provider: "claude", cwd: "/tmp" },
      { _tag: "TurnStarted", ...turn, text: "hi" },
      { _tag: "ThreadDeleted", threadId: "t1" },
    ] satisfies ReadonlyArray<AppEvent>, store.append)
    expect((yield* store.since(0)).map(({ seq, event }) => [seq, event._tag])).toEqual([
      [2, "ThreadStarted"],
      [4, "ThreadDeleted"],
    ])
  }))
})

test("rows that can't be read are left out, and the rest of the log is read", () =>
  withFile(async (filename) => {
    await run(
      Effect.flatMap(EventStore, (store) =>
        Effect.forEach([
          { _tag: "ThreadStarted", threadId: "t1", provider: "claude", cwd: "/tmp" },
          { _tag: "SettingsUpdated", deleteThreadsWithWorktree: true },
          { _tag: "TurnStarted", ...turn, text: "hi" },
        ] satisfies ReadonlyArray<AppEvent>, store.append, { discard: true })),
      filename,
    )
    const db = new Database(filename)
    const insert = db.query("INSERT INTO events (thread_id, type, at, payload) VALUES (?, ?, '2026-12-17', ?)")
    insert.run("t1", "ModelChanged", '{"_tag":"ModelChanged","threadId":"t1"}')
    insert.run("", "SettingsUpdated", "not json")
    insert.run("", "WorktreeCreated", '{"_tag":"WorktreeCreated"}')
    insert.run("t1", "TurnStarted", '{"_tag":"Gone"}')
    db.close()

    await run(Effect.gen(function*() {
      const store = yield* EventStore
      expect((yield* store.since(0)).map(({ seq }) => seq)).toEqual([1, 2, 3])
      expect((yield* store.threadRecord("t1"))?.activeTurnId).toBe("turn-1")
      expect((yield* store.settings()).deleteThreadsWithWorktree).toBe(true)
      expect(yield* store.worktrees()).toEqual([])
      expect((yield* store.attachmentIds()).size).toBe(0)
      const outline = yield* store.stream(0).pipe(Stream.take(4), Stream.runCollect)
      expect(outline.map((message) => "seq" in message ? message.seq : message._tag)).toEqual([1, 2, 3, "CaughtUp"])
    }), filename)
  }))

test("the space of deleted events goes back to the disk at the next start", () =>
  withFile(async (filename) => {
    const write = (threadId: string, megabytes: number) =>
      Effect.flatMap(EventStore, (store) =>
        Effect.forEach(
          Array.from({ length: megabytes }),
          () => store.append({ _tag: "MessageCompleted", threadId, turnId: "turn-1", text: "x".repeat(1024 * 1024) }),
          { discard: true },
        ))
    await run(write("big", 24).pipe(Effect.andThen(write("kept", 1))), filename)
    await run(
      Effect.flatMap(EventStore, (store) => Effect.asVoid(store.append({ _tag: "ThreadDeleted", threadId: "big" }))),
      filename,
    )
    expect(statSync(filename).size).toBeGreaterThan(24_000_000)
    const { next, kept } = await run(
      Effect.gen(function*() {
        const store = yield* EventStore
        const kept = (yield* store.since(0)).map(({ seq }) => seq)
        const next = yield* store.append({ _tag: "ThreadStopped", threadId: "kept" })
        return { next, kept }
      }),
      filename,
    )
    expect(statSync(filename).size).toBeLessThan(3_000_000)
    expect(kept).toEqual([25, 26])
    expect(next.seq).toBe(27)
  }))

const stored = (events: ReadonlyArray<AppEvent>): ReadonlyArray<StoredEvent> =>
  events.map((event, i) => ({ seq: i + 1, at: "2026-12-17T00:00:00.000Z", event }))

test("sessionHistory has nothing to tell of a thread where nothing was said", () => {
  expect(sessionHistory(stored([{ _tag: "ThreadStarted", threadId: "t1", provider: "claude", cwd: "/tmp" }]))).toBeNull()
})

test("sessionHistory keeps the newest messages of a long conversation, without what subagents said", () => {
  const history = sessionHistory(stored([
    { _tag: "TurnStarted", ...turn, text: "oldest" },
    { _tag: "MessageCompleted", ...turn, text: "x".repeat(59_000) },
    { _tag: "MessageCompleted", ...turn, text: "inner", parentToolUseId: "tool-1" },
    {
      _tag: "TurnStarted",
      ...turn,
      text: "y".repeat(2000),
      attachments: [{ id: "a", name: "log.txt", mimeType: "text/plain", size: 1 }],
    },
  ]))!
  expect(history).toContain("(earlier messages left out)")
  expect(history).toContain("(attached: log.txt)")
  expect(history).not.toContain("oldest")
  expect(history).not.toContain("inner")
  expect(history.length).toBeLessThan(61_000)
})
