import { expect, test } from "bun:test";
import { PanelButtonsAction, SidePanelAction } from "@hiramake/protocol/window";
import { Effect } from "effect";
import { Collapsible, CollapsibleEvents } from "effect/ui/kit";
import { HtmlLocator, HtmlScene } from "effect/ui/html/testing";
import { Locator } from "effect/ui/testing";
import { DragPanelEdge, PanelEdgeDrag } from "../../src/components/app/lib/DragPanelEdge";
import { closePanelTab, openPanelTab, SidePanelEvents } from "../../src/components/app/lib/SidePanelModel";
import { ShowPanelButtons, ShowSidePanel } from "../../src/components/app/lib/windowParts";
import { PanelButtonsEvents, PanelButtonsNoDeps } from "../../src/components/app/PanelButtons";
import { SidePanelNoDeps } from "../../src/components/app/SidePanel";
import { makeTerminalInfo } from "../../src/fixtures/terminal";

test("openPanelTab and closePanelTab keep each worktree's tabs, and one of them shown", () => {
  const other = { "/other": { items: ["history"], active: "history" } } as const;
  const one = openPanelTab(other, "/repo", "changes");
  const three = openPanelTab(openPanelTab(one, "/repo", "files"), "/repo", "terminal-1");
  expect(three).toEqual({ ...other, "/repo": { items: ["changes", "files", "terminal-1"], active: "terminal-1" } });

  // A tab already open is only shown
  const files = openPanelTab(three, "/repo", "files");
  expect(files["/repo"]).toEqual({ items: ["changes", "files", "terminal-1"], active: "files" });

  // Closing the one shown shows the next, or the one before it at the end; closing another leaves it
  expect(closePanelTab(files, "/repo", "files")["/repo"]).toEqual({
    items: ["changes", "terminal-1"],
    active: "terminal-1",
  });
  expect(closePanelTab(three, "/repo", "terminal-1")["/repo"]).toEqual({
    items: ["changes", "files"],
    active: "files",
  });
  expect(closePanelTab(three, "/repo", "changes")["/repo"]).toEqual({
    items: ["files", "terminal-1"],
    active: "terminal-1",
  });
  expect(closePanelTab(one, "/repo", "changes")["/repo"]).toEqual({ items: [], active: null });
  expect(closePanelTab(one, "/repo", "files")).toBe(one);
});

test("SidePanel has the app show its tabs, and reports the drag of its edge and the end of its slide", () => {
  const tabs = { items: ["files", "changes"], active: "files" } as const;
  Effect.gen(function* () {
    const s = yield* HtmlScene.make(
      SidePanelNoDeps,
      { open: true, tabs, width: 520 },
      { slots: (h) => ({ content: h.div.attr("data-testid", "slot").children("Content") }) },
    );
    const edge = HtmlLocator.role("separator", { name: "サイドパネルの幅を調整" });
    s.expect(Locator.testId("slot"))
      .toHaveText("Content")
      .expectMount(ShowSidePanel({ state: { open: true, width: 520, tabs } }))
      .expectMount(DragPanelEdge())
      .mounted(ShowSidePanel, SidePanelAction.ClickedNewTerminal())
      .emitted(SidePanelEvents.ClickedNewTerminal())
      .mounted(ShowSidePanel, SidePanelAction.SelectedTab({ tab: "changes" }))
      .emitted(SidePanelEvents.SelectedTab({ tab: "changes" }))
      .mounted(ShowSidePanel, SidePanelAction.ClosedTab({ tab: null }))
      .emitted(SidePanelEvents.ClosedTab({ tab: null }))
      .mounted(DragPanelEdge, PanelEdgeDrag.Started())
      .expect(edge)
      .toHaveAttribute("class", /(^| )border-cy/)
      .mounted(DragPanelEdge, PanelEdgeDrag.Moved({ width: 480 }))
      .emitted(SidePanelEvents.Resized({ width: 480 }))
      .mounted(DragPanelEdge, PanelEdgeDrag.Ended())
      .emitted(SidePanelEvents.FinishedResizing())
      .expect(edge)
      .toHaveAttribute("class", /border-transparent/)
      .childEmit(Collapsible, CollapsibleEvents.Settled({ open: true }))
      // Closed by a shortcut during a drag, which then has no end
      .mounted(DragPanelEdge, PanelEdgeDrag.Started())
      .childEmit(Collapsible, CollapsibleEvents.Settled({ open: false }))
      .emitted(SidePanelEvents.Closed())
      .expect(edge)
      .toHaveAttribute("class", /border-transparent/);
  }).pipe(Effect.scoped, Effect.runSync);
});

test("PanelButtons tells whether a terminal runs in the worktree", () => {
  const props = { open: false, full: false, path: "/repo", connected: true, commands: [] };
  const shown = (terminalRunning: boolean) =>
    ShowPanelButtons({ state: { open: false, full: false, terminalRunning, runs: [] } });
  Effect.gen(function* () {
    const s = yield* HtmlScene.make(PanelButtonsNoDeps, props);
    s.expectMount(shown(false))
      .loaded("terminals", [makeTerminalInfo("term-1", { cwd: "/repo", status: "exited" })])
      .expectMount(shown(false))
      .loaded("terminals", [makeTerminalInfo("term-1", { cwd: "/repo" })])
      .expectMount(shown(true));
    for (const action of [PanelButtonsAction.Toggled(), PanelButtonsAction.ToggledFull()]) {
      s.mounted(ShowPanelButtons, action).emitted(action);
    }
  }).pipe(Effect.scoped, Effect.runSync);
});

test("PanelButtons starts a run command, or stops it if it runs, and takes it for no terminal", () => {
  const dev = { runId: "dev", name: "Dev" };
  const tests = { runId: "tests", name: "Tests" };
  const props = { open: false, full: false, path: "/repo", connected: true, commands: [dev, tests] };
  const shown = (...runs: ReadonlyArray<{ runId: string; name: string; running: boolean }>) =>
    ShowPanelButtons({ state: { open: false, full: false, terminalRunning: false, runs } });
  const run = makeTerminalInfo("run-1", { cwd: "/repo", run: dev });
  const toggle = (runId: string) => PanelButtonsAction.ToggledRun({ runId });
  Effect.gen(function* () {
    const s = yield* HtmlScene.make(PanelButtonsNoDeps, props);
    s.loaded("terminals", [])
      .expectMount(shown({ ...dev, running: false }, { ...tests, running: false }))
      .mounted(ShowPanelButtons, toggle("dev"))
      .emitted(PanelButtonsEvents.ClickedStartRun({ runId: "dev" }))
      .loaded("terminals", [run])
      .expectMount(shown({ ...dev, running: true }, { ...tests, running: false }))
      .mounted(ShowPanelButtons, toggle("tests"))
      .emitted(PanelButtonsEvents.ClickedStartRun({ runId: "tests" }))
      .mounted(ShowPanelButtons, toggle("dev"))
      .emitted(PanelButtonsEvents.ClickedStopRun({ terminalId: "run-1" }))
      // One that still runs can be stopped without its command
      .props({ ...props, commands: [tests] })
      .expectMount(shown({ ...tests, running: false }, { ...dev, running: true }))
      .loaded("terminals", [{ ...run, status: "exited", exitCode: 1 }])
      .expectMount(shown({ ...tests, running: false }));
  }).pipe(Effect.scoped, Effect.runSync);
});
