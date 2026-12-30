import { expect, test } from "bun:test";
import { Effect, Layer } from "effect";
import { TestClock } from "effect/testing";
import { type AppEvent, type ThreadState, type UsageNote, usageWindowFor, type UsageWindow } from "@hiramake/protocol";
import * as Database from "../src/store/Database";
import { ProviderService } from "../src/providers/ProviderService";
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
