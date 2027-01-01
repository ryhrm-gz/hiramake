import { expect, test } from "bun:test";
import { Database as SqliteFile } from "bun:sqlite";
import { mkdtempSync, rmSync, statSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { Effect, Fiber, Layer, Schedule, Stream } from "effect";
import { SqlClient } from "effect/sql";
import { type AppEvent, applyStoredEvent, defaultRepositoryCommands, type StoredEvent } from "@hiramake/protocol";
import * as Database from "../src/store/Database";
import { EventStore } from "../src/store/EventStore";
import { sessionHistory } from "../src/providers/sessionHistory";

const run = <A, E>(body: Effect.Effect<A, E, EventStore>, filename = ":memory:") =>
  body.pipe(
    Effect.provide(EventStore.layer.pipe(Layer.provide(withRepository), Layer.provide(Database.layer(filename)))),
    Effect.runPromise,
  );

/** The repository that `thread` is in, without an event, so that a test's own events are numbered from 1. */
const withRepository = Layer.effectDiscard(
  SqlClient.SqlClient.use(
    (sql) =>
      sql`INSERT OR IGNORE INTO repositories ${sql.insert({
        repositoryId: "p-tmp",
        cwd: "/tmp",
        name: null,
        branch: null,
        commands: JSON.stringify(defaultRepositoryCommands),
        icon: null,
        addedSeq: 0,
        removed: 0,
      })}`,
  ),
);

const turn = { threadId: "t1", turnId: "turn-1" };

const thread = (threadId: string): AppEvent => ({
  _tag: "ThreadStarted",
  threadId,
  repositoryId: "p-tmp",
  provider: "claude",
  cwd: "/tmp",
});

const threadSeqs = (threadId: string) =>
  Effect.flatMap(EventStore, (store) =>
    Effect.map(store.threadEvents(threadId, 0), (events) => events.map(({ seq }) => seq)),
  );

test("a completed message or thought replaces its own deltas in the log, and no others", async () => {
  await run(
    Effect.gen(function* () {
      const store = yield* EventStore;
      const events: ReadonlyArray<AppEvent> = [
        thread("t1"),
        thread("t2"),
        { _tag: "MessageDelta", ...turn, text: "Hel" },
        { _tag: "MessageDelta", ...turn, text: "lo" },
        { _tag: "ThinkingDelta", ...turn, text: "hm" },
        { _tag: "MessageDelta", ...turn, text: "from a subagent", parentToolUseId: "tool-1" },
        { _tag: "MessageDelta", threadId: "t2", turnId: "turn-1", text: "elsewhere" },
        { _tag: "MessageDelta", threadId: "t1", turnId: "turn-0", text: "cut off" },
        { _tag: "MessageCompleted", ...turn, text: "Hello" },
      ];
      yield* Effect.forEach(events, store.append);
      expect(yield* threadSeqs("t1")).toEqual([1, 5, 6, 8, 9]);
      yield* store.append({ _tag: "ThinkingCompleted", ...turn, text: "hmm" });
      yield* store.append({ _tag: "MessageCompleted", ...turn, text: "done", parentToolUseId: "tool-1" });
      expect(yield* threadSeqs("t1")).toEqual([1, 8, 9, 10, 11]);
      expect(yield* threadSeqs("t2")).toEqual([2, 7]);
    }),
  );
});

test("a stream sends the workspace as it is and then every event, and a thread's what it missed first", async () => {
  await run(
    Effect.gen(function* () {
      const store = yield* EventStore;
      const events: ReadonlyArray<AppEvent> = [
        thread("t1"),
        { _tag: "TurnStarted", ...turn, text: "hi" },
        { _tag: "MessageCompleted", ...turn, text: "Hello" },
        { _tag: "ApprovalRequested", threadId: "t1", requestId: "waiting", toolName: "Bash", input: {} },
      ];
      yield* Effect.forEach(events, store.append);
      const collect = <A>(stream: Stream.Stream<A>, take: number) =>
        stream.pipe(Stream.take(take), Stream.runCollect, Effect.forkChild({ startImmediately: true }));

      const all = yield* collect(store.stream, 3);
      const one = yield* collect(store.threadStream("t1", 2), 4);
      const upToDate = yield* collect(store.threadStream("t1", 4), 2);
      yield* Effect.sleep("10 millis");
      yield* store.append({ _tag: "MessageDelta", ...turn, text: "now" });
      yield* store.append(thread("t2"));
      yield* store.append({ _tag: "ThreadStopped", threadId: "t1" });

      const [snapshot, ...rest] = yield* Fiber.join(all);
      expect(snapshot).toMatchObject({
        _tag: "Snapshot",
        lastSeq: 4,
        repositories: [{ cwd: "/tmp" }],
        threads: [{ threadId: "t1", title: "hi", status: "running", pendingApprovals: [{ requestId: "waiting" }] }],
      });
      expect(rest.map((message) => "seq" in message && message.seq)).toEqual([5, 6]);
      expect((yield* Fiber.join(one)).map(({ seq }) => seq)).toEqual([3, 4, 5, 7]);
      expect((yield* Fiber.join(upToDate)).map(({ seq }) => seq)).toEqual([5, 7]);
    }).pipe(Effect.scoped),
  );
});

const withFile = async (body: (filename: string) => Promise<void>) => {
  const dir = mkdtempSync(join(tmpdir(), "hiramake-event-store-"));
  try {
    await body(join(dir, "state.sqlite"));
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
};

test("the workspace is the same after a restart, and the same as the events add up to", () =>
  withFile(async (filename) => {
    const events: ReadonlyArray<AppEvent> = [
      { _tag: "RepositoryAdded", repositoryId: "p1", cwd: "/hiramake", branch: "main" },
      { _tag: "RepositoryAdded", repositoryId: "p2", cwd: "/gone" },
      { _tag: "RepositoryRemoved", repositoryId: "p2" },
      { _tag: "RepositoryBranchChanged", repositoryId: "p1", branch: "develop" },
      { _tag: "WorktreeCreated", worktreeId: "w1", repositoryId: "p1", path: "/wt/a", branch: "a" },
      { _tag: "WorktreeBranchRenamed", worktreeId: "w1", branch: "feat/a" },
      { _tag: "WorktreeCreated", worktreeId: "w2", repositoryId: "p1", path: "/wt/b", branch: "b" },
      { _tag: "WorktreeRemoved", worktreeId: "w2" },
      // Another at the path of one that was removed, and the first repository again, now after the others.
      { _tag: "WorktreeCreated", worktreeId: "w3", repositoryId: "p1", path: "/wt/b", branch: "b" },
      { _tag: "RepositoryRemoved", repositoryId: "p1" },
      { _tag: "RepositoryAdded", repositoryId: "p1", cwd: "/hiramake", branch: "main" },
      { _tag: "RepositoryBranchChanged", repositoryId: "p1", branch: null },
      { _tag: "SettingsUpdated", deleteThreadsWithWorktree: false },
      { _tag: "SettingsUpdated", agents: { claude: { permissionMode: "plan" } } },
      {
        _tag: "ThreadStarted",
        threadId: "t1",
        repositoryId: "p1",
        worktreeId: "w1",
        provider: "claude",
        cwd: "/wt/a",
        effort: "high",
      },
      { _tag: "SessionReady", threadId: "t1", model: "opus", providerSessionId: "ps-1" },
      { _tag: "ThreadRenamed", threadId: "t1", title: "Commit" },
      { _tag: "TurnStarted", ...turn, text: "# Commit\nAll of it.", gitAction: "commit" },
      {
        _tag: "MessageQueued",
        threadId: "t1",
        message: { messageId: "m1", text: "# Push\nAll of it.", attachments: [], gitAction: "commitAndPush" },
      },
      { _tag: "ApprovalRequested", threadId: "t1", requestId: "r1", toolName: "Bash", input: { command: "ls" } },
      thread("t2"),
      { _tag: "PermissionModeChanged", threadId: "t2", permissionMode: "acceptEdits" },
      { _tag: "TurnCompleted", threadId: "t2", turnId: "turn-1", status: "completed" },
      { _tag: "ThreadStopped", threadId: "t2" },
      thread("t3"),
      { _tag: "ThreadDeleted", threadId: "t3" },
    ];
    const before = await run(
      Effect.gen(function* () {
        const store = yield* EventStore;
        const initial = yield* store.workspace;
        const log = yield* store.live.pipe(
          Stream.take(events.length),
          Stream.runCollect,
          Effect.forkChild({ startImmediately: true }),
        );
        yield* Effect.forEach(events, store.append, { discard: true });
        const workspace = yield* store.workspace;
        expect(workspace).toEqual((yield* Fiber.join(log)).reduce(applyStoredEvent, initial));
        return workspace;
      }),
      filename,
    );
    expect([...before.repositories.values()].map(({ cwd, removed }) => [cwd, removed])).toEqual([
      ["/tmp", false],
      ["/gone", true],
      ["/hiramake", false],
    ]);
    expect([...before.worktrees.values()].map(({ path, title, removed }) => [path, title, removed])).toEqual([
      ["/wt/a", "Commit", false],
      ["/wt/b", null, true],
      ["/wt/b", null, false],
    ]);
    expect([...before.threads.keys()]).toEqual(["t1", "t2"]);
    expect(before.threads.get("t1")).toMatchObject({
      title: "Commit",
      status: "running",
      permissionMode: null,
      gitAction: "commit",
      queuedMessages: [{ gitAction: "commitAndPush" }],
    });
    expect([...before.threads.values()].map(({ unread }) => unread)).toEqual([false, true]);
    expect(before.agentPermissionModeSeq).toEqual({ claude: 14, antigravity: 0, grok: 0 });

    await run(
      Effect.gen(function* () {
        const store = yield* EventStore;
        const after = yield* store.workspace;
        expect(after).toEqual(before);
        expect([...after.repositories.keys()]).toEqual([...before.repositories.keys()]);
        expect(yield* store.append({ _tag: "ThreadStopped", threadId: "t1" })).toBe(27);
      }),
      filename,
    );
  }));

test("a worktree's setup is kept until the worktree is removed", () =>
  withFile(async (filename) => {
    const setup = { status: "failed", command: "bun install", output: "boom", error: "exit 1" } as const;
    const worktree = (worktreeId: string): ReadonlyArray<AppEvent> => [
      { _tag: "WorktreeCreated", worktreeId, repositoryId: "p-tmp", path: `/wt/${worktreeId}`, branch: worktreeId },
      { _tag: "WorktreeSetupCompleted", worktreeId, ...setup },
    ];
    const setups = Effect.gen(function* () {
      const store = yield* EventStore;
      const [snapshot] = yield* store.stream.pipe(Stream.take(1), Stream.runCollect);
      return snapshot !== undefined && "worktrees" in snapshot && snapshot.worktrees.map(({ setup }) => setup);
    });
    await run(
      Effect.gen(function* () {
        const store = yield* EventStore;
        yield* Effect.forEach([...worktree("w1"), ...worktree("w2")], store.append, { discard: true });
        expect(yield* setups).toEqual([setup, setup]);
        yield* store.append({ _tag: "WorktreeRemoved", worktreeId: "w1" });
        expect(yield* setups).toEqual([null, setup]);
      }),
      filename,
    );
    expect(await run(setups, filename)).toEqual([null, setup]);
  }));

test("only the last of what a thread takes of the context is in the log, and it is there after a restart", () =>
  withFile(async (filename) => {
    const context = (usedTokens: number) => ({
      usedTokens,
      maxTokens: 167_000,
      autoCompact: true,
      parts: { tools: 0, conversation: usedTokens, system: 0, memory: 0 },
    });
    const updated = (threadId: string, usedTokens: number): AppEvent => ({
      _tag: "ContextUpdated",
      threadId,
      context: context(usedTokens),
    });
    await run(
      Effect.gen(function* () {
        const store = yield* EventStore;
        const events = [thread("t1"), thread("t2"), updated("t1", 1000), updated("t2", 5), updated("t1", 2000)];
        yield* Effect.forEach(events, store.append, { discard: true });
        expect(yield* threadSeqs("t1")).toEqual([1, 5]);
        expect(yield* threadSeqs("t2")).toEqual([2, 4]);
      }),
      filename,
    );
    const { threads } = await run(
      Effect.flatMap(EventStore, (store) => store.workspace),
      filename,
    );
    expect(threads.get("t1")?.context).toEqual(context(2000));
  }));

test("nothing is left of a deleted thread, and what comes of it later is left out", () =>
  withFile(async (filename) => {
    await run(
      Effect.gen(function* () {
        const store = yield* EventStore;
        const events: ReadonlyArray<AppEvent> = [
          thread("t1"),
          thread("t2"),
          { _tag: "TurnStarted", ...turn, text: "hi" },
          { _tag: "ThreadDeleted", threadId: "t1" },
          { _tag: "TurnCompleted", ...turn, status: "interrupted" },
        ];
        expect(yield* Effect.forEach(events, store.append)).toEqual([1, 2, 3, 4, 4]);
        expect(yield* threadSeqs("t1")).toEqual([]);
        expect([...(yield* store.workspace).threads.keys()]).toEqual(["t2"]);
      }),
      filename,
    );
    const db = new SqliteFile(filename, { readonly: true });
    expect(db.query("SELECT seq, type FROM events ORDER BY seq").all()).toEqual([
      { seq: 2, type: "ThreadStarted" },
      { seq: 4, type: "ThreadDeleted" },
    ]);
    db.close();
  }));

test("an event that can't be saved changes nothing", async () => {
  await run(
    Effect.gen(function* () {
      const store = yield* EventStore;
      yield* store.append(thread("t1"));
      const before = yield* store.workspace;
      const circular: Record<string, unknown> = {};
      circular["self"] = circular;
      const exit = yield* Effect.exit(
        store.append({
          _tag: "ToolStarted",
          ...turn,
          toolUseId: "tool-1",
          name: "Bash",
          input: circular,
        }),
      );
      expect(exit._tag).toBe("Failure");
      expect(yield* store.workspace).toBe(before);
      expect(yield* store.append({ _tag: "ThreadStopped", threadId: "t1" })).toBe(2);
    }),
  );
});

test("events that can't be read are left out, and the rest of the thread is read", () =>
  withFile(async (filename) => {
    await run(
      Effect.flatMap(EventStore, (store) =>
        Effect.andThen(store.append(thread("t1")), store.append({ _tag: "TurnStarted", ...turn, text: "hi" })),
      ),
      filename,
    );
    const db = new SqliteFile(filename);
    const insert = db.query("INSERT INTO events (thread_id, type, at, payload) VALUES ('t1', ?, '2026-12-17', ?)");
    insert.run("ModelChanged", '{"_tag":"ModelChanged","threadId":"t1"}');
    insert.run("TurnStarted", "not json");
    insert.run("TurnStarted", '{"_tag":"Gone"}');
    db.close();

    await run(
      Effect.gen(function* () {
        expect(yield* threadSeqs("t1")).toEqual([1, 2]);
      }),
      filename,
    );
  }));

test("the space of a deleted thread goes back to the disk while the server runs", () =>
  withFile(async (filename) => {
    const db = () => new SqliteFile(filename, { readonly: true });
    const pages = () => {
      const file = db();
      const { page_count } = file.query<{ page_count: number }, []>("PRAGMA page_count").get()!;
      file.close();
      return page_count;
    };
    await run(
      Effect.gen(function* () {
        const store = yield* EventStore;
        yield* store.append(thread("big"));
        yield* store.append(thread("kept"));
        const text = "x".repeat(1024 * 1024);
        yield* Effect.replicateEffect(
          store.append({ _tag: "MessageCompleted", threadId: "big", turnId: "turn-1", text }),
          40,
          { discard: true },
        );
        yield* store.append({ _tag: "MessageCompleted", threadId: "kept", turnId: "turn-1", text });
        const full = pages();
        yield* store.append({ _tag: "ThreadDeleted", threadId: "big" });
        yield* Effect.suspend(() => (pages() < full / 2 ? Effect.void : Effect.fail("waiting"))).pipe(
          Effect.retry({ times: 500, schedule: Schedule.spaced("20 millis") }),
          Effect.orDie,
        );
        expect(yield* threadSeqs("kept")).toHaveLength(2);
      }),
      filename,
    );
    expect(statSync(filename).size).toBeLessThan(20_000_000);
  }));

const stored = (events: ReadonlyArray<AppEvent>): ReadonlyArray<StoredEvent> =>
  events.map((event, i) => ({ seq: i + 1, at: "2026-12-17T00:00:00.000Z", event }));

test("sessionHistory has nothing to tell of a thread where nothing was said", () => {
  expect(sessionHistory(stored([thread("t1")]))).toBeNull();
});

test("sessionHistory keeps the newest messages of a long conversation, without what subagents said", () => {
  const history = sessionHistory(
    stored([
      { _tag: "TurnStarted", ...turn, text: "oldest" },
      { _tag: "MessageCompleted", ...turn, text: "x".repeat(59_000) },
      { _tag: "MessageCompleted", ...turn, text: "inner", parentToolUseId: "tool-1" },
      {
        _tag: "TurnStarted",
        ...turn,
        text: "y".repeat(2000),
        attachments: [{ id: "a", name: "log.txt", mimeType: "text/plain", size: 1 }],
      },
    ]),
  )!;
  expect(history).toContain("(earlier messages left out)");
  expect(history).toContain("(attached: log.txt)");
  expect(history).not.toContain("oldest");
  expect(history).not.toContain("inner");
  expect(history.length).toBeLessThan(61_000);
});

test("sessionHistory cuts no character in half", () => {
  const input = { command: "🙂".repeat(200) };
  const shifted = { command: `a${input.command}` };
  for (const cut of [input, shifted]) {
    const history = sessionHistory(
      stored([
        { _tag: "TurnStarted", ...turn, text: "go" },
        { _tag: "ToolStarted", ...turn, toolUseId: "tool-1", name: "Bash", input: cut },
      ]),
    )!;
    expect(history.isWellFormed()).toBe(true);
  }
});

const toolCompleted = (output: string): AppEvent => ({
  _tag: "ToolCompleted",
  ...turn,
  toolUseId: "tool-1",
  isError: false,
  output,
});

test("a long tool output is kept apart from the log, which has its start and end", async () => {
  await run(
    Effect.gen(function* () {
      const store = yield* EventStore;
      const lines = Array.from({ length: 5000 }, (_, i) => `line ${i} 🙂\n`);
      const output = lines.join("");
      yield* store.append(thread("t1"));
      const short = yield* store.append(toolCompleted("ok"));
      const live = yield* store.live.pipe(
        Stream.take(1),
        Stream.runCollect,
        Effect.forkChild({ startImmediately: true }),
      );
      const long = yield* store.append(toolCompleted(output));

      const events = yield* store.threadEvents("t1", short);
      expect(events).toEqual([...(yield* Fiber.join(live))]);
      const event = events[0]!.event;
      if (event._tag !== "ToolCompleted") throw new Error(event._tag);
      expect(event.output.length + event.cut!.tail.length).toBeLessThanOrEqual(8 * 1024);
      expect(event.output).toEndWith(" 🙂\n");
      expect(event.cut!.tail).toStartWith("line ");
      expect(output).toStartWith(event.output);
      expect(output).toEndWith(event.cut!.tail);
      expect(event.output.length + event.cut!.omittedChars + event.cut!.tail.length).toBe(output.length);

      expect(yield* store.toolOutput(long)).toEqual({ output });
      expect(yield* Effect.flip(store.toolOutput(short))).toMatchObject({ _tag: "ToolOutputNotFound", seq: short });
      yield* store.append({ _tag: "ThreadDeleted", threadId: "t1" });
      expect(yield* Effect.flip(store.toolOutput(long))).toMatchObject({ _tag: "ToolOutputNotFound" });
    }).pipe(Effect.scoped),
  );
});

test("a huge tool output is cut for good, and not inside a character", async () => {
  await run(
    Effect.gen(function* () {
      const store = yield* EventStore;
      yield* store.append(thread("t1"));
      // One unit off, so that both cuts would fall inside a character.
      const output = `x${"🙂".repeat(1024 * 1024)}y`;
      const { output: head, cut } = yield* store.toolOutput(yield* store.append(toolCompleted(output)));
      expect(head.length + cut!.tail.length).toBeLessThanOrEqual(1024 * 1024);
      expect(head.length + cut!.omittedChars + cut!.tail.length).toBe(output.length);
      expect(head).not.toMatch(/\p{Surrogate}/u);
      expect(cut!.tail).not.toMatch(/\p{Surrogate}/u);
    }),
  );
});
