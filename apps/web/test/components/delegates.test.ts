import { expect, test } from "bun:test";
import { Effect, Layer } from "effect";
import { Component } from "effect/ui";
import { HtmlLocator, HtmlPlay, HtmlScene } from "effect/ui/html/testing";
import { Locator, TestHost } from "effect/ui/testing";
import { ApprovalCardNoDeps } from "../../src/components/thread/ApprovalCard";
import { ThreadComposerEvents, ThreadComposerNoDeps } from "../../src/components/thread/Composer";
import { MoveCards } from "../../src/components/thread/lib/MoveCards";
import { SlideThreads } from "../../src/components/thread/lib/SlideThreads";
import { ThreadPanelEvents, ThreadPanelNoDeps } from "../../src/components/thread/ThreadPanel";
import { ThreadTimeline, TimelineEvents } from "../../src/components/thread/Timeline";
import { TimelineItemView } from "../../src/components/thread/TimelineItem";
import { threadCommandsLayer } from "../../src/fixtures/commands";
import { gitLayer, makeGitStatus } from "../../src/fixtures/git";
import { liveThreadsLayer } from "../../src/fixtures/live";
import {
  approval,
  claudeProps,
  delegateTurn,
  FIXTURE_CWD,
  makeThread,
  userMessage,
} from "../../src/fixtures/workspace";
import { InterruptThread } from "../../src/services/Commands";
import { childProps, hasChild, nth, threadPanelScene } from "./lib/scene";

const { threads, timelines } = delegateTurn();
const waiting = {
  ...claudeProps,
  thread: makeThread({ model: "opus", delegates: ["d1", "d2"] }),
  delegates: threads,
  connected: true,
};
const wait = HtmlLocator.role("region", { name: "Waiting" });
const stop = HtmlLocator.role("button", { name: "Stop" });

test("a delegate's line says what it does right now, and it and its report open its thread, which takes the composer's place", () =>
  Effect.gen(function* () {
    const layer = Layer.mergeAll(
      threadCommandsLayer,
      liveThreadsLayer((threadId) => timelines[threadId] ?? []),
      gitLayer({ status: makeGitStatus(FIXTURE_CWD) }),
    );
    const p = yield* HtmlPlay.make(ThreadPanelNoDeps.pipe(Component.provide(layer)), waiting);
    const line = (index: number) => nth(Locator.testId("delegate"), index);
    yield* p.expect(line(0)).toHaveText(/設定画面の文言を確認1m 0s$/);
    yield* p.expect(line(1)).toHaveText(/Error$/);
    yield* p.expect(line(2)).toHaveText(/Interrupted$/);
    yield* p.expect(line(3)).toHaveText(/UI の文体を確認して修正Reading apps\/web\/src\/App\.ts/);
    yield* p.expect(Locator.testId("delegate-report")).toHaveText("設定画面の文言を確認completed");
    yield* p.expect(wait).toHaveText(/Waiting for 2 models\. Opus 5\.5 will continue once done/);

    const request = Locator.text("UI の文言を確認し、必要なら直してください。");
    const composer = Locator.attr("data-composer");
    yield* p.expect(request).toBeAbsent();
    yield* p.click(line(3));
    yield* p.expect(request).toExist();
    yield* p.expect(composer).toBeAbsent();
    yield* p
      .expect(HtmlLocator.role("note"))
      .toHaveText(/^Back to Original ThreadescUI の文体を確認して修正Gemini 4 NeonStop$/);

    yield* p.click(HtmlLocator.role("button", { name: "Back to Original Thread" }));
    yield* p.expect(request).toBeAbsent();
    yield* p.expect(composer).toExist();

    yield* p.click(HtmlLocator.role("button", { name: /設定画面の文言を確認 ?completed/ }));
    yield* p.expect(HtmlLocator.role("note")).toHaveText(/設定画面の文言を確認Gemini 4 Neon/);
    yield* p.expect(composer).toBeAbsent();
  }).pipe(Effect.scoped, Effect.provide(TestHost.layer()), Effect.runPromise));

test("the thread waits only while its turn is over, and stops all it waits for, or the one that is shown", () => {
  Effect.gen(function* () {
    const s = yield* threadPanelScene(waiting);
    const stopped = () => s.pending.map(({ command }) => command.args);
    s.click(stop);
    expect(stopped()).toEqual([{ threadId: "d1" }, { threadId: "d2" }]);
    s.resolve(InterruptThread, Component.noop).resolve(InterruptThread, Component.noop);

    s.props({ ...waiting, thread: { ...waiting.thread, delegates: ["d2"] } })
      .expect(wait)
      .toHaveText(/^Waiting for Opus 5\.5/);
    s.props({ ...waiting, thread: { ...waiting.thread, status: "running", activeTurnId: "turn-2" } })
      .expect(wait)
      .toBeAbsent();
    s.childEmit(ThreadTimeline, "own", TimelineEvents.OpenedDelegate({ threadId: "d1" }))
      .expectMount(MoveCards())
      .click(stop);
    expect(stopped()).toEqual([{ threadId: "d1" }]);
    s.resolve(InterruptThread, Component.noop);
  }).pipe(Effect.scoped, Effect.runSync);
});

test("a delegate asks in the thread it works for, and a comment on what it said goes there too", () => {
  Effect.gen(function* () {
    const asks = approval("Bash", { command: "ls" }, { requestId: "req-d" });
    const delegates = [{ ...threads[0]!, cwd: "/elsewhere", pendingApprovals: [asks] }];
    const s = yield* threadPanelScene({ ...waiting, delegates });
    expect(childProps(s, ApprovalCardNoDeps, "req-d")).toMatchObject({ threadId: "d1", cwd: "/elsewhere" });
    s.expect(HtmlLocator.role("region", { name: "Waiting for approval" })).toHaveText(
      "Gemini 4 Neon · UI の文体を確認して修正",
    );

    s.childEmit(ThreadTimeline, "own", TimelineEvents.OpenedDelegate({ threadId: "d1" }));
    s.expectMount(SlideThreads({ path: ["d1"] })).expectMount(MoveCards());
    expect(childProps(s, ThreadTimeline, "own").shown).toBe(false);
    expect(childProps(s, ThreadTimeline, "delegate:d1")).toMatchObject({ threadId: "d1", provider: "antigravity" });
    expect(childProps(s, ThreadTimeline, "delegate:d1").archived).toBeUndefined();
    s.props({ ...waiting, delegates, archivedDelegates: ["d1"] });
    expect(childProps(s, ThreadTimeline, "delegate:d1").archived).toBe(true);
    expect(childProps(s, ThreadTimeline, "own").archived).toBeUndefined();
    // What a turn of it changed is told as its own
    const place = { turnId: "turn-d", file: "src/a.ts" };
    s.childEmit(ThreadTimeline, "delegate:d1", TimelineEvents.OpenedChanges(place)).emitted(
      ThreadPanelEvents.OpenedChanges({ threadId: "d1", ...place }),
    );
    s.childEmit(ThreadComposerNoDeps, "composer", ThreadComposerEvents.Commented());
    s.expectMount(SlideThreads({ path: [] })).expectMount(MoveCards());
    expect(hasChild(s, ThreadTimeline, "delegate:d1")).toBe(false);
  }).pipe(Effect.scoped, Effect.runSync);
});

test("a subagent of a delegate that is gone is gone too, and the thread's own can still be opened", () => {
  Effect.gen(function* () {
    const s = yield* threadPanelScene(waiting);
    const moved = (path: ReadonlyArray<string>) =>
      s.expectMount(SlideThreads({ path: [...path] })).expectMount(MoveCards());
    s.childEmit(ThreadTimeline, "own", TimelineEvents.OpenedDelegate({ threadId: "d1" }));
    moved(["d1"]);
    s.childEmit(ThreadTimeline, "delegate:d1", TimelineEvents.OpenedSubagent({ toolUseId: "agent-1" }));
    moved(["d1", "agent-1"]);

    s.props({ ...waiting, thread: { ...waiting.thread, delegates: [] }, delegates: [] });
    moved([]);
    expect(childProps(s, ThreadTimeline, "own")).toMatchObject({ shown: true, subagent: null });
    expect(hasChild(s, ThreadComposerNoDeps, "composer")).toBe(true);
    s.expect(HtmlLocator.role("note")).toBeAbsent();

    s.childEmit(ThreadTimeline, "own", TimelineEvents.OpenedSubagent({ toolUseId: "agent-2" }));
    moved(["agent-2"]);
    expect(childProps(s, ThreadTimeline, "own").subagent).toBe("agent-2");
  }).pipe(Effect.scoped, Effect.runSync);
});

test("a message shows the models it names as chips, by their ids if they are not known", () => {
  Effect.gen(function* () {
    const text = "Then @model:antigravity/gemini-4-neon checks, and @model:claude/gone";
    const props = {
      item: userMessage(text),
      provider: "claude",
      cwd: "/repo",
      mentionable: claudeProps.mentionable,
    } as const;
    const s = yield* HtmlScene.make(TimelineItemView, props);
    const chip = (index: number) => nth(Locator.testId("model-chip"), index);
    s.expect(chip(0)).toHaveText("@model:antigravity/gemini-4-neonGemini 4 Neon");
    s.expect(chip(1)).toHaveText("@model:claude/gonegone");
  }).pipe(Effect.scoped, Effect.runSync);
});
