import { expect, test } from "bun:test";
import { PaneAction, type PaneState, ToolbarButtonsAction } from "@hiramake/protocol/window";
import { Effect } from "effect";
import { HtmlScene } from "effect/ui/html/testing";
import { Locator } from "effect/ui/testing";
import { FollowFocus, HoldPane, ShowPane, ShowToolbarButtons } from "../../src/components/app/lib/windowParts";
import { buildPaneState, PaneViewNoDeps } from "../../src/components/app/PaneView";
import { ToolbarButtonsEvents, ToolbarButtonsNoDeps } from "../../src/components/app/ToolbarButtons";
import { makePane, makePanes, makeSplit, newThreadTab, threadTab, toolTab } from "../../src/fixtures/panes";
import { makeTerminalInfo } from "../../src/fixtures/terminal";
import { makeRepository, makeThread, makeWorkspace } from "../../src/fixtures/workspace";

const quiet = {
  naming: false,
  tool: null,
  file: null,
  provider: null,
  running: false,
  approvals: 0,
  unread: false,
  failed: false,
};

test("buildPaneState sums up the threads, those that only start, the composers and the tools of a pane", () => {
  const path = "/Users/me/hiramake";
  const thread = makeThread({ threadId: "t1", cwd: path, title: "Task", provider: "antigravity", status: "running" });
  const workspace = makeWorkspace({
    lastSeq: 1,
    repositories: new Map([[path, makeRepository(path)]]),
    threads: new Map([[thread.threadId, thread]]),
  });
  const first = makePane("pane-0", [threadTab("t1"), threadTab("t-new"), newThreadTab("new-1")], "new-1");
  const second = makePane("pane-1", [toolTab("terminal-2"), toolTab("changes"), toolTab("terminal-5")], "changes");
  const layout = makePanes(makeSplit("column", [first, second]));
  const stateOf = (pane: typeof first, top: boolean) =>
    buildPaneState({ path, workspace, layout, pane, top, watchedThreads: [] });

  expect(stateOf(first, true)).toEqual({
    path,
    project: false,
    activeKey: "new-1",
    tabs: [
      { ...quiet, key: "t1", title: "Task", provider: "antigravity", running: true },
      { ...quiet, key: "t-new", title: "Starting…", running: true },
      { ...quiet, key: "new-1", title: "New Thread" },
    ],
    focused: true,
    top: true,
    alone: false,
  });
  expect(stateOf(second, false)).toEqual({
    path,
    project: false,
    activeKey: "changes",
    tabs: [
      { ...quiet, key: "terminal-2", title: "Terminal", tool: "terminal-2" },
      { ...quiet, key: "changes", title: "Changes", tool: "changes" },
      { ...quiet, key: "terminal-5", title: "Terminal 2", tool: "terminal-5" },
    ],
    focused: false,
    top: false,
    alone: false,
  });
  expect(
    buildPaneState({ path, workspace, layout: makePanes(first), pane: first, top: true, watchedThreads: [] }).alone,
  ).toBe(true);
});

test("PaneView has the app show its tabs, tells where it is, and passes on what the user does in it", () => {
  const state: PaneState = {
    path: "/Users/me/hiramake",
    project: false,
    activeKey: "t1",
    tabs: [{ ...quiet, key: "t1", title: "Task", provider: "claude" }],
    focused: false,
    top: true,
    alone: true,
  };
  Effect.gen(function* () {
    const s = yield* HtmlScene.make(
      PaneViewNoDeps,
      { id: "pane-3", state },
      { slots: (h) => ({ content: h.div.attr("data-testid", "slot").children("Active panel") }) },
    );
    s.expectMount(ShowPane({ id: "pane-3", state }))
      .expectMount(HoldPane({ id: "pane-3" }))
      .expect(Locator.testId("slot"))
      .toHaveText("Active panel");
    const action = PaneAction.DroppedTab({ key: "t1", side: "bottom" });
    s.mounted(ShowPane, action).emitted(action);
    // A press or a key in what it shows
    s.mounted(FollowFocus, undefined).emitted(PaneAction.Focused());
    const lower = { ...state, top: false, activeKey: null };
    s.props({ id: "pane-3", state: lower }).expectMount(ShowPane({ id: "pane-3", state: lower }));
  }).pipe(Effect.scoped, Effect.runSync);
});

test("ToolbarButtons passes on the terminal's shortcut, and takes a terminal for no run command", () => {
  const none = ShowToolbarButtons({ state: { runs: [] } });
  Effect.gen(function* () {
    const s = yield* HtmlScene.make(ToolbarButtonsNoDeps, { path: "/repo", connected: true, commands: [] });
    s.expectMount(none)
      .loaded("terminals", [makeTerminalInfo("term-1", { cwd: "/repo" })])
      .expectMount(none)
      .mounted(ShowToolbarButtons, ToolbarButtonsAction.ToggledTerminal())
      .emitted(ToolbarButtonsEvents.ToggledTerminal());
  }).pipe(Effect.scoped, Effect.runSync);
});

test("ToolbarButtons starts a run command, or stops it if it runs, and takes it for no terminal", () => {
  const dev = { runId: "dev", name: "Dev" };
  const tests = { runId: "tests", name: "Tests" };
  const props = { path: "/repo", connected: true, commands: [dev, tests] };
  const shown = (...runs: ReadonlyArray<{ runId: string; name: string; running: boolean }>) =>
    ShowToolbarButtons({ state: { runs } });
  const run = makeTerminalInfo("run-1", { cwd: "/repo", run: dev });
  const toggle = (runId: string) => ToolbarButtonsAction.ToggledRun({ runId });
  Effect.gen(function* () {
    const s = yield* HtmlScene.make(ToolbarButtonsNoDeps, props);
    s.loaded("terminals", [])
      .expectMount(shown({ ...dev, running: false }, { ...tests, running: false }))
      .mounted(ShowToolbarButtons, toggle("dev"))
      .emitted(ToolbarButtonsEvents.ClickedStartRun({ runId: "dev" }))
      .loaded("terminals", [run])
      .expectMount(shown({ ...dev, running: true }, { ...tests, running: false }))
      .mounted(ShowToolbarButtons, toggle("tests"))
      .emitted(ToolbarButtonsEvents.ClickedStartRun({ runId: "tests" }))
      .mounted(ShowToolbarButtons, toggle("dev"))
      .emitted(ToolbarButtonsEvents.ClickedStopRun({ terminalId: "run-1" }))
      // One that still runs can be stopped without its command
      .props({ ...props, commands: [tests] })
      .expectMount(shown({ ...tests, running: false }, { ...dev, running: true }))
      .loaded("terminals", [{ ...run, status: "exited", exitCode: 1 }])
      .expectMount(shown({ ...tests, running: false }));
  }).pipe(Effect.scoped, Effect.runSync);
});
