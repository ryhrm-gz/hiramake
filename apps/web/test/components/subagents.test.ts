import { expect, test } from "bun:test";
import { DateTime, Effect, Layer } from "effect";
import { TestClock } from "effect/testing";
import { Component } from "effect/ui";
import { HtmlLocator, HtmlPlay } from "effect/ui/html/testing";
import { Locator, TestHost } from "effect/ui/testing";
import { ThreadComposerEvents, ThreadComposerNoDeps } from "../../src/components/thread/Composer";
import { Elapsed } from "../../src/components/thread/Elapsed";
import { MoveCards } from "../../src/components/thread/lib/MoveCards";
import { SlideThreads } from "../../src/components/thread/lib/SlideThreads";
import { SubagentName } from "../../src/components/thread/SubagentName";
import { ThreadPanelNoDeps } from "../../src/components/thread/ThreadPanel";
import { ThreadTimeline, TimelineEvents } from "../../src/components/thread/Timeline";
import { threadCommandsLayer } from "../../src/fixtures/commands";
import { gitLayer, makeGitStatus } from "../../src/fixtures/git";
import { liveThreadsLayer } from "../../src/fixtures/live";
import { claudeProps, FIXTURE_CWD, makeThread, subagentTurn } from "../../src/fixtures/workspace";
import { childProps, hasChild, nth, threadPanelScene } from "./lib/scene";

const line = (index: number) => nth(Locator.testId("subagent"), index);
const thread = makeThread({ status: "running", activeTurnId: "turn-1" });

test("a subagent's line says what it does right now, and opens its thread, which takes the composer's place", () =>
  Effect.gen(function* () {
    const layer = Layer.mergeAll(
      threadCommandsLayer,
      liveThreadsLayer(() => subagentTurn()),
      gitLayer({ status: makeGitStatus(FIXTURE_CWD) }),
    );
    const p = yield* HtmlPlay.make(ThreadPanelNoDeps.pipe(Component.provide(layer)), {
      thread,
      connected: true,
      ...claudeProps,
    });
    const request = Locator.text("Delegated by agent");
    const composer = Locator.attr("data-composer");
    const notice = HtmlLocator.role("note");
    yield* p.expect(composer).toExist();
    yield* p.expect(Locator.text("描画は", { exact: false })).toBeAbsent();
    yield* p
      .expect(line(0))
      .toHaveText(/ブランチ名の描画箇所を調査ExploreReading apps\/web\/src\/state\/WorkspaceState\.ts/);
    yield* p.expect(line(1)).toHaveText(/Thinking/);
    yield* p.expect(line(2)).toHaveText(/過去の似た変更を確認Explore48s$/);
    yield* p.expect(line(3)).toHaveText(/外部の資料を確認Error$/);

    yield* p.click(line(0));
    yield* p.expect(request).toExist();
    yield* p.expect(composer).toBeAbsent();
    yield* p.expect(notice).toHaveText("Back to Original Threadescブランチ名の描画箇所を調査Explore");

    yield* p.click(HtmlLocator.role("button", { name: "Back to Original Thread" }));
    yield* p.expect(request).toBeAbsent();
    yield* p.expect(composer).toExist();

    yield* p.click(line(3));
    yield* p.expect(HtmlLocator.role("alert")).toHaveText("ネットワークに接続できませんでした。");
  }).pipe(Effect.scoped, Effect.provide(TestHost.layer()), Effect.runPromise));

test("ThreadPanel goes back to the thread for a comment, which only a composer on the screen can send", () => {
  Effect.gen(function* () {
    const s = yield* threadPanelScene({ thread, connected: true, ...claudeProps });
    const shown = () => childProps(s, ThreadTimeline, "own").subagent;
    s.childEmit(ThreadTimeline, "own", TimelineEvents.OpenedSubagent({ toolUseId: "agent-draws" }));
    s.expectMount(SlideThreads({ path: ["agent-draws"] })).expectMount(MoveCards());
    expect(shown()).toBe("agent-draws");
    expect(hasChild(s, ThreadComposerNoDeps, "composer")).toBe(false);
    s.childEmit(ThreadComposerNoDeps, "composer", ThreadComposerEvents.Commented());
    s.expectMount(SlideThreads({ path: [] })).expectMount(MoveCards());
    expect(shown()).toBeNull();
  }).pipe(Effect.scoped, Effect.runSync);
});

test("Escape goes back a step at a time, and only in the pane that the user is in", () => {
  Effect.gen(function* () {
    const delegate = makeThread({ threadId: "d1", delegatedBy: "t1" });
    const props = { thread, delegates: [delegate], connected: true, focused: true, ...claudeProps };
    const s = yield* threadPanelScene(props);
    const moved = (path: ReadonlyArray<string>) =>
      s.expectMount(SlideThreads({ path: [...path] })).expectMount(MoveCards());
    s.childEmit(ThreadTimeline, "own", TimelineEvents.OpenedDelegate({ threadId: "d1" }));
    moved(["d1"]);
    s.childEmit(ThreadTimeline, "delegate:d1", TimelineEvents.OpenedSubagent({ toolUseId: "agent-draws" }));
    moved(["d1", "agent-draws"]);
    expect(childProps(s, SubagentName, "name:d1:agent-draws")).toEqual({ threadId: "d1", toolUseId: "agent-draws" });

    // Not while the user types in a field, or looks at an enlarged image, which closes with it.
    s.fireDocument("keydown", { key: "Escape", editable: true }).expectIgnored();
    s.fireDocument("keydown", { key: "Escape", composing: true }).expectIgnored();
    s.fireDocument("keydown", { key: "Escape", modal: true }).expectIgnored();
    s.fireDocument("keydown", { key: "Escape" }).expectDefaultPrevented();
    moved(["d1"]);
    s.props({ ...props, focused: false });
    expect(() => s.fireDocument("keydown", { key: "Escape" })).toThrow();
    s.props(props);
    s.fireDocument("keydown", { key: "Escape" });
    moved([]);
    expect(hasChild(s, ThreadComposerNoDeps, "composer")).toBe(true);
    // Nothing to go back from.
    expect(() => s.fireDocument("keydown", { key: "Escape" })).toThrow();
  }).pipe(Effect.scoped, Effect.runSync);
});

test("the time a subagent has been at work goes on by the second", () =>
  Effect.gen(function* () {
    const since = DateTime.formatIso(yield* DateTime.now);
    const p = yield* HtmlPlay.make(Elapsed, { since });
    yield* TestClock.adjust("62 seconds");
    yield* p.expect(Locator.text("1m 2s")).toExist();
  }).pipe(Effect.scoped, Effect.provide(TestHost.layer()), Effect.provide(TestClock.layer()), Effect.runPromise));
