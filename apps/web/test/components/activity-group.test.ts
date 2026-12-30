import { expect, test } from "bun:test";
import { Effect } from "effect";
import { HtmlCommand } from "effect/ui/html";
import { HtmlLocator, HtmlScene } from "effect/ui/html/testing";
import { Collapsible } from "effect/ui/kit";
import { Locator } from "effect/ui/testing";
import { ActivityGroup, ActivityGroupMessage } from "../../src/components/thread/ActivityGroup";
import { StepText } from "../../src/components/thread/StepText";
import { TimelineList } from "../../src/components/thread/Timeline";
import { TimelineItemView } from "../../src/components/thread/TimelineItem";
import { KeepAtEnd } from "../../src/components/thread/lib/KeepAtEnd";
import { at, thinking, toolCall, userMessage } from "../../src/fixtures/workspace";
import { childProps, hasChild, pressedFold } from "./lib/scene";

const fold = Locator.testId("activity");
const leaving = Locator.text("Running $ bun test");
const thought = thinking("Let me look", { at: at(5) });
const command = toolCall("Bash", { command: "bun test" }, { status: "running", at: at(6) });
const done = { ...command, status: "error" as const, output: "1 fail", at: at(65) };
const props = { startedAt: at(3), active: true, provider: "claude", cwd: "/repo" } as const;

test("an activity is a line until it is opened: the step it is on, then what was done in all", () => {
  Effect.gen(function* () {
    const s = yield* HtmlScene.make(ActivityGroup, { ...props, items: [thought, command] });
    expect(childProps(s, StepText, "step")).toEqual({ text: "Running $ bun test" });
    expect(hasChild(s, TimelineItemView)).toBe(false);

    s.props({ ...props, items: [thought, done], active: false })
      .expect(leaving)
      .toExist()
      .subscription("reveal", ActivityGroupMessage.FinishedReveal())
      .expect(leaving)
      .toBeAbsent()
      .expect(fold)
      .toHaveText("Ran 1 command1m 2s1 failed");

    s.childEmit(Collapsible, pressedFold(true));
    expect(hasChild(s, TimelineItemView, thought.id)).toBe(true);
    expect(hasChild(s, TimelineItemView, done.id)).toBe(true);
  }).pipe(Effect.scoped, Effect.runSync);
});

test("an open activity stays open as it grows, and leaves out thoughts without text", () => {
  Effect.gen(function* () {
    const withheld = thinking("");
    const s = yield* HtmlScene.make(ActivityGroup, { ...props, items: [thought, withheld] });
    s.childEmit(Collapsible, pressedFold(true)).props({ ...props, items: [thought, withheld, command] });
    expect(hasChild(s, TimelineItemView, command.id)).toBe(true);
    expect(hasChild(s, TimelineItemView, withheld.id)).toBe(false);
    s.expect(fold).toHaveText(/^Ran 1 command/);
  }).pipe(Effect.scoped, Effect.runSync);
});

test("an open activity's line has no step for its totals to take the place of", () => {
  Effect.gen(function* () {
    const s = yield* HtmlScene.make(ActivityGroup, { ...props, items: [thought, command] });
    s.childEmit(Collapsible, pressedFold(true))
      .props({ ...props, items: [thought, done], active: false })
      .expect(leaving)
      .toBeAbsent();
  }).pipe(Effect.scoped, Effect.runSync);
});

test("the button at an activity's end closes it and goes back to its line", () => {
  Effect.gen(function* () {
    const s = yield* HtmlScene.make(ActivityGroup, { ...props, items: [thought, done], active: false });
    s.childEmit(Collapsible, pressedFold(true))
      .click(HtmlLocator.role("button", { name: "Collapse" }))
      .expectExact(HtmlCommand.Focus)
      .resolve(HtmlCommand.Focus, { found: true });
    expect(hasChild(s, TimelineItemView)).toBe(false);
  }).pipe(Effect.scoped, Effect.runSync);
});

test("TimelineList folds activity into one entry, and stays where it is as it grows", () => {
  Effect.gen(function* () {
    const list = {
      provider: "claude",
      cwd: "/repo",
      mentionable: [],
      activeTurnId: "turn-1",
      steps: {},
      shown: true,
    } as const;
    const ask = userMessage("go", { at: at(3) });
    const s = yield* HtmlScene.make(TimelineList, { ...list, items: [ask] });
    s.expectMount(KeepAtEnd({ returns: 0 }))
      .props({ ...list, items: [ask, thought] })
      .props({ ...list, items: [ask, thought, command] })
      .expectMount(KeepAtEnd({ returns: 0 }));
    expect(childProps(s, ActivityGroup, thought.id)).toEqual({ ...props, items: [thought, command] });
    s.props({ ...list, items: [ask, thought, done], activeTurnId: null });
    expect(childProps(s, ActivityGroup, thought.id).active).toBe(false);
  }).pipe(Effect.scoped, Effect.runSync);
});
