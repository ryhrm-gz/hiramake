import { expect, test } from "bun:test";
import { Effect, Layer } from "effect";
import { TestClock } from "effect/testing";
import { type AppEvent, type ThreadState, type UsageNote, usageWindowFor, type UsageWindow } from "@hiramake/protocol";
import * as Database from "../src/store/Database";
import { ProviderService } from "../src/providers/ProviderService";
import {
  claudeRateLimitWindow,
  exhaustedWindowFor,
  looksLikeUsageLimitError,
  parseResetTimestampFromError,
  unixTimestampIso,
} from "../src/providers/usageLimit";
import { UsageService } from "../src/providers/UsageService";
import { UsageStops } from "../src/providers/UsageStops";
import { EventStore } from "../src/store/EventStore";

const window = (usedPercent: number, given: Partial<UsageWindow> = {}): UsageWindow => ({
  kind: "fiveHour",
  models: null,
  usedPercent,
  resetsAt: null,
  ...given,
});

test("a limit of some models counts for those only, and the tightest of several does", () => {
  const all = window(20, { kind: "weekly" });
  const opus = window(60, { kind: "weekly", models: "Opus" });
  const others = window(90, { kind: "weekly", models: "Claude and GPT" });
  const gemini = window(30, { kind: "weekly", models: "Gemini" });
  const weekly = (windows: ReadonlyArray<UsageWindow>, model: string | null) =>
    usageWindowFor(windows, "weekly", model);
  expect(weekly([all, opus], "claude-opus-5-5")).toBe(opus);
  expect(weekly([all, opus], "claude-sonnet-5")).toBe(all);
  expect(weekly([gemini, others], "gemini-4-neon")).toBe(gemini);
  // Of a model that none is known to be for, it could be any.
  expect(weekly([gemini, others], null)).toBe(others);
  expect(usageWindowFor([all], "fiveHour", null)).toBeUndefined();
});

const running = (threadId: string, delegatedBy?: string): ReadonlyArray<AppEvent> => [
  {
    _tag: "ThreadStarted",
    threadId,
    repositoryId: "p",
    provider: "claude",
    cwd: "/code",
    ...(delegatedBy === undefined ? {} : { delegatedBy }),
  },
  { _tag: "TurnStarted", threadId, turnId: `${threadId}-1`, text: "Fix it" },
];
const ends = (threadId: string, turnId = `${threadId}-1`): AppEvent => ({
  _tag: "TurnCompleted",
  threadId,
  turnId,
  status: "completed",
});

/** The stops of a store with a running thread `t`, whose agents do nothing but take what they are told. */
const run = (
  body: (given: {
    readonly told: ReadonlyArray<readonly [string, UsageNote | undefined]>;
    readonly interrupted: ReadonlyArray<string>;
    readonly plan: { windows: ReadonlyArray<UsageWindow> };
    readonly stops: UsageStops["Service"];
    readonly append: (...events: ReadonlyArray<AppEvent>) => Effect.Effect<void>;
    readonly thread: Effect.Effect<ThreadState>;
  }) => Effect.Effect<void, unknown>,
) => {
  const told: Array<readonly [string, UsageNote | undefined]> = [];
  const interrupted: Array<string> = [];
  const plan = { windows: [window(50)] as ReadonlyArray<UsageWindow> };
  const providers = Layer.effect(
    ProviderService,
    Effect.map(EventStore, (store) =>
      ProviderService.of({
        steerTurn: (threadId: string, { text, usage }: { readonly text: string; readonly usage?: UsageNote }) =>
          Effect.gen(function* () {
            told.push([threadId, usage]);
            const turnId = (yield* store.workspace).threads.get(threadId)!.activeTurnId;
            yield* store.append(
              turnId === null
                ? { _tag: "TurnStarted", threadId, turnId: `${threadId}-${told.length + 1}`, text, usage }
                : { _tag: "TurnSteered", threadId, turnId, text, usage },
            );
          }),
        interrupt: (threadId: string) =>
          Effect.gen(function* () {
            interrupted.push(threadId);
            const turnId = (yield* store.workspace).threads.get(threadId)!.activeTurnId!;
            yield* store.append({ _tag: "TurnCompleted", threadId, turnId, status: "interrupted" });
          }),
      } as unknown as ProviderService["Service"]),
    ),
  );
  const usage = Layer.mock(UsageService, {
    read: () => Effect.sync(() => ({ windows: plan.windows, error: null })),
  });
  return Effect.gen(function* () {
    const store = yield* EventStore;
    const stops = yield* UsageStops;
    const append = (...events: ReadonlyArray<AppEvent>) =>
      Effect.forEach(events, (event) => store.append(event), { discard: true });
    yield* append({ _tag: "RepositoryAdded", repositoryId: "p", cwd: "/code" }, ...running("t"));
    const thread = Effect.map(store.workspace, ({ threads }) => threads.get("t")!);
    yield* body({ told, interrupted, plan, stops, append, thread });
  }).pipe(
    Effect.provide(
      UsageStops.layer.pipe(
        Layer.provideMerge(Layer.mergeAll(providers, usage)),
        Layer.provideMerge(EventStore.layer),
        Layer.provide(Database.layer(":memory:")),
      ),
    ),
    Effect.provide(TestClock.layer()),
    Effect.scoped,
    Effect.runPromise,
  );
};

const at10 = { lines: [{ window: "fiveHour", remaining: 10 }], resume: false } as const;
const reached = { _tag: "Reached", window: "fiveHour", remaining: 10, resetsAt: null } as const;

test("an agent is told once to stop when the line is reached, and its turn is ended if it goes on", () =>
  run(({ told, interrupted, plan, stops, thread }) =>
    Effect.gen(function* () {
      yield* stops.set("t", at10);
      plan.windows = [window(89), window(100, { kind: "weekly" })];
      yield* TestClock.adjust("1 minute");
      expect(told).toEqual([]);

      plan.windows = [window(90)];
      yield* TestClock.adjust("20 seconds");
      expect(told).toEqual([["t", reached]]);
      expect((yield* thread).usageStop?.reached).toMatchObject({ window: "fiveHour", remaining: 10 });

      yield* TestClock.adjust("2 minutes");
      expect(interrupted).toEqual([]);
      yield* TestClock.adjust("80 seconds");
      expect(interrupted).toEqual(["t"]);
      // The user did not do that, so it is news to them.
      expect(yield* thread).toMatchObject({ status: "idle", unread: true });

      yield* TestClock.adjust("10 minutes");
      expect([told.length, interrupted.length]).toEqual([1, 1]);
    }),
  ));

test("the delegates of an agent that stopped are stopped too", () =>
  run(({ interrupted, plan, stops, append, thread }) =>
    Effect.gen(function* () {
      yield* append(
        {
          _tag: "DelegateStarted",
          threadId: "t",
          delegate: { threadId: "d", title: "Tests", provider: "claude", model: null },
        },
        ...running("d", "t"),
      );
      expect((yield* thread).delegates).toEqual(["d"]);
      yield* stops.set("t", at10);
      plan.windows = [window(95)];
      yield* TestClock.adjust("20 seconds");
      expect(interrupted).toEqual([]);
      yield* append(ends("t"));
      yield* TestClock.adjust("20 seconds");
      expect(interrupted).toContain("d");
      expect(interrupted).not.toContain("t");
    }),
  ));

test("a thread that does nothing is told nothing, and one whose stop is taken back goes on", () =>
  run(({ told, plan, stops, append, thread }) =>
    Effect.gen(function* () {
      yield* stops.set("t", at10);
      yield* append(ends("t"));
      plan.windows = [window(100)];
      yield* TestClock.adjust("5 minutes");
      expect(told).toEqual([]);
      // It holds for the next turn as well.
      yield* append({ _tag: "TurnStarted", threadId: "t", turnId: "t-2", text: "And this" });
      yield* stops.clear("t");
      yield* TestClock.adjust("5 minutes");
      expect(told).toEqual([]);
      expect((yield* thread).usageStop).toBeNull();
    }),
  ));

test("with resume an agent goes on once the window has started over, and stops at the same line again", () =>
  run(({ told, plan, stops, append, thread }) =>
    Effect.gen(function* () {
      const resetsAt = "1970-01-01T01:00:00.000Z";
      yield* stops.set("t", { ...at10, resume: true });
      plan.windows = [window(92, { resetsAt })];
      yield* TestClock.adjust("20 seconds");
      yield* append(ends("t"));
      yield* TestClock.adjust("50 minutes");
      expect(told).toEqual([["t", { ...reached, resetsAt }]]);
      // Over, but the agent does not tell of the new window yet.
      yield* TestClock.adjust("10 minutes");
      expect(told.length).toBe(1);
      plan.windows = [window(0)];
      yield* TestClock.adjust("20 seconds");
      expect(told.at(-1)).toEqual(["t", { _tag: "Reset", window: "fiveHour" }]);
      expect(yield* thread).toMatchObject({ status: "running", usageStop: { resume: true, reached: null } });
      plan.windows = [window(97)];
      yield* TestClock.adjust("20 seconds");
      expect(told.at(-1)).toEqual(["t", reached]);
    }),
  ));

test("without resume a stopped thread waits for the user, who can have it go on in three ways", () =>
  run(({ told, plan, stops, append, thread }) =>
    Effect.gen(function* () {
      const stopAgain = Effect.gen(function* () {
        yield* stops.set("t", at10);
        plan.windows = [window(95)];
        yield* TestClock.adjust("20 seconds");
        yield* append(ends("t", (yield* thread).activeTurnId!));
        plan.windows = [window(0)];
      });
      yield* stopAgain;
      yield* TestClock.adjust("6 hours");
      expect(told.length).toBe(1);

      yield* stops.setResume("t", true);
      yield* TestClock.adjust("20 seconds");
      expect(told.at(-1)?.[1]?._tag).toBe("Reset");

      yield* stopAgain;
      yield* stops.continueNow("t");
      expect(told.at(-1)?.[1]?._tag).toBe("Continued");
      expect((yield* thread).usageStop).toBeNull();

      yield* stopAgain;
      // A message of another agent is not the user's word.
      yield* append(
        { _tag: "TurnStarted", threadId: "t", turnId: "t-8", text: "Hi", fromThread: "other" },
        ends("t", "t-8"),
      );
      expect((yield* thread).usageStop?.reached).not.toBeNull();
      yield* append({ _tag: "TurnStarted", threadId: "t", turnId: "t-9", text: "Go on" });
      expect((yield* thread).usageStop).toBeNull();
    }),
  ));

test("of two lines that are reached at once the one that starts over last counts", () =>
  run(({ told, plan, stops }) =>
    Effect.gen(function* () {
      yield* stops.set("t", { ...at10, lines: [...at10.lines, { window: "weekly", remaining: 20 }] });
      const resetsAt = "1970-01-05T00:00:00.000Z";
      plan.windows = [window(95, { resetsAt: "1970-01-01T03:00:00.000Z" }), window(80, { kind: "weekly", resetsAt })];
      yield* TestClock.adjust("20 seconds");
      expect(told).toEqual([["t", { _tag: "Reached", window: "weekly", remaining: 20, resetsAt }]]);
    }),
  ));

test("a turn that hits a hard usage limit stops the thread and resumes automatically when armed or enabled in settings", () =>
  run(({ told, plan, stops, append, thread }) =>
    Effect.gen(function* () {
      const resetsAt = "1970-01-01T01:00:00.000Z";
      plan.windows = [window(100, { resetsAt })];
      yield* append({
        _tag: "TurnCompleted",
        threadId: "t",
        turnId: "t-1",
        status: "error",
        error: "You've hit your limit",
        usageLimit: { window: "fiveHour", resetsAt },
      });
      // Default setting is off: stopped at 0%, not marked failed, waiting for user to arm resume.
      expect(yield* thread).toMatchObject({
        status: "idle",
        failed: false,
        unread: true,
        usageStop: {
          lines: [],
          resume: false,
          reached: { window: "fiveHour", remaining: 0, resetsAt },
        },
      });
      yield* TestClock.adjust("2 hours");
      plan.windows = [window(0)];
      yield* TestClock.adjust("20 seconds");
      expect(told).toEqual([]);

      // Enabling resume after the reset triggers resume immediately; usageStop clears once the resumed turn finishes.
      yield* stops.setResume("t", true);
      yield* TestClock.adjust("1 second");
      expect(told).toEqual([["t", { _tag: "Reset", window: "fiveHour" }]]);
      expect(yield* thread).toMatchObject({ status: "running", usageStop: { lines: [], resume: true, reached: null } });
      yield* append(ends("t", (yield* thread).activeTurnId!));
      expect((yield* thread).usageStop).toBeNull();
    }),
  ));

test("autoResumeOnUsageReset arms hard-limit stops automatically and waits for reset", () =>
  run(({ told, plan, append, thread }) =>
    Effect.gen(function* () {
      yield* append({ _tag: "SettingsUpdated", autoResumeOnUsageReset: true });
      const resetsAt = "1970-01-01T01:00:00.000Z";
      plan.windows = [window(100, { resetsAt })];
      yield* append({
        _tag: "TurnCompleted",
        threadId: "t",
        turnId: "t-1",
        status: "error",
        error: "You've hit your limit",
        usageLimit: { window: "fiveHour", resetsAt },
      });
      expect((yield* thread).usageStop).toMatchObject({
        lines: [],
        resume: true,
        reached: { window: "fiveHour", remaining: 0, resetsAt },
      });

      yield* TestClock.adjust("50 minutes");
      expect(told).toEqual([]);
      // Reset timestamp passed, but provider still reports 100% used.
      yield* TestClock.adjust("10 minutes");
      expect(told).toEqual([]);
      // Window cleared -> resumes automatically and clears usageStop when the turn completes.
      plan.windows = [window(0)];
      yield* TestClock.adjust("20 seconds");
      expect(told).toEqual([["t", { _tag: "Reset", window: "fiveHour" }]]);
      expect(yield* thread).toMatchObject({ status: "running", usageStop: { lines: [], resume: true, reached: null } });
      yield* append(ends("t", (yield* thread).activeTurnId!));
      expect((yield* thread).usageStop).toBeNull();
    }),
  ));

test("a hard-limit stop without usage windows retries with backoff and never spin-loops", () =>
  run(({ told, plan, append, thread }) =>
    Effect.gen(function* () {
      yield* append({ _tag: "SettingsUpdated", autoResumeOnUsageReset: true });
      // Even when windows report < 100% with resetsAt: null, cooldown + exponential backoff prevents spin-loops.
      plan.windows = [window(60)];
      yield* append({
        _tag: "TurnCompleted",
        threadId: "t",
        turnId: "t-1",
        status: "error",
        error: "You've hit your limit",
        usageLimit: { window: null, resetsAt: null },
      });
      yield* TestClock.adjust("40 seconds");
      expect(told).toEqual([]);
      // First retry after 1 minute.
      yield* TestClock.adjust("20 seconds");
      expect(told).toEqual([["t", { _tag: "Reset", window: null }]]);
      // Immediately rejected again -> must wait 2 minutes before second retry.
      yield* append({
        _tag: "TurnCompleted",
        threadId: "t",
        turnId: (yield* thread).activeTurnId!,
        status: "error",
        error: "You've hit your limit",
        usageLimit: { window: null, resetsAt: null },
      });
      yield* TestClock.adjust("100 seconds");
      expect(told).toHaveLength(1);
      yield* TestClock.adjust("20 seconds");
      expect(told).toHaveLength(2);
      // Succeeds -> usageStop cleared.
      yield* append(ends("t", (yield* thread).activeTurnId!));
      expect((yield* thread).usageStop).toBeNull();
    }),
  ));

test("a manual resume-on-reset survives an immediate repeat rejection and backs off", () =>
  run(({ told, plan, stops, append, thread }) =>
    Effect.gen(function* () {
      const resetsAt = "1970-01-01T00:05:00.000Z";
      plan.windows = [];
      yield* append({
        _tag: "TurnCompleted",
        threadId: "t",
        turnId: "t-1",
        status: "error",
        error: `You've hit your limit until ${resetsAt}`,
        usageLimit: { window: null, resetsAt },
      });
      yield* stops.setResume("t", true);
      yield* TestClock.adjust("4 minutes");
      expect(told).toEqual([]);
      yield* TestClock.adjust("1 minute");
      expect(told).toEqual([["t", { _tag: "Reset", window: null }]]);

      // Rejected again right at reset -> manual resume: true is preserved!
      yield* append({
        _tag: "TurnCompleted",
        threadId: "t",
        turnId: (yield* thread).activeTurnId!,
        status: "error",
        error: "You've hit your limit",
        usageLimit: { window: null, resetsAt },
      });
      expect((yield* thread).usageStop?.resume).toBe(true);
      // Must wait backoff (2 minutes for retries=1 with past resetsAt) before retrying.
      yield* TestClock.adjust("100 seconds");
      expect(told).toHaveLength(1);
      yield* TestClock.adjust("20 seconds");
      expect(told).toHaveLength(2);
    }),
  ));

test("a hard-limit stop enriches missing window/resetsAt even when auto-resume is off", () =>
  run(({ told, plan, append, thread }) =>
    Effect.gen(function* () {
      const resetsAt = "1970-01-01T02:00:00.000Z";
      plan.windows = [window(100, { resetsAt })];
      yield* append({
        _tag: "TurnCompleted",
        threadId: "t",
        turnId: "t-1",
        status: "error",
        error: "You've hit your limit",
        usageLimit: { window: null, resetsAt: null },
      });
      yield* TestClock.adjust("1 second");
      expect(told).toEqual([]);
      expect((yield* thread).usageStop).toMatchObject({
        lines: [],
        resume: false,
        reached: { window: "fiveHour", remaining: 0, resetsAt },
      });
    }),
  ));

test("hard-limit stops do not interrupt running delegates and never auto-resume delegates", () =>
  run(({ told, interrupted, plan, append, thread }) =>
    Effect.gen(function* () {
      yield* append(
        { _tag: "SettingsUpdated", autoResumeOnUsageReset: true },
        {
          _tag: "DelegateStarted",
          threadId: "t",
          delegate: { threadId: "d", title: "Review", provider: "antigravity", model: null },
        },
        ...running("d", "t"),
      );
      const resetsAt = "1970-01-01T01:00:00.000Z";
      plan.windows = [window(100, { resetsAt })];
      // Parent hits a hard limit -> delegate on another provider must keep running.
      yield* append({
        _tag: "TurnCompleted",
        threadId: "t",
        turnId: "t-1",
        status: "error",
        error: "You've hit your limit",
        usageLimit: { window: "fiveHour", resetsAt },
      });
      yield* TestClock.adjust("5 minutes");
      expect(interrupted).toEqual([]);

      // Delegate hits a hard limit -> marked failed, no usageStop, never auto-resumes.
      yield* append({
        _tag: "TurnCompleted",
        threadId: "d",
        turnId: "d-1",
        status: "error",
        error: "RESOURCE_EXHAUSTED",
        usageLimit: { window: "fiveHour", resetsAt },
      });
      yield* append({ _tag: "DelegateEnded", threadId: "t", delegateId: "d", status: "error" });
      plan.windows = [window(0)];
      yield* TestClock.adjust("60 minutes");
      // Parent resumes, delegate does not.
      expect(told).toEqual([["t", { _tag: "Reset", window: "fiveHour" }]]);
      expect((yield* thread).status).toBe("running");
    }),
  ));

test("continuing after a hard limit preserves unrelated proactive stop-at lines", () =>
  run(({ stops, append, thread }) =>
    Effect.gen(function* () {
      const weekly = { lines: [{ window: "weekly" as const, remaining: 20 }], resume: false };
      yield* stops.set("t", weekly);
      yield* append({
        _tag: "TurnCompleted",
        threadId: "t",
        turnId: "t-1",
        status: "error",
        error: "You've hit your limit",
        usageLimit: { window: "fiveHour", resetsAt: null },
      });
      expect((yield* thread).usageStop).toMatchObject({
        lines: weekly.lines,
        reached: { window: "fiveHour", remaining: 0 },
      });
      // User writes a message -> clears reached but keeps weekly stop-at line.
      yield* append({ _tag: "TurnStarted", threadId: "t", turnId: "t-2", text: "Continue" });
      expect((yield* thread).usageStop).toEqual({ lines: weekly.lines, resume: false, reached: null });

      // Same for continueNow.
      yield* append({
        _tag: "TurnCompleted",
        threadId: "t",
        turnId: "t-2",
        status: "error",
        error: "You've hit your limit",
        usageLimit: { window: "fiveHour", resetsAt: null },
      });
      yield* stops.continueNow("t");
      expect((yield* thread).usageStop).toEqual({ lines: weekly.lines, resume: false, reached: null });
    }),
  ));

test("a hard-limit stop on a thread with proactive stop-at preserves the proactive line after reset", () =>
  run(({ told, plan, stops, append, thread }) =>
    Effect.gen(function* () {
      yield* append({ _tag: "SettingsUpdated", autoResumeOnUsageReset: true });
      yield* stops.set("t", at10);
      const resetsAt = "1970-01-01T01:00:00.000Z";
      plan.windows = [window(100, { resetsAt })];
      yield* append({
        _tag: "TurnCompleted",
        threadId: "t",
        turnId: "t-1",
        status: "error",
        error: "You've hit your limit",
        usageLimit: { window: "fiveHour", resetsAt },
      });
      expect((yield* thread).usageStop).toMatchObject({
        lines: at10.lines,
        resume: true,
        reached: { window: "fiveHour", remaining: 0, resetsAt },
      });
      plan.windows = [window(0)];
      yield* TestClock.adjust("61 minutes");
      expect(told).toEqual([["t", { _tag: "Reset", window: "fiveHour" }]]);
      expect((yield* thread).usageStop).toEqual({ lines: at10.lines, resume: true, reached: null });
    }),
  ));

test("usageLimit helpers classify rate limits, future timestamps, and exhausted windows", () => {
  expect(claudeRateLimitWindow("five_hour")).toBe("fiveHour");
  expect(claudeRateLimitWindow("seven_day")).toBe("weekly");
  expect(claudeRateLimitWindow("seven_day_opus")).toBe("weekly");
  expect(claudeRateLimitWindow("overage")).toBeNull();

  expect(unixTimestampIso(1_798_110_000)).toBe("2026-12-24T11:00:00.000Z");
  expect(unixTimestampIso(1_798_110_000_000)).toBe("2026-12-24T11:00:00.000Z");
  expect(unixTimestampIso(undefined)).toBeNull();

  expect(looksLikeUsageLimitError("You've hit your limit · resets 5pm")).toBe(true);
  expect(looksLikeUsageLimitError("You've hit your Opus limit")).toBe(true);
  expect(looksLikeUsageLimitError("You’ve reached your 5-hour limit")).toBe(true);
  expect(looksLikeUsageLimitError("You're out of extra usage")).toBe(true);
  expect(looksLikeUsageLimitError("RESOURCE_EXHAUSTED: model quota exceeded")).toBe(true);
  expect(looksLikeUsageLimitError("Disk quota exceeded")).toBe(false);
  expect(looksLikeUsageLimitError("gh: API rate limit exceeded")).toBe(false);
  expect(looksLikeUsageLimitError("Rate limit exceeded (requests per minute)")).toBe(false);
  expect(looksLikeUsageLimitError("Your org is out of usage · contact your admin")).toBe(false);
  expect(looksLikeUsageLimitError("TypeError: undefined is not a function")).toBe(false);

  const nowMs = Date.parse("2026-12-24T10:00:00.000Z");
  expect(parseResetTimestampFromError("[2026-12-24T09:59:00Z] Resets at 2026-12-24T11:00:00Z", nowMs)).toBe(
    "2026-12-24T11:00:00.000Z",
  );
  expect(parseResetTimestampFromError("[2026-12-24T09:59:00Z] error without future reset", nowMs)).toBeNull();

  const w5 = window(100, { kind: "fiveHour", resetsAt: "2026-12-24T11:00:00.000Z" });
  const w7 = window(100, { kind: "weekly", resetsAt: "2026-12-28T00:00:00.000Z" });
  expect(exhaustedWindowFor([w5, w7], null)).toEqual({ window: "weekly", resetsAt: "2026-12-28T00:00:00.000Z" });
});
