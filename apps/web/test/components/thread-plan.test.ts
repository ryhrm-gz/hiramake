import { expect, test } from "bun:test";
import { Effect, Layer } from "effect";
import { Component } from "effect/ui";
import { HtmlLocator, HtmlPlay, HtmlScene } from "effect/ui/html/testing";
import { Locator, TestHost } from "effect/ui/testing";
import { MarkShown } from "../../src/components/kit/lib/MarkShown";
import { CARD } from "../../src/components/thread/lib/MoveCards";
import { ShowStep } from "../../src/components/thread/lib/ShowStep";
import { ThreadPanelNoDeps } from "../../src/components/thread/ThreadPanel";
import { ThreadPlan, ThreadPlanEvents, ThreadPlanMessage } from "../../src/components/thread/ThreadPlan";
import { threadCommandsLayer } from "../../src/fixtures/commands";
import { gitLayer, makeGitStatus } from "../../src/fixtures/git";
import { liveThreadsLayer } from "../../src/fixtures/live";
import { claudeProps, FIXTURE_CWD, makeThread, toolCall } from "../../src/fixtures/workspace";
import { childProps, threadPanelScene } from "./lib/scene";

const plan = HtmlLocator.role("region", { name: "Plan" });
const header = HtmlLocator.role("button", { name: /Working through plan/ });

const todos = (...statuses: ReadonlyArray<string>) =>
  toolCall("TodoWrite", {
    todos: ["Read", "Write", "Test"].map((content, index) => ({ content, status: statuses[index] })),
  });
const steps = todos("completed", "in_progress", "pending");
const done = todos("completed", "completed", "completed");

const planScene = (activeTurnId: string) => HtmlScene.make(ThreadPlan, { threadId: "t1", activeTurnId, open: true });

/** The plan's card is there, with what runs in it for as long as its steps are shown. */
const expectCard = (s: Effect.Success<ReturnType<typeof planScene>>, step: number) =>
  s
    .expectMount(Locator.testId("plan-progress"), MarkShown())
    .expectMount(Locator.testId("plan-steps"), MarkShown())
    .expectMount(ShowStep({ index: step }));

test("the plan of the running turn is shown with how far each step is, until it is folded", () =>
  Effect.gen(function* () {
    const component = ThreadPlan.pipe(Component.provide(liveThreadsLayer(() => [steps])));
    const props = { threadId: "t1", activeTurnId: "turn-1", open: true };
    const p = yield* HtmlPlay.make(component, props);
    yield* p.expect(header).toHaveText("Working through plan1/3");
    yield* p.expect(header).toHaveAttribute("aria-expanded", "true");
    yield* p.expect(HtmlLocator.role("list")).toHaveText("DoneReadIn progressWritePendingTest");

    const folded = yield* HtmlPlay.make(component, { ...props, open: false });
    yield* folded.expect(header).toHaveAttribute("aria-expanded", "false");
    yield* folded.expect(HtmlLocator.role("list")).toBeAbsent();
  }).pipe(Effect.scoped, Effect.provide(TestHost.layer()), Effect.runPromise));

test("ThreadPlan shows nothing without a plan, or once its turn is over", () => {
  Effect.gen(function* () {
    const props = { threadId: "t1", activeTurnId: "turn-1", open: true };
    const s = yield* planScene("turn-1");
    s.expect(plan).toBeAbsent().loaded("items", []).expect(plan).toBeAbsent();
    s.loaded("items", [steps]).expect(plan).toExist();
    expectCard(s, 1);
    s.props({ ...props, activeTurnId: null })
      .expect(plan)
      .toBeAbsent();
  }).pipe(Effect.scoped, Effect.runSync);
});

test("a plan stays for a moment once its last step is done, and one that was done before it was shown never comes", () => {
  Effect.gen(function* () {
    const s = yield* planScene("turn-1");
    s.loaded("items", [done]).expect(plan).toBeAbsent();

    s.loaded("items", [steps]).expect(plan).toExist();
    expectCard(s, 1);
    s.subscription("loaded", ThreadPlanMessage.LoadedThread())
      .subscription("showed", ThreadPlanMessage.ShowedPlan())
      .loaded("items", [done])
      .expect(header)
      .toHaveText("Working through plan3/3")
      .subscription("left", ThreadPlanMessage.LeftPlan())
      .expect(plan)
      .toBeAbsent();
  }).pipe(Effect.scoped, Effect.runSync);
});

test("a plan that comes with the thread is just there, and only a later one moves in", () => {
  const moves = (s: Effect.Success<ReturnType<typeof planScene>>) =>
    s.all(Locator.testId("plan-card")).map(({ attrs }) => attrs?.[CARD] === "");
  Effect.gen(function* () {
    const opened = yield* planScene("turn-1");
    opened.loaded("items", [steps]);
    expect(moves(opened)).toEqual([false]);
    expectCard(opened, 1);
    // It moves out like any other.
    opened.subscription("loaded", ThreadPlanMessage.LoadedThread());
    expect(moves(opened)).toEqual([true]);

    const running = yield* planScene("turn-1");
    running.loaded("items", []).subscription("loaded", ThreadPlanMessage.LoadedThread());
    running.loaded("items", [steps]);
    expect(moves(running)).toEqual([true]);
    expectCard(running, 1);
  }).pipe(Effect.scoped, Effect.runSync);
});

test("ThreadPanel keeps the plan folded once the user has folded it", () => {
  const thread = makeThread({ status: "running", activeTurnId: "turn-1" });
  Effect.gen(function* () {
    const s = yield* threadPanelScene({ thread, connected: true, ...claudeProps });
    const props = { threadId: "t1", activeTurnId: "turn-1", open: true };
    expect(childProps(s, ThreadPlan, "plan")).toEqual(props);
    s.childEmit(ThreadPlan, "plan", ThreadPlanEvents.Toggled({ open: false }));
    expect(childProps(s, ThreadPlan, "plan")).toEqual({ ...props, open: false });
  }).pipe(Effect.scoped, Effect.runSync);
});

test("a press on the plan's header folds its steps", () =>
  Effect.gen(function* () {
    const layer = Layer.mergeAll(
      threadCommandsLayer,
      liveThreadsLayer(() => [steps]),
      gitLayer({ status: makeGitStatus(FIXTURE_CWD) }),
    );
    const thread = makeThread({ status: "running", activeTurnId: "turn-1" });
    const p = yield* HtmlPlay.make(ThreadPanelNoDeps.pipe(Component.provide(layer)), {
      thread,
      connected: true,
      ...claudeProps,
    });
    yield* p.click(header);
    yield* p.expect(header).toHaveAttribute("aria-expanded", "false");
    yield* p.click(header);
    yield* p.expect(header).toHaveAttribute("aria-expanded", "true");
  }).pipe(Effect.scoped, Effect.provide(TestHost.layer()), Effect.runPromise));
