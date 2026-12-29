import { expect, test } from "bun:test";
import { Effect } from "effect";
import { Component } from "effect/ui";
import { HtmlLocator, HtmlScene } from "effect/ui/html/testing";
import { Locator } from "effect/ui/testing";
import { defaultRepositoryCommands } from "@hiramake/protocol";
import { PaneAction } from "@hiramake/protocol/window";
import { AppNoDeps } from "../../src/components/app/App";
import { PaneViewNoDeps } from "../../src/components/app/PaneView";
import { SidebarNoDeps } from "../../src/components/app/Sidebar";
import { ToolbarButtonsEvents, ToolbarButtonsNoDeps } from "../../src/components/app/ToolbarButtons";
import { autoTabId } from "../../src/components/app/lib/panes";
import { SelectMenu, SelectMenuEvents } from "../../src/components/kit/SelectMenu";
import { AttachTerminal } from "../../src/components/terminal/lib/TerminalMounts";
import { RunPanelEvents, RunPanelNoDeps } from "../../src/components/terminal/RunPanel";
import { makeTerminalInfo } from "../../src/fixtures/terminal";
import { makeRepository, makeWorkspace, sampleProviderCatalog } from "../../src/fixtures/workspace";
import { CommandError } from "../../src/services/Commands";
import { SaveOpenTabs } from "../../src/services/OpenTabsStore";
import { StartRun, StopRun } from "../../src/services/TerminalQueries";
import { childProps, paneKey, paneState, shownPaneIds } from "./lib/scene";

const path = "/Users/me/hiramake";
const dev = { runId: "dev", name: "Dev" };
const tests = { runId: "tests", name: "bun test" };
const props = { path, connected: true, commands: [dev], picked: null, starting: [], composer: null };
const button = (name: string) => HtmlLocator.role("button", { name });
const run = makeTerminalInfo("run-1", { cwd: path, run: dev });
const output = (terminalId: string) => AttachTerminal({ terminalId, takesKeyboard: false });

test("RunPanel shows the output of the run while it goes on and after it has ended", () => {
  Effect.gen(function* () {
    const s = yield* HtmlScene.make(RunPanelNoDeps, props);
    s.loaded("terminals", [makeTerminalInfo("terminal-1", { cwd: path })])
      .expect(Locator.text("This run command has not been started yet."))
      .toExist()
      .click(button("Run"))
      .emitted(RunPanelEvents.ClickedStart({ runId: "dev" }))
      .loaded("terminals", [run])
      .expectMount(output("run-1"))
      .expect(HtmlLocator.role("status"))
      .toBeAbsent();

    s.loaded("terminals", [{ ...run, status: "exited", exitCode: 1 }])
      .expectMount(output("run-1"))
      .expect(Locator.text("Exited (code 1)"))
      .toExist()
      .click(button("Run Again"))
      .emitted(RunPanelEvents.ClickedStart({ runId: "dev" }))
      .loaded("terminals", [{ ...run, terminalId: "run-2", status: "exited" }])
      .expectMount(output("run-2"))
      .expect(Locator.text("Stopped"))
      .toExist();
  }).pipe(Effect.scoped, Effect.runSync);
});

test("RunPanel connects again when asked, and says that there is no command", () => {
  Effect.gen(function* () {
    const s = yield* HtmlScene.make(RunPanelNoDeps, props);
    s.loaded("terminals", [run])
      .mounted(AttachTerminal, { _tag: "Disconnected" })
      .click(button("Reconnect"))
      .expectMount(output("run-1"))
      .expect(button("Reconnect"))
      .toBeAbsent();
    s.props({ ...props, commands: [] })
      .loaded("terminals", [])
      .expect(Locator.text("No run commands configured"))
      .toExist()
      .expect(button("Run"))
      .toBeAbsent();
  }).pipe(Effect.scoped, Effect.runSync);
});

test("RunPanel picks among several commands, the first that runs unless told, and stops the one shown", () => {
  const several = { ...props, commands: [tests, dev] };
  const gone = { ...run, terminalId: "run-2", run: { runId: "gone", name: "Gone" } };
  Effect.gen(function* () {
    const s = yield* HtmlScene.make(RunPanelNoDeps, several);
    s.loaded("terminals", [run]).expectMount(output("run-1"));
    expect(childProps(s, SelectMenu, "run")).toMatchObject({
      value: "dev",
      groups: [[{ label: "bun test" }, { label: "Dev (Running)" }]],
    });
    s.click(button("Stop"))
      .emitted(RunPanelEvents.ClickedStop({ terminalId: "run-1" }))
      .childEmit(SelectMenu, "run", SelectMenuEvents.Picked({ value: "tests" }))
      .emitted(RunPanelEvents.Picked({ runId: "tests" }))
      .props({ ...several, picked: "tests" })
      .expect(button("Stop"))
      .toBeAbsent()
      .click(button("Run"))
      .emitted(RunPanelEvents.ClickedStart({ runId: "tests" }));
    // Its command was taken out of the settings
    s.props({ ...props, picked: "gone" })
      .expectMount(output("run-1"))
      .loaded("terminals", [run, { ...gone, status: "exited" }])
      .expectMount(output("run-2"))
      .expect(button("Run Again"))
      .toBeDisabled(true);
  }).pipe(Effect.scoped, Effect.runSync);
});

test("App shows the run's tab when it starts, beside what the user is in, and lets it go on without the tab", () => {
  const runs = [
    { ...dev, command: "bun dev" },
    { runId: "tests", name: "", command: "bun test\n" },
    { runId: "empty", name: "Not typed yet", command: "" },
  ];
  const commands = { ...defaultRepositoryCommands, runs };
  const workspace = makeWorkspace({ repositories: new Map([[path, makeRepository(path, { commands })]]) });
  Effect.gen(function* () {
    const s = yield* HtmlScene.make(AppNoDeps, {});
    s.loaded("workspace", workspace)
      .loaded("providerModels", { providers: sampleProviderCatalog })
      .loaded("terminals", []);
    expect(childProps(s, ToolbarButtonsNoDeps).commands).toEqual([dev, tests]);

    const start = () =>
      s
        .childEmit(ToolbarButtonsNoDeps, "toolbar-buttons", ToolbarButtonsEvents.ClickedStartRun({ runId: "dev" }))
        .resolve(SaveOpenTabs, Component.noop)
        .expectExact(StartRun);
    start();
    expect(s.pending[0]?.command.args).toEqual({ cwd: path, runId: "dev" });
    // The user stays in the composer
    expect(paneState(s, path)).toMatchObject({ focused: true, alone: false });
    expect(paneState(s, path, "pane-1")).toMatchObject({ activeKey: "run", tabs: [{ key: "run", title: "Run" }] });
    expect(childProps(s, RunPanelNoDeps)).toEqual({
      ...props,
      commands: [dev, tests],
      picked: "dev",
      starting: ["dev"],
      composer: autoTabId(path),
    });
    s.resolve(StartRun, run);
    expect(childProps(s, RunPanelNoDeps).starting).toEqual([]);
    s.childEmit(RunPanelNoDeps, `run:${path}`, RunPanelEvents.Picked({ runId: "tests" })).expectNone();
    expect(childProps(s, RunPanelNoDeps).picked).toBe("tests");

    s.childEmit(PaneViewNoDeps, paneKey(path, "pane-1"), PaneAction.ClosedTab({ key: "run" }))
      .resolve(SaveOpenTabs, Component.noop)
      .expectNone();
    expect(shownPaneIds(s)).toEqual(["pane-0"]);

    s.childEmit(
      ToolbarButtonsNoDeps,
      "toolbar-buttons",
      ToolbarButtonsEvents.ClickedStopRun({ terminalId: "run-1" }),
    ).expectExact(StopRun);
    expect(s.pending[0]?.command.args).toEqual({ cwd: path, terminalId: "run-1" });
    s.resolve(StopRun, Component.noop).expectNone();
    expect(shownPaneIds(s)).toEqual(["pane-0"]);

    start();
    s.fail(StartRun, new CommandError({ message: "no such folder" }));
    expect(childProps(s, SidebarNoDeps).error).toBe("no such folder");
  }).pipe(Effect.scoped, Effect.runSync);
});
