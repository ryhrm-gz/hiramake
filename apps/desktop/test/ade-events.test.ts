import { expect, test } from "bun:test"
import { Effect, Fiber, Layer, Stream } from "effect"
import { HttpClient, HttpClientError, HttpClientResponse } from "effect/http"
import { TestClock } from "effect/testing"
import { Query } from "effect/ui"
import type { StoredEvent } from "@ade/protocol"
import { AdeClient } from "../src/renderer/services/AdeClient"
import { AdeEvents, EventsDisconnected, type EventStreamItem } from "../src/renderer/services/AdeEvents"
import { DesktopBridge } from "../src/renderer/services/DesktopBridge"
import { EventFeed } from "../src/renderer/services/EventFeed"
import { LiveThread } from "../src/renderer/state/LiveThread"
import { LiveWorkspace } from "../src/renderer/state/LiveWorkspace"
import type { TimelineItem } from "../src/renderer/state/Timeline"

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

const BridgeTest = DesktopBridge.layer({ serverUrl: "http://127.0.0.1:4100", defaultCwd: "/tmp", homeDir: null })

const stored3: StoredEvent = {
  seq: 3,
  at: "2026-12-13T10:00:03.000Z",
  event: { _tag: "MessageDelta", threadId: "t1", turnId: "turn-1", text: "hi" },
}

const caughtUp = (...missed: ReadonlyArray<StoredEvent>): EventStreamItem => ({ _tag: "CaughtUp", missed })
const live = (stored: StoredEvent): EventStreamItem => ({ _tag: "Event", stored })

test("AdeEvents gives what was missed at once, then each event, and fails with EventsDisconnected on EOF", async () => {
  const seenRequests: Array<{ url: string; accept: string | undefined }> = []
  const mockHttp = Layer.succeed(
    HttpClient.HttpClient,
    HttpClient.make((req, url) => {
      seenRequests.push({ url: url.toString(), accept: req.headers["accept"] })
      const payload = [
        ": ping\n\n",
        `id: 1\nevent: message\ndata: ${JSON.stringify(stored1)}\n\n`,
        `id: 2\nevent: message\ndata: ${JSON.stringify(stored2)}\n\n`,
        `event: message\ndata: ${JSON.stringify({ _tag: "CaughtUp" })}\n\n`,
        `id: 3\nevent: message\ndata: ${JSON.stringify(stored3)}\n\n`,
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
  expect(emitted).toEqual([caughtUp(stored1, stored2), live(stored3)])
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

/** Stands in for the SSE connection: each connection gives its `items`, then drops, the last one excepted. */
const connections = (...connections: ReadonlyArray<ReadonlyArray<EventStreamItem>>) => {
  const seenAfter: Array<number> = []
  const layer = Layer.succeed(
    AdeEvents,
    AdeEvents.of({
      stream: (afterSeq) => {
        const items = connections[seenAfter.push(afterSeq) - 1] ?? []
        return Stream.concat(
          Stream.fromIterable(items),
          seenAfter.length < connections.length
            ? Stream.fail(new EventsDisconnected({ message: "dropped" }))
            : Stream.never,
        )
      },
    }),
  )
  return { seenAfter, layer }
}

const workspaceLayer = (events: Layer.Layer<AdeEvents>) =>
  LiveWorkspace.layer.pipe(
    Layer.provide([events, EventFeed.layer]),
    Layer.merge(Query.layer()),
    Layer.merge(TestClock.layer()),
  )

const takeStates = (count: number) =>
  Effect.gen(function*() {
    const workspace = yield* LiveWorkspace
    const fiber = yield* workspace({}).pipe(Stream.take(count), Stream.runCollect, Effect.forkChild)
    yield* TestClock.adjust("1 second")
    return yield* Fiber.join(fiber)
  })

test("LiveWorkspace reconnects from lastSeq and accumulates state across disconnects", async () => {
  const { layer, seenAfter } = connections([caughtUp(), live(stored1)], [caughtUp(stored2)])
  const states = await takeStates(3).pipe(Effect.provide(workspaceLayer(layer)), Effect.runPromise)

  expect(seenAfter).toEqual([0, 1])
  expect(states.map(({ lastSeq }) => lastSeq)).toEqual([0, 1, 2])
  expect(states[2]?.threads.get("t1")?.status).toBe("running")
})

test("LiveWorkspace applies everything missed in one step", async () => {
  const states = await takeStates(1).pipe(
    Effect.provide(workspaceLayer(connections([caughtUp(stored1, stored2)]).layer)),
    Effect.runPromise,
  )
  expect(states[0]?.threads.get("t1")).toMatchObject({ status: "running", title: "hello" })
})

test("LiveWorkspace projects ProjectAdded and ProjectRemoved events from AdeEvents stream", async () => {
  const at = "2026-12-13T10:00:01.000Z"
  const { layer } = connections([
    caughtUp(),
    live({ seq: 1, at, event: { _tag: "ProjectAdded", cwd: "/tmp/proj-one" } }),
    live({ seq: 2, at, event: { _tag: "ProjectRemoved", cwd: "/tmp/proj-one" } }),
  ])
  const states = await takeStates(3).pipe(Effect.provide(workspaceLayer(layer)), Effect.runPromise)
  expect(states.map(({ projects }) => projects.has("/tmp/proj-one"))).toEqual([false, true, false])
})

test("LiveWorkspace projects a worktree's renamed branch", async () => {
  const at = "2026-12-13T10:00:01.000Z"
  const path = "/wt/ade/brave-otter-x3k9q2"
  const { layer } = connections([
    caughtUp(),
    live({ seq: 1, at, event: { _tag: "WorktreeCreated", projectCwd: "/ade", path, branch: "brave-otter-x3k9q2" } }),
    live({ seq: 2, at, event: { _tag: "WorktreeBranchRenamed", projectCwd: "/ade", path, branch: "feat/export-csv" } }),
  ])
  const states = await takeStates(3).pipe(Effect.provide(workspaceLayer(layer)), Effect.runPromise)
  expect(states.map(({ worktrees }) => worktrees.get(path)?.branch)).toEqual([
    undefined,
    "brave-otter-x3k9q2",
    "feat/export-csv",
  ])
})

// --- LiveThread ------------------------------------------------------------

/** A server whose log is `log`, which grows as a test pushes to it; `failures` requests fail first. */
const threadServer = (log: ReadonlyArray<StoredEvent>, failures = 0) => {
  const requests: Array<string> = []
  const layer = AdeClient.layer.pipe(
    Layer.provide([
      BridgeTest,
      Layer.succeed(
        HttpClient.HttpClient,
        HttpClient.make((req, url) => {
          requests.push(`${url.pathname}${url.search}`)
          const after = Number(url.searchParams.get("after"))
          return Effect.succeed(HttpClientResponse.fromWeb(
            req,
            requests.length <= failures
              ? new Response("unavailable", { status: 503 })
              : Response.json({ events: log.filter(({ seq }) => seq > after) }),
          ))
        }),
      ),
    ]),
  )
  return { requests, layer }
}

const followThread = (client: Layer.Layer<AdeClient>, during: (feed: EventFeed["Service"]) => Effect.Effect<void>) =>
  Effect.gen(function*() {
    const thread = yield* LiveThread
    const seen: Array<ReadonlyArray<TimelineItem>> = []
    yield* thread({ threadId: "t1" }).pipe(
      Stream.runForEach((items) => Effect.sync(() => seen.push(items))),
      Effect.forkChild,
    )
    yield* Effect.sleep("20 millis")
    yield* during(yield* EventFeed)
    yield* Effect.sleep("20 millis")
    return seen.map((items) => items.map((item) => "text" in item ? item.text : item._tag))
  }).pipe(
    Effect.provide(LiveThread.layer.pipe(
      Layer.provide(client),
      Layer.provideMerge(EventFeed.layer),
      Layer.merge(Query.layer()),
    )),
    Effect.runPromise,
  )

const delta = (seq: number, text: string, threadId = "t1"): StoredEvent => ({
  seq,
  at: "2026-12-13T10:00:03.000Z",
  event: { _tag: "MessageDelta", threadId, turnId: "turn-1", text },
})

test("LiveThread loads the thread, then follows its own events and none it already has", async () => {
  const { layer, requests } = threadServer([stored1, stored2, stored3])
  const seen = await followThread(layer, (feed) =>
    Effect.forEach([stored3, delta(4, "elsewhere", "t2"), delta(5, " there")], (stored) => feed.publish(live(stored)), {
      discard: true,
    }))
  expect(requests).toEqual(["/threads/t1/events?after=0"])
  expect(seen[0]).toEqual(["hello", "hi"])
  expect(seen.at(-1)).toEqual(["hello", "hi there"])
})

test("LiveThread loads what happened while there was no connection", async () => {
  const log = [stored1, stored2, stored3]
  const { layer, requests } = threadServer(log)
  const seen = await followThread(layer, (feed) =>
    Effect.suspend(() => {
      log.push(delta(4, " there"))
      return feed.publish(caughtUp())
    }).pipe(Effect.andThen(feed.publish(live(delta(5, "!"))))))
  expect(requests).toEqual(["/threads/t1/events?after=0", "/threads/t1/events?after=3"])
  expect(seen.at(-1)).toEqual(["hello", "hi there!"])
})

test("LiveThread keeps trying until the server answers", async () => {
  const { layer, requests } = threadServer([stored1, stored2], 1)
  const seen = await followThread(layer, () => Effect.sleep("700 millis"))
  expect(requests).toHaveLength(2)
  expect(seen).toEqual([["hello"]])
})
