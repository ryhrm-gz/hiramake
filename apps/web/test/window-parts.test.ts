import { beforeEach, expect, test } from "bun:test";
import { ComposerAction, ToolbarButtonsAction } from "@hiramake/protocol/window";
import { Effect, Fiber, Queue, Stream } from "effect";
import { showActivePart, showPart, WINDOW_ACTION, windowActions } from "../src/components/app/lib/windowParts";
import { setGlobal } from "./globals";

interface Posted {
  readonly part: string;
  readonly id: string;
  readonly state: unknown;
}

let posted: Array<Posted> = [];

beforeEach(() => {
  posted = [];
  const frame = { postMessage: (message: string) => posted.push(JSON.parse(message)) };
  setGlobal("webkit", { messageHandlers: { frame } });
});

/** The app passes on what the user does. */
const act = (part: string, action: unknown, id = "") =>
  Effect.sync(() => globalThis.dispatchEvent(new CustomEvent(WINDOW_ACTION, { detail: { part, id, action } })));

/** Shows the toolbar's buttons by the states offered to `states`, until `hide`, and keeps what comes back in `actions`. */
const showButtons = Effect.gen(function* () {
  const states = yield* Queue.unbounded<{ readonly state: string }>();
  const actions: Array<ToolbarButtonsAction> = [];
  const fiber = yield* showActivePart("ToolbarButtons", Stream.fromQueue(states), ToolbarButtonsAction).pipe(
    Stream.runForEach((action) => Effect.sync(() => actions.push(action))),
    Effect.forkChild({ startImmediately: true }),
  );
  return { show: (state: string) => Queue.offer(states, { state }), actions, hide: Fiber.interrupt(fiber) };
});

const settle = Effect.sleep("20 millis");

test("a part is posted by each of its states, and is gone with the mount", async () => {
  await Effect.gen(function* () {
    const buttons = yield* showButtons;
    yield* buttons.show("one");
    yield* settle;
    yield* buttons.show("two");
    yield* settle;
    yield* buttons.hide;
  }).pipe(Effect.runPromise);
  expect(posted.map(({ part, state }) => [part, state])).toEqual([
    ["ToolbarButtons", "one"],
    ["ToolbarButtons", "two"],
    ["ToolbarButtons", null],
  ]);
});

test("a part takes its own actions only, and none it does not know", async () => {
  const actions = await Effect.gen(function* () {
    const buttons = yield* showButtons;
    yield* settle;
    yield* act("Sidebar", { _tag: "Toggled" });
    yield* act("ToolbarButtons", { _tag: "Exploded" });
    yield* act("ToolbarButtons", { _tag: "ToggledTerminal" });
    yield* settle;
    yield* buttons.hide;
    yield* act("ToolbarButtons", { _tag: "ToggledRun", runId: "dev" });
    yield* settle;
    return buttons.actions;
  }).pipe(Effect.runPromise);
  expect(actions).toEqual([ToolbarButtonsAction.ToggledTerminal()]);
});

test("a part that another took over neither clears it nor gets its actions", async () => {
  await Effect.gen(function* () {
    const before = yield* showButtons;
    yield* before.show("before");
    yield* settle;
    const after = yield* showButtons;
    yield* after.show("after");
    yield* settle;
    yield* act("ToolbarButtons", { _tag: "ToggledTerminal" });
    yield* settle;
    yield* before.hide;
    expect(posted.at(-1)?.state).toBe("after");
    expect(before.actions).toEqual([]);
    expect(after.actions).toEqual([ToolbarButtonsAction.ToggledTerminal()]);
    yield* after.hide;
    expect(posted.at(-1)?.state).toBeNull();
  }).pipe(Effect.runPromise);
});

test("a part there are many of is told by its id, and gets its own actions also while it is not shown", async () => {
  const actions: Array<ComposerAction> = [];
  await Effect.gen(function* () {
    const listening = yield* windowActions("Composer", "t1", ComposerAction).pipe(
      Stream.runForEach((action) => Effect.sync(() => actions.push(action))),
      Effect.forkChild({ startImmediately: true }),
    );
    const shown = yield* showPart("Composer", Stream.concat(Stream.succeed({ state: "one" }), Stream.never), "t1").pipe(
      Stream.runDrain,
      Effect.forkChild({ startImmediately: true }),
    );
    yield* settle;
    yield* act("Composer", { _tag: "Submitted", followUp: "steer" }, "t2");
    yield* Fiber.interrupt(shown);
    yield* act("Composer", { _tag: "Submitted", followUp: "steer" }, "t1");
    yield* settle;
    yield* Fiber.interrupt(listening);
  }).pipe(Effect.runPromise);
  expect(posted).toEqual([
    { part: "Composer", id: "t1", state: "one" },
    { part: "Composer", id: "t1", state: null },
  ]);
  expect(actions).toEqual([ComposerAction.Submitted({ followUp: "steer" })]);
});

test("outside the app there is no one to tell", async () => {
  setGlobal("webkit", undefined);
  await Effect.gen(function* () {
    const buttons = yield* showButtons;
    yield* buttons.show("one");
    yield* settle;
    yield* buttons.hide;
  }).pipe(Effect.runPromise);
  expect(posted).toEqual([]);
});
