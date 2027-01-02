import { expect, test } from "bun:test";
import { Effect } from "effect";
import type { Component } from "effect/ui";
import { HtmlCommand } from "effect/ui/html";
import { HtmlLocator, HtmlScene } from "effect/ui/html/testing";
import { Collapsible } from "effect/ui/kit";
import { Locator } from "effect/ui/testing";
import { MarkShown } from "../../src/components/kit/lib/MarkShown";
import { ActivityGroup, ActivityGroupEvents, ActivityGroupMessage } from "../../src/components/thread/ActivityGroup";
import { StepText } from "../../src/components/thread/StepText";
import { TimelineList } from "../../src/components/thread/Timeline";
import { TimelineItemEvents, TimelineItemView } from "../../src/components/thread/TimelineItem";
import { KeepAtEnd } from "../../src/components/thread/lib/KeepAtEnd";
import { assistantMessage, at, thinking, toolCall, turnSummary, userMessage } from "../../src/fixtures/workspace";
import { childProps, hasChild, pressedFold } from "./lib/scene";

const fold = Locator.testId("activity");
const leaving = Locator.text("Running $ bun test");
const thought = thinking("Let me look", { at: at(5) });
const command = toolCall("Bash", { command: "bun test" }, { status: "running", at: at(6) });
const done = { ...command, status: "error" as const, output: "1 fail", at: at(65) };
const props = { startedAt: at(3), active: true, provider: "claude", cwd: "/repo", files: [] } as const;

/** An activity that the agent is at work in, whose notes are marked all along. */
const atWork = (props: Component.Props<typeof ActivityGroup>) =>
  Effect.map(HtmlScene.make(ActivityGroup, props), (s) => s.expectMount(MarkShown()));

test("an activity is a line until it is opened: the step it is on, then what was done in all", () => {
  Effect.gen(function* () {
    const s = yield* atWork({ ...props, items: [thought, command] });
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
    const s = yield* atWork({ ...props, items: [thought, withheld] });
    s.childEmit(Collapsible, pressedFold(true)).props({ ...props, items: [thought, withheld, command] });
    expect(hasChild(s, TimelineItemView, command.id)).toBe(true);
    expect(hasChild(s, TimelineItemView, withheld.id)).toBe(false);
    s.expect(fold).toHaveText(/^Ran 1 command/);
  }).pipe(Effect.scoped, Effect.runSync);
});

test("an open activity's line has no step for its totals to take the place of", () => {
  Effect.gen(function* () {
    const s = yield* atWork({ ...props, items: [thought, command] });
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

const notes = [1, 2, 3, 4, 5].map((n) => assistantMessage(`Note ${n}.`, { id: `note-${n}`, at: at(6) }));

test("the last notes go by above the line while the agent is at work, and are gone once it is done", () => {
  Effect.gen(function* () {
    const s = yield* atWork({ ...props, items: [...notes.slice(0, 2), command] });
    const drawn = () => notes.filter(({ id }) => hasChild(s, TimelineItemView, `recent:${id}`)).map(({ id }) => id);
    const leavingNotes = Locator.attr("inert");
    expect(drawn()).toEqual(["note-1", "note-2"]);
    expect(childProps(s, TimelineItemView, "recent:note-1").note).toBe(true);
    s.expect(leavingNotes).toBeAbsent();

    // The one before the last three is there for as long as it takes to go.
    s.props({ ...props, items: [...notes, command] })
      .expect(leavingNotes)
      .toHaveCount(1);
    expect(drawn()).toEqual(["note-2", "note-3", "note-4", "note-5"]);

    s.props({ ...props, items: [...notes, done], active: false })
      .expect(leavingNotes)
      .toHaveCount(4)
      .subscription("reveal", ActivityGroupMessage.FinishedReveal())
      .expect(Locator.testId("recent-notes"))
      .toBeAbsent();
  }).pipe(Effect.scoped, Effect.runSync);
});

test("an open activity has all notes among its steps, and none above its line", () => {
  Effect.gen(function* () {
    const s = yield* atWork({ ...props, items: [...notes, command] });
    s.childEmit(Collapsible, pressedFold(true)).expect(Locator.attr("inert")).toHaveCount(4);
    expect(notes.map(({ id }) => childProps(s, TimelineItemView, id).note)).toEqual(notes.map(() => true));
  }).pipe(Effect.scoped, Effect.runSync);
});

test("a file that a note names can be opened", () => {
  const reference = { text: "a.ts", file: "a.ts", lines: null };
  Effect.gen(function* () {
    const s = yield* atWork({ ...props, files: [reference], items: [notes[0]!, command] });
    s.childEmit(TimelineItemView, "recent:note-1", TimelineItemEvents.OpenedFile({ reference })).emitted(
      ActivityGroupEvents.OpenedFile({ reference }),
    );
  }).pipe(Effect.scoped, Effect.runSync);
});

test("a note is drawn again for its own files only", () => {
  const [a, b] = ["a.ts", "b.ts"].map((file) => ({ text: file, file, lines: null }));
  const named = [assistantMessage("See `a.ts`.", { id: "a" }), assistantMessage("And `b.ts`.", { id: "b" })];
  Effect.gen(function* () {
    const s = yield* atWork({ ...props, files: [a!, b!], items: [...named, command] });
    expect(["a", "b"].map((id) => childProps(s, TimelineItemView, `recent:${id}`).files)).toEqual([[a!], [b!]]);
  }).pipe(Effect.scoped, Effect.runSync);
});

test("a brief reply is a note until its turn is over, and then at once in its place", () => {
  const list = { provider: "claude", cwd: "/repo", mentionable: [], steps: {}, shown: true } as const;
  const [ask, reply] = [userMessage("go", { at: at(3) }), assistantMessage("All good.", { id: "reply" })];
  Effect.gen(function* () {
    const s = yield* HtmlScene.make(TimelineList, { ...list, items: [ask, done, reply], activeTurnId: "turn-1" });
    s.expectMount(KeepAtEnd({ returns: 0 }));
    expect(childProps(s, ActivityGroup, done.id).items).toEqual([done, reply]);
    const summary = turnSummary();
    s.props({ ...list, items: [ask, done, reply, summary], activeTurnId: null });
    expect(childProps(s, ActivityGroup, done.id).items).toEqual([done]);
    expect(childProps(s, TimelineItemView, "reply").summary).toEqual(summary);

    const inPlace = Locator.attr("data-in-place");
    const drawn = yield* HtmlScene.make(TimelineItemView, childProps(s, TimelineItemView, "reply"));
    drawn.expect(inPlace).toExist();

    // A turn that was stopped gives it no summary.
    s.props({ ...list, items: [ask, done, reply], activeTurnId: null });
    const stopped = childProps(s, TimelineItemView, "reply");
    expect(stopped.summary).toBeUndefined();
    (yield* HtmlScene.make(TimelineItemView, stopped)).expect(inPlace).toExist();
    const long = { ...stopped, item: assistantMessage("One.\n\nTwo.", { id: "long" }) };
    (yield* HtmlScene.make(TimelineItemView, long)).expect(inPlace).toBeAbsent();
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
