import { afterAll, expect, test } from "bun:test";
import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { BunServices } from "@effect/platform-bun";
import { Effect, Layer, Queue, Stream } from "effect";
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
  expect(error.message).toContain("形式が変わった");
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
  expect(await message(antigravityUsageWindows({ exitCode: 0, stdout: "hello", stderr: "" }))).toContain("形式");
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
    }).pipe(Effect.provide(layer));
  }).pipe(Effect.scoped, Effect.provide(TestClock.layer()), Effect.runPromise);
});
