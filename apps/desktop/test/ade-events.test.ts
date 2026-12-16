import { expect, test } from "bun:test"
import { Effect, Fiber, Layer, Schema, Stream } from "effect"
import { HttpClient, HttpClientError, HttpClientResponse } from "effect/http"
import { TestClock } from "effect/testing"
import { Query } from "effect/ui"
import type { StoredEvent } from "@ade/protocol"
import { AdeEvents, EventsDisconnected, type EventStreamItem } from "../src/renderer/services/AdeEvents"
import { DesktopBridge } from "../src/renderer/services/DesktopBridge"
import { LiveWorkspace } from "../src/renderer/state/LiveWorkspace"

const stored1: StoredEvent = {
  seq: 1,
  at: "2026-12-13T10:00:01.000Z",
  event: { _tag: "ThreadStarted", threadId: "t1", provider: "claude", cwd: "/tmp/repo" },
}

const stored2: StoredEvent = {
  seq: 2,
  at: "2026-12-13T10:00:02.000Z",
  event: { _tag: "TurnStarted", threadId: "t1", turnId: "turn-1", text: "hello" },
}

const sseBody = (chunks: ReadonlyArray<string>): ReadableStream<Uint8Array> => {
  const encoder = new TextEncoder()
  return new ReadableStream({
    start(controller) {
      for (const chunk of chunks) {
        controller.enqueue(encoder.encode(chunk))
      }
      controller.close()
    },
  })
}

const BridgeTest = DesktopBridge.layer({ serverUrl: "http://127.0.0.1:4100", defaultCwd: "/tmp" })

test("AdeEvents emits Connected, parses StoredEvent frames, and fails with EventsDisconnected on EOF", async () => {
  const seenRequests: Array<{ url: string; accept: string | undefined }> = []
  const mockHttp = Layer.succeed(
    HttpClient.HttpClient,
    HttpClient.make((req, url) => {
      seenRequests.push({ url: url.toString(), accept: req.headers["accept"] })
      const payload = [
        ": ping\n\n",
        `id: 1\nevent: message\ndata: ${JSON.stringify(stored1)}\n\n`,
        `id: 2\nevent: message\ndata: ${JSON.stringify(stored2)}\n\n`,
      ]
      return Effect.succeed(
        HttpClientResponse.fromWeb(
          req,
          new Response(sseBody(payload), {
            status: 200,
            headers: { "content-type": "text/event-stream" },
          }),
        ),
      )
    }),
  )

  const emitted: Array<EventStreamItem> = []
  const err = await Effect.gen(function*() {
    const events = yield* AdeEvents
    return yield* events.stream(0).pipe(
      Stream.tap((item) => Effect.sync(() => emitted.push(item))),
      Stream.runDrain,
      Effect.flip,
    )
  }).pipe(
    Effect.provide(AdeEvents.layer.pipe(Layer.provide(Layer.mergeAll(BridgeTest, mockHttp)))),
    Effect.runPromise,
  )

  expect(seenRequests).toEqual([
    { url: "http://127.0.0.1:4100/events?after=0", accept: "text/event-stream" },
  ])
  expect(emitted).toEqual([
    { _tag: "Connected" },
    { _tag: "Event", stored: stored1 },
    { _tag: "Event", stored: stored2 },
  ])
  expect(err).toBeInstanceOf(EventsDisconnected)
})

test("AdeEvents normalizes non-2xx HTTP responses to EventsDisconnected", async () => {
  const mockHttp = Layer.succeed(
    HttpClient.HttpClient,
    HttpClient.make((req) =>
      Effect.succeed(HttpClientResponse.fromWeb(req, new Response("unavailable", { status: 503 })))
    ),
  )

  const err = await Effect.gen(function*() {
    const events = yield* AdeEvents
    return yield* events.stream(0).pipe(Stream.runDrain, Effect.flip)
  }).pipe(
    Effect.provide(AdeEvents.layer.pipe(Layer.provide(Layer.mergeAll(BridgeTest, mockHttp)))),
    Effect.runPromise,
  )

  expect(err).toBeInstanceOf(EventsDisconnected)
})

test("AdeEvents normalizes transport failures to EventsDisconnected", async () => {
  const mockHttp = Layer.succeed(
    HttpClient.HttpClient,
    HttpClient.make((req) =>
      Effect.fail(
        new HttpClientError.HttpClientError({
          reason: new HttpClientError.TransportError({ request: req, cause: new Error("ECONNREFUSED") }),
        }),
      )
    ),
  )

  const err = await Effect.gen(function*() {
    const events = yield* AdeEvents
    return yield* events.stream(5).pipe(Stream.runDrain, Effect.flip)
  }).pipe(
    Effect.provide(AdeEvents.layer.pipe(Layer.provide(Layer.mergeAll(BridgeTest, mockHttp)))),
    Effect.runPromise,
  )

  expect(err).toBeInstanceOf(EventsDisconnected)
})

test("LiveWorkspace reconnects from lastSeq and accumulates state across disconnects", async () => {
  const seenAfter: Array<number> = []
  const fakeEvents = Layer.succeed(
    AdeEvents,
    AdeEvents.of({
      stream: (afterSeq) => {
        seenAfter.push(afterSeq)
        if (afterSeq === 0) {
          return Stream.concat(
            Stream.fromArray<EventStreamItem>([
              { _tag: "Connected" },
              { _tag: "Event", stored: stored1 },
            ]),
            Stream.fail(new EventsDisconnected({ message: "dropped" })),
          )
        }
        return Stream.concat(
          Stream.fromArray<EventStreamItem>([
            { _tag: "Connected" },
            { _tag: "Event", stored: stored2 },
          ]),
          Stream.never,
        )
      },
    }),
  )

  const TestLayer = LiveWorkspace.layer.pipe(
    Layer.provide(fakeEvents),
    Layer.merge(Query.layer()),
    Layer.merge(TestClock.layer()),
  )

  const states = await Effect.gen(function*() {
    const live = yield* LiveWorkspace
    const fiber = yield* live({}).pipe(
      Stream.take(4),
      Stream.runCollect,
      Effect.forkChild,
    )
    yield* TestClock.adjust("1 second")
    return yield* Fiber.join(fiber)
  }).pipe(Effect.provide(TestLayer), Effect.runPromise)

  expect(seenAfter).toEqual([0, 1])
  expect(states).toHaveLength(4)
  expect(states[0]?.lastSeq).toBe(0)
  expect(states[1]?.lastSeq).toBe(1)
  expect(states[2]?.lastSeq).toBe(1)
  expect(states[3]?.lastSeq).toBe(2)
  expect(states[3]?.threads.get("t1")?.status).toBe("running")
  expect(Schema.is(Schema.Int)(states[3]?.lastSeq)).toBe(true)
})

test("LiveWorkspace projects ProjectAdded and ProjectRemoved events from AdeEvents stream", async () => {
  const projectAdded: StoredEvent = {
    seq: 1,
    at: "2026-12-13T10:00:01.000Z",
    event: { _tag: "ProjectAdded", cwd: "/tmp/proj-one" },
  }
  const projectRemoved: StoredEvent = {
    seq: 2,
    at: "2026-12-13T10:00:02.000Z",
    event: { _tag: "ProjectRemoved", cwd: "/tmp/proj-one" },
  }

  const fakeEvents = Layer.succeed(
    AdeEvents,
    AdeEvents.of({
      stream: () =>
        Stream.concat(
          Stream.fromArray<EventStreamItem>([
            { _tag: "Connected" },
            { _tag: "Event", stored: projectAdded },
            { _tag: "Event", stored: projectRemoved },
          ]),
          Stream.never,
        ),
    }),
  )

  const TestLayer = LiveWorkspace.layer.pipe(
    Layer.provide(fakeEvents),
    Layer.merge(Query.layer()),
  )

  const states = await Effect.gen(function*() {
    const live = yield* LiveWorkspace
    return yield* live({}).pipe(Stream.take(3), Stream.runCollect)
  }).pipe(Effect.provide(TestLayer), Effect.runPromise)

  expect(states[1]?.projects.has("/tmp/proj-one")).toBe(true)
  expect(states[2]?.projects.has("/tmp/proj-one")).toBe(false)
})

test("LiveWorkspace projects a worktree's renamed branch", async () => {
  const path = "/wt/ade/brave-otter-x3k9q2"
  const stored = (seq: number, event: StoredEvent["event"]): EventStreamItem => ({
    _tag: "Event",
    stored: { seq, at: "2026-12-13T10:00:01.000Z", event },
  })
  const fakeEvents = Layer.succeed(
    AdeEvents,
    AdeEvents.of({
      stream: () =>
        Stream.concat(
          Stream.fromArray<EventStreamItem>([
            { _tag: "Connected" },
            stored(1, { _tag: "WorktreeCreated", projectCwd: "/ade", path, branch: "brave-otter-x3k9q2" }),
            stored(2, { _tag: "WorktreeBranchRenamed", projectCwd: "/ade", path, branch: "feat/export-csv" }),
          ]),
          Stream.never,
        ),
    }),
  )
  const TestLayer = LiveWorkspace.layer.pipe(Layer.provide(fakeEvents), Layer.merge(Query.layer()))

  const states = await Effect.gen(function*() {
    const live = yield* LiveWorkspace
    return yield* live({}).pipe(Stream.take(3), Stream.runCollect)
  }).pipe(Effect.provide(TestLayer), Effect.runPromise)
  expect(states.map(({ worktrees }) => worktrees.get(path)?.branch)).toEqual([
    undefined,
    "brave-otter-x3k9q2",
    "feat/export-csv",
  ])
})
