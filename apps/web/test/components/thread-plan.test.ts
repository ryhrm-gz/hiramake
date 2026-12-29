import { expect, test } from "bun:test";
import { Effect, Layer } from "effect";
import { Component } from "effect/ui";
import { HtmlLocator, HtmlPlay, HtmlScene } from "effect/ui/html/testing";
import { TestHost } from "effect/ui/testing";
import { ShowStep } from "../../src/components/thread/lib/ShowStep";
import { ThreadPanelNoDeps } from "../../src/components/thread/ThreadPanel";
import { ThreadPlan, ThreadPlanEvents } from "../../src/components/thread/ThreadPlan";
import { threadCommandsLayer } from "../../src/fixtures/commands";
import { gitLayer, makeGitStatus } from "../../src/fixtures/git";
import { liveThreadsLayer } from "../../src/fixtures/live";
import { claudeProps, FIXTURE_CWD, makeThread, toolCall } from "../../src/fixtures/workspace";
import { childProps, threadPanelScene } from "./lib/scene";

const plan = HtmlLocator.role("region", { name: "Plan" });
const header = HtmlLocator.role("button", { name: /Working through plan/ });

const steps = toolCall("TodoWrite", {
  todos: [
    { content: "Read", status: "completed" },
    { content: "Write", status: "in_progress" },
    { content: "Test", status: "pending" },
  ],
});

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
    const s = yield* HtmlScene.make(ThreadPlan, props);
    s.expect(plan).toBeAbsent().loaded("items", []).expect(plan).toBeAbsent();
    s.loaded("items", [steps])
      .expectMount(ShowStep({ index: 1 }))
      .expect(plan)
      .toExist();
    s.props({ ...props, activeTurnId: null })
      .expect(plan)
      .toBeAbsent();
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
