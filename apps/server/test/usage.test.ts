import { afterAll, expect, test } from "bun:test";
import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { BunServices } from "@effect/platform-bun";
import { Effect, Fiber, Layer, Queue, Stream } from "effect";
import { TestClock } from "effect/testing";
import { emptyWorkspace, ProviderUnavailable, type StoredEvent, type UsageWindow } from "@hiramake/protocol";
import { AntigravityAdapter } from "../src/providers/AntigravityAdapter";
import { antigravityUsageWindows } from "../src/providers/antigravityUsage";
import { ClaudeAdapter } from "../src/providers/ClaudeAdapter";
import { claudeUsageWindows } from "../src/providers/claudeUsage";
import { UsageReadFailed } from "../src/providers/ProviderAdapter";
import { UsageService } from "../src/providers/UsageService";
import { EventStore } from "../src/store/EventStore";

const dir = mkdtempSync(join(tmpdir(), "hiramake-usage-"));
afterAll(() => rmSync(dir, { recursive: true, force: true }));

const limit = (utilization: number | null, resets_at: string | null) => ({ utilization, resets_at });

test("Claude's limits are read, with those of single models", async () => {
  const read = (rate_limits: unknown) =>
    Effect.runPromise(claudeUsageWindows({ subscription_type: "max", rate_limits }));
  const fiveHour = limit(1, "2026-12-24T10:50:00+00:00");
  const windows = [
    { kind: "fiveHour", models: null, usedPercent: 1, resetsAt: "2026-12-24T10:50:00.000Z" },
    { kind: "weekly", models: null, usedPercent: 0, resetsAt: null },
  ];
  expect<unknown>(
    await read({ five_hour: fiveHour, seven_day: limit(0, null), seven_day_opus: null, model_scoped: [] }),
  ).toEqual(windows);
  expect<unknown>(
    await read({
      five_hour: fiveHour,
      seven_day: limit(0, null),
      seven_day_opus: limit(3, null),
      model_scoped: [{ ...limit(40, null), display_name: "Fable" }],
    }),
  ).toEqual([...windows, { kind: "weekly", models: "Fable", usedPercent: 40, resetsAt: null }]);
  expect<unknown>(await read({ seven_day_opus: limit(104, null), five_hour: limit(null, null) })).toEqual([
    { kind: "weekly", models: "Opus", usedPercent: 100, resetsAt: null },
  ]);
  // An API key.
  expect(await read(null)).toEqual([]);
});

test("an answer of Claude's in another form is an error, not no usage", async () => {
  const error = await Effect.runPromise(Effect.flip(claudeUsageWindows({ rate_limits: { five_hour: 12 } })));
  expect(error.message).toContain("data format changed");
});

const answer = {
  status: "SUCCESS",
  command: {
    name: "usage",
    data: {
      groups: [
        {
          name: "Gemini Models",
          buckets: [
            {
              id: "gemini-weekly",
              window: "weekly",
              remaining_fraction: 0.8845193386077881,
              reset_time: "2026-12-27T02:37:27Z",
            },
            { id: "gemini-5h", window: "5h", remaining_fraction: 1, reset_time: "2026-12-24T11:05:13Z" },
          ],
        },
        {
          name: "Claude and GPT models",
          buckets: [
            { id: "3p-weekly", window: "weekly", remaining_fraction: 0.001 },
            { id: "3p-5h", window: "5h", remaining_fraction: 0, reset_time: "2026-12-24T11:05:13Z" },
            { id: "3p-credits", window: "monthly", remaining_fraction: 0.5 },
            { id: "3p-unknown", window: "5h" },
          ],
        },
        { name: "Shared pool" },
      ],
    },
  },
};
const antigravityWindows: ReadonlyArray<UsageWindow> = [
  { kind: "weekly", models: "Gemini", usedPercent: 12, resetsAt: "2026-12-27T02:37:27.000Z" },
  // Not started, whatever the time it names.
  { kind: "fiveHour", models: "Gemini", usedPercent: 0, resetsAt: null },
  { kind: "weekly", models: "Claude and GPT", usedPercent: 99, resetsAt: null },
  { kind: "fiveHour", models: "Claude and GPT", usedPercent: 100, resetsAt: "2026-12-24T11:05:13.000Z" },
];

test("Antigravity's limits are read for each group of models", async () => {
  const output = { exitCode: 0, stdout: JSON.stringify(answer), stderr: "" };
  expect(await Effect.runPromise(antigravityUsageWindows(output))).toEqual(antigravityWindows);
});

test("without a quota Antigravity has no limits, and otherwise says why they can't be read", async () => {
  const failing = (stderr: string) => antigravityUsageWindows({ exitCode: 1, stdout: "", stderr });
  expect(await Effect.runPromise(failing("Error: Please sign in to view account usage."))).toEqual([]);
  const message = async (read: ReturnType<typeof antigravityUsageWindows>) =>
    (await Effect.runPromise(Effect.flip(read))).message;
  expect(await message(failing('Error: unexpected argument "usage"'))).toContain("agy update");
  expect(await message(failing("offline\n"))).toEndWith(": offline");
  expect(await message(antigravityUsageWindows({ exitCode: 0, stdout: "hello", stderr: "" }))).toContain("format");
});

test("Antigravity's limits are asked of the user's own agy", async () => {
  const command = join(dir, "agy");
  writeFileSync(join(dir, "answer.json"), JSON.stringify(answer));
  writeFileSync(
    command,
    `#!/bin/sh\n[ "$*" = "usage --json" ] && [ "$AGY_CLI_DISABLE_AUTO_UPDATE" = true ] && cat "${dir}/answer.json"\n`,
    { mode: 0o755 },
  );
  const windows = await AntigravityAdapter.use((agy) => agy.readUsage).pipe(
    Effect.provide(
      AntigravityAdapter.layer({ command }).pipe(
        Layer.provide(Layer.mock(EventStore, {})),
        Layer.provide(BunServices.layer),
      ),
    ),
    Effect.runPromise,
  );
  expect(windows).toEqual(antigravityWindows);
});

test("an agent is asked again only when its usage may have changed", async () => {
  const window = (usedPercent: number, resetsAt: string | null = null): UsageWindow => ({
    kind: "fiveHour",
    models: null,
    usedPercent,
    resetsAt,
  });
  let reads = 0;
  let error: string | null = null;

  await Effect.gen(function* () {
    const events = yield* Queue.unbounded<StoredEvent>();
    const turnEnds = (threadId: string) =>
      Queue.offer(events, {
        seq: 1,
        at: "",
        event: { _tag: "TurnCompleted", threadId, turnId: "turn", status: "completed" },
      }).pipe(Effect.andThen(Effect.yieldNow), Effect.andThen(Effect.yieldNow));
    const layer = UsageService.layer.pipe(
      Layer.provide(
        Layer.mergeAll(
          Layer.mock(EventStore, {
            live: Stream.fromQueue(events),
            workspace: Effect.succeed({
              ...emptyWorkspace,
              threads: new Map([
                ["claude-thread", { provider: "claude" } as any],
                ["agy-thread", { provider: "antigravity" } as any],
              ]),
            }),
          }),
          Layer.mock(ClaudeAdapter, {
            kind: "claude",
            checkInstalled: Effect.void,
            readUsage: Effect.suspend(() => {
              reads++;
              return error === null
                ? Effect.succeed([window(reads, "1970-01-01T00:08:00.000Z"), window(50)])
                : Effect.fail(new UsageReadFailed({ message: error }));
            }),
          }),
          Layer.mock(AntigravityAdapter, {
            kind: "antigravity",
            checkInstalled: Effect.fail(new ProviderUnavailable({ provider: "antigravity", message: "missing" })),
          }),
        ),
      ),
    );

    yield* Effect.gen(function* () {
      const usage = yield* UsageService;
      const readsAfter = (time: "30 seconds" | "1 minute" | "4 minutes") =>
        TestClock.adjust(time).pipe(
          Effect.andThen(usage.read("claude")),
          Effect.map(() => reads),
        );
      expect(yield* usage.read("antigravity")).toEqual({ windows: [], error: null });

      yield* TestClock.adjust("1 second");
      // Asked twice at once, it reads once.
      yield* Effect.all([usage.read("claude"), usage.read("claude")], { concurrency: "unbounded" });
      expect(reads).toBe(1);
      expect(yield* readsAfter("1 minute")).toBe(1);
      yield* turnEnds("agy-thread");
      expect(yield* readsAfter("30 seconds")).toBe(1);
      yield* turnEnds("claude-thread");
      expect(yield* readsAfter("30 seconds")).toBe(2);
      yield* turnEnds("claude-thread");
      expect(yield* readsAfter("30 seconds")).toBe(2);
      expect(yield* readsAfter("30 seconds")).toBe(3);
      expect(yield* readsAfter("4 minutes")).toBe(3);
      error = "offline";
      // Eight minutes and one second in, the first window has ended.
      expect(yield* readsAfter("1 minute")).toBe(4);
      expect(yield* usage.read("claude")).toEqual({ windows: [window(50)], error: "offline" });
      error = null;
      expect(yield* readsAfter("1 minute")).toBe(5);
      expect((yield* usage.read("claude")).error).toBeNull();
      // What waits for it to change gets it anew without a turn that ended, but once a minute at most.
      expect(yield* readsAfter("1 minute")).toBe(5);
      yield* usage.read("claude", { watched: true });
      yield* usage.read("claude", { watched: true });
      expect(reads).toBe(6);
    }).pipe(Effect.provide(layer));
  }).pipe(Effect.scoped, Effect.provide(TestClock.layer()), Effect.runPromise);
});

test("watched reads bypass the 1-minute cache once right after a window's reset time passes", async () => {
  let reads = 0;
  let usedPercent = 100;
  const resetsAt = "1970-01-01T00:00:40.000Z";

  await Effect.gen(function* () {
    const layer = UsageService.layer.pipe(
      Layer.provide(
        Layer.mergeAll(
          Layer.mock(EventStore, { live: Stream.empty, workspace: Effect.succeed(emptyWorkspace) }),
          Layer.mock(ClaudeAdapter, {
            kind: "claude",
            checkInstalled: Effect.void,
            readUsage: Effect.sync(() => {
              reads++;
              return [{ kind: "fiveHour" as const, models: null, usedPercent, resetsAt }];
            }),
          }),
          Layer.mock(AntigravityAdapter, {
            kind: "antigravity",
            checkInstalled: Effect.fail(new ProviderUnavailable({ provider: "antigravity", message: "missing" })),
          }),
        ),
      ),
    );

    yield* Effect.gen(function* () {
      const usage = yield* UsageService;
      yield* TestClock.adjust("20 seconds");
      expect((yield* usage.read("claude", { watched: true })).windows[0]?.usedPercent).toBe(100);
      expect(reads).toBe(1);
      // Before resetsAt: still cached.
      yield* TestClock.adjust("15 seconds");
      yield* usage.read("claude", { watched: true });
      expect(reads).toBe(1);
      // Right after resetsAt (only 25s since the read): cache bypassed once.
      usedPercent = 0;
      yield* TestClock.adjust("10 seconds");
      expect((yield* usage.read("claude", { watched: true })).windows[0]?.usedPercent).toBe(0);
      expect(reads).toBe(2);
      // Immediately afterwards: throttled again for MIN_AGE.
      yield* TestClock.adjust("10 seconds");
      yield* usage.read("claude", { watched: true });
      expect(reads).toBe(2);
    }).pipe(Effect.provide(layer));
  }).pipe(Effect.scoped, Effect.provide(TestClock.layer()), Effect.runPromise);
});

test("repeated usage failures back off exponentially up to 15 minutes and reset on success", async () => {
  let reads = 0;
  let error: string | null = "rate limited";

  await Effect.gen(function* () {
    const events = yield* Queue.unbounded<StoredEvent>();
    const turnEnds = () =>
      Queue.offer(events, {
        seq: 1,
        at: "",
        event: { _tag: "TurnCompleted", threadId: "claude-thread", turnId: "turn", status: "completed" },
      }).pipe(Effect.andThen(Effect.yieldNow), Effect.andThen(Effect.yieldNow));
    const layer = UsageService.layer.pipe(
      Layer.provide(
        Layer.mergeAll(
          Layer.mock(EventStore, {
            live: Stream.fromQueue(events),
            workspace: Effect.succeed({
              ...emptyWorkspace,
              threads: new Map([["claude-thread", { provider: "claude" } as any]]),
            }),
          }),
          Layer.mock(ClaudeAdapter, {
            kind: "claude",
            checkInstalled: Effect.void,
            readUsage: Effect.suspend(() => {
              reads++;
              return error === null
                ? Effect.succeed([
                    { kind: "fiveHour", models: null, usedPercent: 10, resetsAt: null } satisfies UsageWindow,
                  ])
                : Effect.fail(new UsageReadFailed({ message: error }));
            }),
          }),
          Layer.mock(AntigravityAdapter, {
            kind: "antigravity",
            checkInstalled: Effect.fail(new ProviderUnavailable({ provider: "antigravity", message: "missing" })),
          }),
        ),
      ),
    );

    yield* Effect.gen(function* () {
      const usage = yield* UsageService;
      const readAfter = (time: `${number} ${"seconds" | "minute" | "minutes"}`) =>
        TestClock.adjust(time).pipe(
          Effect.andThen(usage.read("claude")),
          Effect.map(() => reads),
        );

      yield* TestClock.adjust("1 second");
      // Failure 1 -> wait 1m; 2 -> 2m; 3 -> 4m; 4 -> 8m; 5 -> 15m; 6 -> 15m.
      expect(yield* readAfter("0 seconds")).toBe(1);
      expect(yield* readAfter("59 seconds")).toBe(1);
      expect(yield* readAfter("1 seconds")).toBe(2);

      // Even a completed turn does not bypass backoff while failing.
      yield* turnEnds();
      expect(yield* readAfter("1 minute")).toBe(2);
      expect(yield* readAfter("1 minute")).toBe(3);

      expect(yield* readAfter("3 minutes")).toBe(3);
      expect(yield* readAfter("1 minute")).toBe(4);

      expect(yield* readAfter("7 minutes")).toBe(4);
      expect(yield* readAfter("1 minute")).toBe(5);

      expect(yield* readAfter("14 minutes")).toBe(5);
      expect(yield* readAfter("1 minute")).toBe(6);

      expect(yield* readAfter("14 minutes")).toBe(6);
      error = null;
      expect(yield* readAfter("1 minute")).toBe(7);

      // A successful read resets backoff to the normal 1-minute floor.
      error = "transient";
      yield* turnEnds();
      expect(yield* readAfter("1 minute")).toBe(8);
      expect(yield* readAfter("1 minute")).toBe(9);
    }).pipe(Effect.provide(layer));
  }).pipe(Effect.scoped, Effect.provide(TestClock.layer()), Effect.runPromise);
});

test("backoff wait starts from when a slow read finishes, not when it began", async () => {
  let reads = 0;

  await Effect.gen(function* () {
    const layer = UsageService.layer.pipe(
      Layer.provide(
        Layer.mergeAll(
          Layer.mock(EventStore, { live: Stream.empty, workspace: Effect.succeed(emptyWorkspace) }),
          Layer.mock(ClaudeAdapter, {
            kind: "claude",
            checkInstalled: Effect.void,
            readUsage: Effect.sleep("30 seconds").pipe(
              Effect.andThen(
                Effect.suspend(() => {
                  reads++;
                  return Effect.fail(new UsageReadFailed({ message: "timeout" }));
                }),
              ),
            ),
          }),
          Layer.mock(AntigravityAdapter, {
            kind: "antigravity",
            checkInstalled: Effect.fail(new ProviderUnavailable({ provider: "antigravity", message: "missing" })),
          }),
        ),
      ),
    );

    yield* Effect.gen(function* () {
      const usage = yield* UsageService;
      const first = yield* Effect.forkChild(usage.read("claude"));
      yield* TestClock.adjust("30 seconds");
      yield* Fiber.await(first);
      expect(reads).toBe(1);

      // 30s after completion is still within the 1m wait even though 60s have passed since start.
      yield* TestClock.adjust("30 seconds");
      yield* usage.read("claude");
      expect(reads).toBe(1);

      yield* TestClock.adjust("29 seconds");
      yield* usage.read("claude");
      expect(reads).toBe(1);

      // 60s after completion (t=90s): it retries.
      yield* TestClock.adjust("1 second");
      const second = yield* Effect.forkChild(usage.read("claude"));
      yield* TestClock.adjust("30 seconds");
      yield* Fiber.await(second);
      expect(reads).toBe(2);
    }).pipe(Effect.provide(layer));
  }).pipe(Effect.scoped, Effect.provide(TestClock.layer()), Effect.runPromise);
});

test("ClaudeAdapter reuses an open session for usage without spawning another process", async () => {
  let spawned = 0;
  let usageError: Error | null = null;
  let percent = 25;

  const fakeQuery = ((_args: unknown) => {
    spawned++;
    let finish!: () => void;
    const done = new Promise<void>((resolve) => {
      finish = resolve;
    });
    // eslint-disable-next-line require-yield -- a session that ends without a message
    const gen = (async function* () {
      await done;
    })();
    return Object.assign(gen, {
      close: () => finish(),
      usage_EXPERIMENTAL_MAY_CHANGE_DO_NOT_RELY_ON_THIS_API_YET: async () => {
        if (usageError !== null) throw usageError;
        return { rate_limits: { five_hour: { utilization: percent, resets_at: null } } };
      },
    });
  }) as any;

  await Effect.gen(function* () {
    const adapter = yield* ClaudeAdapter;
    yield* adapter.startSession({
      threadId: "t1",
      cwd: dir,
      attachmentsDirectory: dir,
      environment: {},
      mcp: { url: "http://127.0.0.1", authorization: "Bearer test" },
      onUnexpectedExit: () => Effect.void,
    });
    expect(spawned).toBe(1);

    expect(yield* adapter.readUsage).toEqual([{ kind: "fiveHour", models: null, usedPercent: 25, resetsAt: null }]);
    expect(spawned).toBe(1);

    // An error from a live session does not spawn a second probe request.
    usageError = new Error("429");
    const err = yield* Effect.flip(adapter.readUsage);
    expect(err.message).toContain("429");
    expect(spawned).toBe(1);

    // Once the session is stopped, readUsage falls back to a probe process.
    yield* adapter.stopSession("t1");
    usageError = null;
    percent = 40;
    expect(yield* adapter.readUsage).toEqual([{ kind: "fiveHour", models: null, usedPercent: 40, resetsAt: null }]);
    expect(spawned).toBe(2);
  }).pipe(
    Effect.scoped,
    Effect.provide(
      ClaudeAdapter.layerWith(fakeQuery).pipe(
        Layer.provide(
          Layer.mock(EventStore, { append: () => Effect.succeed(1), workspace: Effect.succeed(emptyWorkspace) }),
        ),
      ),
    ),
    Effect.runPromise,
  );
});

test("ClaudeAdapter records usageLimit on TurnCompleted when a rate_limit_event rejects the turn", async () => {
  const appended: Array<unknown> = [];
  const fakeQuery = (({ prompt }: { readonly prompt: AsyncIterable<unknown> }) => {
    let finish!: () => void;
    const done = new Promise<void>((resolve) => {
      finish = resolve;
    });
    const gen = (async function* () {
      for await (const _msg of prompt) {
        yield {
          type: "rate_limit_event",
          rate_limit_info: {
            status: "rejected",
            rateLimitType: "five_hour",
            resetsAt: 1_798_110_000,
          },
          uuid: "u1",
          session_id: "s1",
        };
        yield {
          type: "result",
          subtype: "success",
          is_error: true,
          result: "You've hit your limit",
          duration_ms: 10,
          total_cost_usd: 0,
        };
        break;
      }
      await done;
    })();
    return Object.assign(gen, { close: () => finish() });
  }) as any;

  await Effect.gen(function* () {
    const adapter = yield* ClaudeAdapter;
    yield* adapter.startSession({
      threadId: "t1",
      cwd: dir,
      attachmentsDirectory: dir,
      environment: {},
      mcp: { url: "http://127.0.0.1", authorization: "Bearer test" },
      onUnexpectedExit: () => Effect.void,
    });
    yield* adapter.sendTurn("t1", { text: "Keep going", files: [] });
    // Wait for the async generator to emit both events.
    for (let i = 0; i < 50 && !appended.some((e: any) => e._tag === "TurnCompleted"); i++) {
      yield* Effect.sleep("10 millis");
    }
    expect(appended).toContainEqual(
      expect.objectContaining({
        _tag: "TurnCompleted",
        threadId: "t1",
        status: "error",
        usageLimit: { window: "fiveHour", resetsAt: "2026-12-24T11:00:00.000Z" },
      }),
    );
    yield* adapter.stopSession("t1");
  }).pipe(
    Effect.scoped,
    Effect.provide(
      ClaudeAdapter.layerWith(fakeQuery).pipe(
        Layer.provide(
          Layer.mock(EventStore, {
            append: (event) =>
              Effect.sync(() => {
                appended.push(event);
                return appended.length;
              }),
            workspace: Effect.succeed(emptyWorkspace),
          }),
        ),
      ),
    ),
    Effect.runPromise,
  );
});

test("ClaudeAdapter clears recovered rate limits and ignores subagent rate limits on unrelated errors", async () => {
  const appended: Array<any> = [];
  const fakeQuery = (({ prompt }: { readonly prompt: AsyncIterable<unknown> }) => {
    let finish!: () => void;
    const done = new Promise<void>((resolve) => {
      finish = resolve;
    });
    const gen = (async function* () {
      for await (const _msg of prompt) {
        // Rejected, then allowed again, plus a subagent rate_limit error — none should taint the final unrelated error.
        yield {
          type: "rate_limit_event",
          rate_limit_info: { status: "rejected", rateLimitType: "five_hour", resetsAt: 1_798_110_000 },
          uuid: "u1",
          session_id: "s1",
        };
        yield {
          type: "rate_limit_event",
          rate_limit_info: { status: "allowed", rateLimitType: "five_hour" },
          uuid: "u2",
          session_id: "s1",
        };
        yield {
          type: "assistant",
          parent_tool_use_id: "sub-1",
          error: "rate_limit",
          message: { content: [] },
          uuid: "u3",
          session_id: "s1",
        };
        yield {
          type: "result",
          subtype: "error_during_execution",
          is_error: true,
          errors: ["fetch failed"],
          duration_ms: 10,
          total_cost_usd: 0,
        };
        break;
      }
      await done;
    })();
    return Object.assign(gen, { close: () => finish() });
  }) as any;

  await Effect.gen(function* () {
    const adapter = yield* ClaudeAdapter;
    yield* adapter.startSession({
      threadId: "t1",
      cwd: dir,
      attachmentsDirectory: dir,
      environment: {},
      mcp: { url: "http://127.0.0.1", authorization: "Bearer test" },
      onUnexpectedExit: () => Effect.void,
    });
    yield* adapter.sendTurn("t1", { text: "Keep going", files: [] });
    for (let i = 0; i < 50 && !appended.some((e) => e._tag === "TurnCompleted"); i++) {
      yield* Effect.sleep("10 millis");
    }
    const completed = appended.find((e) => e._tag === "TurnCompleted");
    expect(completed).toMatchObject({ _tag: "TurnCompleted", status: "error", error: "fetch failed" });
    expect(completed.usageLimit).toBeUndefined();
    yield* adapter.stopSession("t1");
  }).pipe(
    Effect.scoped,
    Effect.provide(
      ClaudeAdapter.layerWith(fakeQuery).pipe(
        Layer.provide(
          Layer.mock(EventStore, {
            append: (event) =>
              Effect.sync(() => {
                appended.push(event);
                return appended.length;
              }),
            workspace: Effect.succeed(emptyWorkspace),
          }),
        ),
      ),
    ),
    Effect.runPromise,
  );
});
