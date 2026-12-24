import { beforeEach, expect, test } from "bun:test";
import { PanelButtonsAction } from "@hiramake/protocol/window";
import { Effect, Fiber, Queue, Stream } from "effect";
import { showPart, WINDOW_ACTION } from "../src/components/app/lib/windowParts";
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
const act = (part: string, action: unknown) =>
  Effect.sync(() => globalThis.dispatchEvent(new CustomEvent(WINDOW_ACTION, { detail: { part, action } })));

/** Shows the panel's buttons by the states offered to `states`, until `hide`, and keeps what comes back in `actions`. */
const showButtons = Effect.gen(function* () {
  const states = yield* Queue.unbounded<{ readonly state: string }>();
  const actions: Array<PanelButtonsAction> = [];
  const fiber = yield* showPart("PanelButtons", Stream.fromQueue(states), { action: PanelButtonsAction }).pipe(
    Stream.runForEach((action) => Effect.sync(() => actions.push(action))),
    Effect.forkChild,
  );
  return { show: (state: string) => Queue.offer(states, { state }), actions, hide: Fiber.interrupt(fiber) };
});

const settle = Effect.sleep(5);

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
    ["PanelButtons", "one"],
    ["PanelButtons", "two"],
    ["PanelButtons", null],
  ]);
});

test("a part takes its own actions only, and none it does not know", async () => {
  const actions = await Effect.gen(function* () {
    const buttons = yield* showButtons;
    yield* settle;
    yield* act("Sidebar", { _tag: "Toggled" });
    yield* act("PanelButtons", { _tag: "Exploded" });
    yield* act("PanelButtons", { _tag: "ToggledFull" });
    yield* settle;
    yield* buttons.hide;
    yield* act("PanelButtons", { _tag: "Toggled" });
    yield* settle;
    return buttons.actions;
  }).pipe(Effect.runPromise);
  expect(actions).toEqual([PanelButtonsAction.ToggledFull()]);
});

test("a part that another took over neither clears it nor gets its actions", async () => {
  await Effect.gen(function* () {
    const before = yield* showButtons;
    yield* before.show("before");
    yield* settle;
    const after = yield* showButtons;
    yield* after.show("after");
    yield* settle;
    yield* act("PanelButtons", { _tag: "Toggled" });
    yield* settle;
    yield* before.hide;
    expect(posted.at(-1)?.state).toBe("after");
    expect(before.actions).toEqual([]);
    expect(after.actions).toEqual([PanelButtonsAction.Toggled()]);
    yield* after.hide;
    expect(posted.at(-1)?.state).toBeNull();
  }).pipe(Effect.runPromise);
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
