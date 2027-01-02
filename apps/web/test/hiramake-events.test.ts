import { expect, test } from "bun:test";
import { Effect, Fiber, Layer, Queue, Stream } from "effect";
import { FetchHttpClient, HttpClient, HttpClientResponse } from "effect/http";
import { TestClock } from "effect/testing";
import { Query } from "effect/ui";
import {
  applyStoredEvent,
  emptyWorkspace,
  type StoredEvent,
  toSnapshot,
  type WorkspaceState,
} from "@hiramake/protocol";
import { HiramakeClient } from "../src/services/HiramakeClient";
import {
  EventsDisconnected,
  type EventsItem,
  type EventStreamItem,
  HiramakeEvents,
} from "../src/services/HiramakeEvents";
import { ServerConnection } from "../src/services/ServerConnection";
import { ClientId } from "../src/services/ShownWorktree";
import { EventFeed } from "../src/services/EventFeed";
import { LiveThread } from "../src/state/LiveThread";
import { gitChangeOf, LiveWorkspace, type RunningTools } from "../src/state/LiveWorkspace";
import { WorktreeFileContent, WorktreeFileList, WorktreeFolder } from "../src/services/FileQueries";
import { WorktreeGitStatus } from "../src/services/GitQueries";
import { LivePullRequest } from "../src/services/PullRequestQueries";
import { WorktreeTerminals } from "../src/services/TerminalQueries";
import { makeGitStatus } from "../src/fixtures/git";
import type { TimelineItem } from "../src/state/Timeline";
import { workbenchConnection } from "../src/fixtures/connection";

const pulled = { _tag: "GitRefsUpdated" } as const;
const pullRequestUpdated = { _tag: "PullRequestUpdated", path: "/tmp/repo" } as const;
const namingUpdated = { _tag: "NamingUpdated", threadIds: ["t1"], worktreeIds: ["w1"] } as const;
const terminalsUpdated = { _tag: "TerminalsUpdated", cwd: "/tmp/repo" } as const;

const stored1: StoredEvent = {
  seq: 1,
  at: "2026-12-13T10:00:01.000Z",
  event: { _tag: "ThreadStarted", threadId: "t1", repositoryId: "p1", provider: "claude", cwd: "/tmp/repo" },
};

const stored2: StoredEvent = {
  seq: 2,
  at: "2026-12-13T10:00:02.000Z",
  event: { _tag: "TurnStarted", threadId: "t1", turnId: "turn-1", text: "hello" },
};

const stored3: StoredEvent = {
  seq: 3,
  at: "2026-12-13T10:00:03.000Z",
  event: { _tag: "MessageDelta", threadId: "t1", turnId: "turn-1", text: "hi" },
};

const workspaceAfter = (...events: ReadonlyArray<StoredEvent>): WorkspaceState =>
  events.reduce(applyStoredEvent, emptyWorkspace);
const snapshot = (...events: ReadonlyArray<StoredEvent>): EventStreamItem => ({
  _tag: "Snapshot",
  workspace: workspaceAfter(...events),
});
const live = (stored: StoredEvent): EventStreamItem => ({ _tag: "Event", stored });

/** A server whose `/events` sends `messages` and ends, or which answers every request with `status`. */
const eventsServer = (messages: ReadonlyArray<unknown>, status = 200) => {
  const requests: Array<{ readonly url: string; readonly accept: string | null; readonly auth: string | null }> = [];
  const server = Bun.serve({
    port: 0,
    hostname: "127.0.0.1",
    fetch: ({ url, headers }) => {
      const { pathname, search } = new URL(url);
      requests.push({
        url: `${pathname}${search}`,
        accept: headers.get("accept"),
        auth: headers.get("authorization"),
      });
      if (status !== 200) return new Response(null, { status });
      const events = messages.map((message) => `event: message\ndata: ${JSON.stringify(message)}\n\n`);
      return new Response(`: ping\n\n${events.join("")}`, { headers: { "content-type": "text/event-stream" } });
    },
  });
  return { requests, url: `http://127.0.0.1:${server.port}`, stop: () => server.stop(true) };
};

/** What `HiramakeEvents` gives from the server at `url` until it fails, why it did, and whether the token was refused. */
const follow = async (url: string) => {
  const items: Array<EventsItem> = [];
  let refused = 0;
  const connection = Layer.succeed(ServerConnection, {
    url,
    token: "token",
    refused: Effect.sync(() => void refused++),
  });
  const error = await HiramakeEvents.use(({ stream }) =>
    stream.pipe(
      Stream.runForEach((item) => Effect.sync(() => items.push(item))),
      Effect.flip,
    ),
  ).pipe(
    Effect.provide(
      HiramakeEvents.layer.pipe(
        Layer.provide([connection, FetchHttpClient.layer, Layer.succeed(ClientId, "test-client")]),
      ),
    ),
    Effect.runPromise,
  );
  return { items, error, refused };
};

test("HiramakeEvents gives the workspace as it is, then each event and pull, and fails when the connection ends", async () => {
  const server = eventsServer([toSnapshot(workspaceAfter(stored1, stored2)), stored3, pulled, pullRequestUpdated]);
  const { items, error, refused } = await follow(server.url);
  await server.stop();
  expect(items).toEqual([snapshot(stored1, stored2), live(stored3), pulled, pullRequestUpdated]);
  expect(error).toBeInstanceOf(EventsDisconnected);
  expect(refused).toBe(0);
  expect(server.requests).toEqual([
    { url: "/events?clientId=test-client", accept: "text/event-stream", auth: "Bearer token" },
  ]);
});

test("HiramakeEvents takes the workspace however large it is", async () => {
  const output = "x".repeat(11 * 1024 * 1024);
  const large = workspaceAfter(
    {
      ...stored1,
      event: { _tag: "WorktreeCreated", worktreeId: "w1", repositoryId: "p1", path: "/wt/a", branch: "a" },
    },
    {
      ...stored2,
      event: { _tag: "WorktreeSetupCompleted", worktreeId: "w1", status: "failed", command: "x", output, error: null },
    },
  );
  const server = eventsServer([toSnapshot(large)]);
  const { items } = await follow(server.url);
  await server.stop();
  expect(items.map(({ _tag }) => _tag)).toEqual(["Snapshot"]);
});

test("HiramakeEvents fails with EventsDisconnected when the server refuses or is gone, and tells of a refused token", async () => {
  const refusing = eventsServer([], 401);
  expect(await follow(refusing.url)).toMatchObject({ items: [], error: { _tag: "EventsDisconnected" }, refused: 1 });
  await refusing.stop();

  const failing = eventsServer([], 503);
  expect(await follow(failing.url)).toMatchObject({ error: { _tag: "EventsDisconnected" }, refused: 0 });
  await failing.stop();
  expect(await follow(failing.url)).toMatchObject({ error: { _tag: "EventsDisconnected" }, refused: 0 });
});

/** Stands in for the connection to the server: each connection gives its `items`, then drops, the last one excepted. */
const connections = (...connections: ReadonlyArray<ReadonlyArray<EventsItem>>) => {
  let connected = 0;
  return Layer.succeed(
    HiramakeEvents,
    HiramakeEvents.of({
      stream: Stream.suspend(() => {
        const items = connections[connected++] ?? [];
        return Stream.concat(
          Stream.fromIterable(items),
          connected < connections.length ? Stream.fail(new EventsDisconnected()) : Stream.never,
        );
      }),
    }),
  );
};

const workspaceLayer = (events: Layer.Layer<HiramakeEvents>) =>
  LiveWorkspace.layer.pipe(
    Layer.provide([events, EventFeed.layer]),
    Layer.merge(Query.layer()),
    Layer.merge(TestClock.layer()),
  );

const takeStates = (count: number) =>
  Effect.gen(function* () {
    const workspace = yield* LiveWorkspace;
    const fiber = yield* workspace({}).pipe(Stream.take(count), Stream.runCollect, Effect.forkChild);
    // In steps, so that the stream has begun to wait before the next connection by the time the clock gets there.
    yield* Effect.repeat(TestClock.adjust("100 millis"), { times: 9 });
    return yield* Fiber.join(fiber);
  });

test("LiveWorkspace takes the workspace as it is when it connects again", async () => {
  const layer = connections([snapshot(), live(stored1)], [snapshot(stored1, stored2)]);
  const states = await takeStates(3).pipe(Effect.provide(workspaceLayer(layer)), Effect.runPromise);

  expect(states.map(({ lastSeq }) => lastSeq)).toEqual([0, 1, 2]);
  expect(states[2]?.threads.get("t1")?.status).toBe("running");
});

test("LiveWorkspace drops what is gone when it connects again", async () => {
  const layer = connections([snapshot(stored1)], [snapshot()]);
  const states = await takeStates(2).pipe(Effect.provide(workspaceLayer(layer)), Effect.runPromise);
  expect(states.map(({ threads }) => threads.size)).toEqual([1, 0]);
});

/** A server whose log is `log`, which grows as a test pushes to it; `failures` requests fail first. */
const threadServer = (log: ReadonlyArray<StoredEvent>, failures = 0) => {
  const requests: Array<string> = [];
  const layer = HiramakeClient.layer.pipe(
    Layer.provide([
      workbenchConnection,
      Layer.succeed(
        HttpClient.HttpClient,
        HttpClient.make((req, url) => {
          requests.push(`${url.pathname}${url.search}`);
          const after = Number(url.searchParams.get("after"));
          return Effect.succeed(
            HttpClientResponse.fromWeb(
              req,
              requests.length <= failures
                ? new Response("unavailable", { status: 503 })
                : Response.json({ events: log.filter(({ seq }) => seq > after) }),
            ),
          );
        }),
      ),
    ]),
  );
  return { requests, layer };
};

const followThread = (
  client: Layer.Layer<HiramakeClient>,
  during: (feed: EventFeed["Service"]) => Effect.Effect<void>,
) =>
  Effect.gen(function* () {
    const thread = yield* LiveThread;
    const seen: Array<ReadonlyArray<TimelineItem>> = [];
    yield* thread({ threadId: "t1" }).pipe(
      Stream.runForEach((items) => Effect.sync(() => seen.push(items))),
      Effect.forkChild({ startImmediately: true }),
    );
    yield* TestClock.adjust("1 millis");
    yield* during(yield* EventFeed);
    yield* TestClock.adjust("1 millis");
    return seen.map((items) => items.map((item) => ("text" in item ? item.text : item._tag)));
  }).pipe(
    Effect.provide(
      LiveThread.layer.pipe(
        Layer.provide(client),
        Layer.provideMerge(EventFeed.layer),
        Layer.merge(Query.layer()),
        Layer.merge(TestClock.layer()),
      ),
    ),
    Effect.runPromise,
  );

const delta = (seq: number, text: string, threadId = "t1"): StoredEvent => ({
  seq,
  at: "2026-12-13T10:00:03.000Z",
  event: { _tag: "MessageDelta", threadId, turnId: "turn-1", text },
});

test("LiveThread loads the thread, then follows its own events and none it already has", async () => {
  const { layer, requests } = threadServer([stored1, stored2, stored3]);
  const seen = await followThread(layer, (feed) =>
    Effect.forEach([stored3, delta(4, "elsewhere", "t2"), delta(5, " there")], (stored) => feed.publish(live(stored)), {
      discard: true,
    }),
  );
  expect(requests).toEqual(["/threads/t1/events?after=0"]);
  expect(seen[0]).toEqual(["hello", "hi"]);
  expect(seen.at(-1)).toEqual(["hello", "hi there"]);
});

test("LiveThread loads what happened while there was no connection", async () => {
  const log = [stored1, stored2, stored3];
  const { layer, requests } = threadServer(log);
  const seen = await followThread(layer, (feed) =>
    Effect.suspend(() => {
      log.push(delta(4, " there"));
      return feed.publish(snapshot());
    }).pipe(Effect.andThen(feed.publish(live(delta(5, "!"))))),
  );
  expect(requests).toEqual(["/threads/t1/events?after=0", "/threads/t1/events?after=3"]);
  expect(seen.at(-1)).toEqual(["hello", "hi there!"]);
});

test("LiveThread keeps trying until the server answers", async () => {
  const { layer, requests } = threadServer([stored1, stored2], 1);
  const seen = await followThread(layer, () => Effect.repeat(TestClock.adjust("100 millis"), { times: 5 }));
  expect(requests).toHaveLength(2);
  expect(seen).toEqual([["hello"]]);
});

const toolStarted = (seq: number, toolUseId: string, name: string, threadId = "t1"): StoredEvent => ({
  seq,
  at: "2026-12-13T10:00:04.000Z",
  event: { _tag: "ToolStarted", threadId, turnId: "turn-1", toolUseId, name, input: {} },
});

const toolCompleted = (seq: number, toolUseId: string, threadId = "t1"): StoredEvent => ({
  seq,
  at: "2026-12-13T10:00:05.000Z",
  event: { _tag: "ToolCompleted", threadId, turnId: "turn-1", toolUseId, isError: false, output: "" },
});

test("gitChangeOf finds git changed by a tool that may write, and not by one that only reads", () => {
  const workspace = workspaceAfter(stored1, stored2);
  const running: RunningTools = new Map();
  const changeOf = (stored: StoredEvent) => gitChangeOf(workspace, stored, running);

  expect(changeOf(toolStarted(3, "tu-read", "Read"))).toBeNull();
  expect(changeOf(toolCompleted(4, "tu-read"))).toBeNull();
  expect(changeOf(toolStarted(5, "tu-bash", "Bash"))).toBeNull();
  expect(changeOf(toolCompleted(6, "tu-bash"))).toEqual({ path: "/tmp/repo" });
  // Started before this connection: what it was is not known.
  expect(changeOf(toolCompleted(7, "tu-earlier"))).toEqual({ path: "/tmp/repo" });
  // The same id in another thread is another call.
  expect(changeOf(toolStarted(8, "tu-1", "Read", "t2"))).toBeNull();
  expect(changeOf(toolCompleted(9, "tu-1"))).toEqual({ path: "/tmp/repo" });
  expect(
    changeOf({
      seq: 10,
      at: "2026-12-13T10:00:06.000Z",
      event: { _tag: "TurnCompleted", threadId: "t1", turnId: "turn-1", status: "completed" },
    }),
  ).toBe("anywhere");
  // A new turn is the thread's last one from now on, which the changes of "this turn" are read by.
  expect(
    changeOf({
      seq: 11,
      at: "2026-12-13T10:00:07.000Z",
      event: { _tag: "TurnStarted", threadId: "t1", turnId: "turn-2", text: "go on" },
    }),
  ).toEqual({ path: "/tmp/repo" });
  // A thread that went back had its folder put back too.
  expect(
    changeOf({
      seq: 12,
      at: "2026-12-13T10:00:08.000Z",
      event: { _tag: "ThreadRewound", threadId: "t1", turnId: "turn-2" },
    }),
  ).toEqual({ path: "/tmp/repo" });
  expect(running.size).toBe(1);
});

test("gitChangeOf finds git changed in the repository's folder when another branch is checked out there", () => {
  const at = "2026-12-13T10:00:01.000Z";
  const workspace = workspaceAfter({
    seq: 1,
    at,
    event: { _tag: "RepositoryAdded", repositoryId: "p1", cwd: "/tmp/repo", branch: "main" },
  });
  const switched = (repositoryId: string): StoredEvent => ({
    seq: 2,
    at,
    event: { _tag: "RepositoryBranchChanged", repositoryId, branch: "develop" },
  });
  expect(gitChangeOf(workspace, switched("p1"), new Map())).toEqual({ path: "/tmp/repo" });
  expect(gitChangeOf(workspace, switched("p2"), new Map())).toBeNull();
});

test("LiveWorkspace reads a worktree's git status once for tools that finish together, and not for reads", async () => {
  const path = "/tmp/repo";
  let fetches = 0;
  const layer = connections([
    snapshot(stored1, stored2),
    live(toolStarted(3, "tu-read", "Read")),
    live(toolCompleted(4, "tu-read")),
    live(toolStarted(5, "tu-edit", "Edit")),
    live(toolStarted(6, "tu-bash", "Bash")),
    live(toolCompleted(7, "tu-edit")),
    live(toolCompleted(8, "tu-bash")),
  ]);
  const status = WorktreeGitStatus.toLayer(({ path }) =>
    Effect.sync(() => {
      fetches++;
      return makeGitStatus(path);
    }),
  );

  await Effect.gen(function* () {
    yield* WorktreeGitStatus.changes({ path }).pipe(Stream.runDrain, Effect.forkChild);
    yield* WorktreeGitStatus.get({ path });
    expect(fetches).toBe(1);

    const workspace = yield* LiveWorkspace;
    yield* workspace({}).pipe(Stream.runDrain, Effect.forkChild);
    yield* Effect.repeat(TestClock.adjust("50 millis"), { times: 4 });
    expect(fetches).toBe(1);
    yield* Effect.repeat(TestClock.adjust("50 millis"), { times: 4 });
    expect(fetches).toBe(2);
  }).pipe(Effect.scoped, Effect.provide(Layer.merge(workspaceLayer(layer), status)), Effect.runPromise);
});

test("LiveWorkspace reads git once for all that came while the page was hidden, when it is seen again", async () => {
  const path = "/tmp/repo";
  let fetches = 0;
  const visibility = Query.makeSignal(true);
  const events = Effect.runSync(Queue.unbounded<EventsItem>());
  const status = WorktreeGitStatus.toLayer(({ path }) =>
    Effect.sync(() => {
      fetches++;
      return makeGitStatus(path);
    }),
  );
  const layer = Layer.succeed(HiramakeEvents, HiramakeEvents.of({ stream: Stream.fromQueue(events) }));
  const pass = Effect.repeat(TestClock.adjust("100 millis"), { times: 9 });

  await Effect.gen(function* () {
    yield* WorktreeGitStatus.changes({ path }).pipe(Stream.runDrain, Effect.forkChild);
    yield* WorktreeGitStatus.get({ path });
    const workspace = yield* LiveWorkspace;
    yield* workspace({}).pipe(Stream.runDrain, Effect.forkChild);
    yield* Queue.offerAll(events, [snapshot(stored1, stored2), pulled]);
    yield* pass;
    expect(fetches).toBe(2);

    visibility.set(false);
    for (const seq of [3, 5, 7]) {
      yield* Queue.offerAll(events, [
        live(toolStarted(seq, `tu-${seq}`, "Edit")),
        live(toolCompleted(seq + 1, `tu-${seq}`)),
      ]);
      yield* pass;
    }
    expect(fetches).toBe(2);
    visibility.set(true);
    yield* pass;
    expect(fetches).toBe(3);
  }).pipe(
    Effect.scoped,
    Effect.provide(Layer.merge(workspaceLayer(layer), status)),
    Effect.provideService(Query.Visibility, visibility),
    Effect.runPromise,
  );
});

test("LiveWorkspace reads git again when the server has pulled, with the workspace as it was", async () => {
  const path = "/tmp/repo";
  let fetches = 0;
  const layer = connections([snapshot(stored1, stored2), { _tag: "GitRefsUpdated" }]);
  const status = WorktreeGitStatus.toLayer(({ path }) =>
    Effect.sync(() => {
      fetches++;
      return makeGitStatus(path);
    }),
  );

  await Effect.gen(function* () {
    yield* WorktreeGitStatus.changes({ path }).pipe(Stream.runDrain, Effect.forkChild);
    yield* WorktreeGitStatus.get({ path });
    expect(fetches).toBe(1);

    const workspace = yield* LiveWorkspace;
    const states: Array<unknown> = [];
    yield* workspace({}).pipe(
      Stream.runForEach((state) => Effect.sync(() => states.push(state))),
      Effect.forkChild,
    );
    yield* Effect.repeat(TestClock.adjust("50 millis"), { times: 8 });
    expect(fetches).toBe(2);
    expect(states).toHaveLength(1);
  }).pipe(Effect.scoped, Effect.provide(Layer.merge(workspaceLayer(layer), status)), Effect.runPromise);
});

test("LiveWorkspace has what is being named, whether that or the workspace comes first", async () => {
  for (const items of [
    [snapshot(stored1, stored2), namingUpdated],
    [namingUpdated, snapshot(stored1, stored2)],
  ]) {
    await Effect.gen(function* () {
      const workspace = yield* LiveWorkspace;
      const states: Array<WorkspaceState> = [];
      yield* workspace({}).pipe(
        Stream.runForEach((state) => Effect.sync(() => states.push(state))),
        Effect.forkChild,
      );
      yield* TestClock.adjust("50 millis");
      const { threadIds, worktreeIds } = namingUpdated;
      expect(states.at(-1)).toEqual({ ...workspaceAfter(stored1, stored2), naming: { threadIds, worktreeIds } });
    }).pipe(Effect.scoped, Effect.provide(workspaceLayer(connections(items))), Effect.runPromise);
  }
});

test("LiveWorkspace reads the pull request again that the server tells of", async () => {
  const reads: Array<string> = [];
  const layer = connections([snapshot(stored1, stored2), pullRequestUpdated]);
  const pullRequests = LivePullRequest.toLayer(({ path }) => Effect.sync(() => (reads.push(path), null)));

  await Effect.gen(function* () {
    for (const path of ["/tmp/repo", "/tmp/other"]) {
      yield* LivePullRequest.changes({ path }).pipe(Stream.runDrain, Effect.forkChild);
      yield* LivePullRequest.get({ path });
    }
    expect(reads).toEqual(["/tmp/repo", "/tmp/other"]);
    const workspace = yield* LiveWorkspace;
    yield* workspace({}).pipe(Stream.runDrain, Effect.forkChild);
    yield* Effect.repeat(TestClock.adjust("50 millis"), { times: 2 });
    expect(reads).toEqual(["/tmp/repo", "/tmp/other", "/tmp/repo"]);
  }).pipe(Effect.scoped, Effect.provide(Layer.merge(workspaceLayer(layer), pullRequests)), Effect.runPromise);
});

test("LiveWorkspace reads the terminals again of the folder that the server tells of", async () => {
  const reads: Array<string> = [];
  const layer = connections([snapshot(stored1, stored2), terminalsUpdated]);
  const terminals = WorktreeTerminals.toLayer(({ path }) => Effect.sync(() => (reads.push(path), [])));

  await Effect.gen(function* () {
    for (const path of ["/tmp/repo", "/tmp/other"]) {
      yield* WorktreeTerminals.changes({ path }).pipe(Stream.runDrain, Effect.forkChild);
      yield* WorktreeTerminals.get({ path });
    }
    expect(reads).toEqual(["/tmp/repo", "/tmp/other"]);
    const workspace = yield* LiveWorkspace;
    yield* workspace({}).pipe(Stream.runDrain, Effect.forkChild);
    yield* Effect.repeat(TestClock.adjust("50 millis"), { times: 2 });
    expect(reads).toEqual(["/tmp/repo", "/tmp/other", "/tmp/repo"]);
  }).pipe(Effect.scoped, Effect.provide(Layer.merge(workspaceLayer(layer), terminals)), Effect.runPromise);
});

test("LiveWorkspace reads the files again that a tool may have written", async () => {
  const path = "/tmp/repo";
  const read: Array<string> = [];
  const layer = connections([
    snapshot(stored1, stored2),
    live(toolStarted(3, "tu-edit", "Edit")),
    live(toolCompleted(4, "tu-edit")),
  ]);
  const files = Layer.mergeAll(
    WorktreeFileList.toLayer(() => Effect.sync(() => (read.push("list"), { files: ["a.ts"], outside: ["dist/"] }))),
    WorktreeFolder.toLayer(() => Effect.sync(() => (read.push("folder"), []))),
    WorktreeFileContent.toLayer(({ path, file }) =>
      Effect.sync(
        () => (read.push("content"), { path, file, content: "", binary: false, truncated: false, image: null }),
      ),
    ),
  );

  await Effect.gen(function* () {
    yield* WorktreeFileList.changes({ path }).pipe(Stream.runDrain, Effect.forkChild);
    yield* WorktreeFolder.changes({ path, folder: "dist" }).pipe(Stream.runDrain, Effect.forkChild);
    yield* WorktreeFileContent.changes({ path, file: "a.ts" }).pipe(Stream.runDrain, Effect.forkChild);
    yield* WorktreeFileList.get({ path });
    yield* WorktreeFolder.get({ path, folder: "dist" });
    yield* WorktreeFileContent.get({ path, file: "a.ts" });
    expect([...read].sort()).toEqual(["content", "folder", "list"]);

    const workspace = yield* LiveWorkspace;
    yield* workspace({}).pipe(Stream.runDrain, Effect.forkChild);
    yield* Effect.repeat(TestClock.adjust("50 millis"), { times: 8 });
    expect([...read].sort()).toEqual(["content", "content", "folder", "folder", "list", "list"]);
  }).pipe(Effect.scoped, Effect.provide(Layer.merge(workspaceLayer(layer), files)), Effect.runPromise);
});
