import { expect, test } from "bun:test";
import type { TerminalInfo } from "@hiramake/protocol";
import { Effect, Layer } from "effect";
import { HttpClient, HttpClientResponse } from "effect/http";
import { Component } from "effect/ui";
import { HtmlLocator, HtmlPlay, HtmlScene } from "effect/ui/html/testing";
import { Locator, TestHost } from "effect/ui/testing";
import { PanelButtonsAction, SidebarAction, SidePanelAction, TabBarAction } from "@hiramake/protocol/window";
import { HiramakeClient } from "../../src/services/HiramakeClient";
import { AppNoDeps } from "../../src/components/app/App";
import { PanelButtonsNoDeps } from "../../src/components/app/PanelButtons";
import { ShowPanelButtons, ShowSidePanel } from "../../src/components/app/lib/windowParts";
import { SidebarNoDeps } from "../../src/components/app/Sidebar";
import { SidePanelNoDeps } from "../../src/components/app/SidePanel";
import { SidePanelEvents } from "../../src/components/app/lib/SidePanelModel";
import { WorktreeViewNoDeps } from "../../src/components/app/WorktreeView";
import {
  AddProject,
  CommandError,
  ConfirmDeleteThread,
  ConfirmRemoveProject,
  ConfirmRemoveWorktree,
  CreateWorktree,
  DeleteThread,
  DiscardWorktree,
  OpenInTerminal,
  PickDirectory,
  RemoveProject,
  RemoveWorktree,
  RunWorktreeSetup,
} from "../../src/services/Commands";
import { testConnection } from "../connection";
import { liveThreadsLayer, liveWorkspaceLayer } from "../../src/fixtures/live";
import { sampleProviderCatalog } from "../../src/fixtures/workspace";
import { ProviderModels, RefreshProviderModels } from "../../src/services/ProviderQueries";
import { AttachTerminal } from "../../src/components/terminal/lib/TerminalMounts";
import { TerminalPanelNoDeps } from "../../src/components/terminal/TerminalPanel";
import { TerminalPanelEvents } from "../../src/components/terminal/lib/TerminalPanelModel";
import { CloseTerminal, OpenTerminal, WorktreeTerminals } from "../../src/services/TerminalQueries";
import { SaveLayout } from "../../src/services/LayoutStore";
import { defaultLayout } from "../../src/state/Layout";
import { makeProject, makeTerminalInfo, makeThread, makeWorkspace, makeWorktree } from "./lib/builders";
import { unusedGitLayers } from "./lib/layers";
import { childProps, hasChild, launcherButton, togglePanel } from "./lib/scene";

const repoPath = "/Users/me/hiramake";
const wtPath = "/Users/me/wt/feat";
const workspace = makeWorkspace({
  lastSeq: 2,
  projects: new Map([[repoPath, makeProject(repoPath)]]),
  worktrees: new Map([[wtPath, makeWorktree(wtPath, repoPath, "feat/login")]]),
  threads: new Map([["t1", makeThread({ projectId: repoPath, worktreeId: wtPath, cwd: wtPath })]]),
});

/** App with the side panel open, on its launcher. */
const appWithPanel = Effect.gen(function* () {
  const s = yield* HtmlScene.make(AppNoDeps, {});
  return s
    .loaded("workspace", workspace)
    .loaded("providerModels", { providers: sampleProviderCatalog })
    .childEmit(PanelButtonsNoDeps, "panel-buttons", togglePanel)
    .resolve(SaveLayout, Component.noop);
});

test("App opens each terminal in a tab of its own, and ends it with the tab", () => {
  Effect.gen(function* () {
    const s = yield* appWithPanel;
    const tabs = () => childProps(s, SidePanelNoDeps).tabs;
    s.click(launcherButton("ターミナル")).resolve(SaveLayout, Component.noop);
    expect(tabs()).toEqual({ items: ["terminal-1"], active: "terminal-1" });
    expect(childProps(s, TerminalPanelNoDeps)).toEqual({ terminalId: "terminal-1", cwd: wtPath, connected: true, takesKeyboard: true });

    s.childEmit(SidePanelNoDeps, "side-panel", SidePanelEvents.ClickedNewTerminal()).resolve(
      SaveLayout,
      Component.noop,
    );
    expect(tabs()).toEqual({ items: ["terminal-1", "terminal-2"], active: "terminal-2" });
    expect(childProps(s, TerminalPanelNoDeps).terminalId).toBe("terminal-2");

    // Closing a tab ends its shell; one that could not be ended has its tab back
    const close = () =>
      s
        .childEmit(SidePanelNoDeps, "side-panel", SidePanelEvents.ClosedTab({ tab: "terminal-1" }))
        .resolve(SaveLayout, Component.noop)
        .expectExact(CloseTerminal);
    close();
    expect(s.pending[0]?.command.args).toEqual({ terminalId: "terminal-1", cwd: wtPath });
    expect(tabs()).toEqual({ items: ["terminal-2"], active: "terminal-2" });
    s.fail(CloseTerminal, new CommandError({ message: "still busy" })).resolve(SaveLayout, Component.noop);
    expect(tabs()).toEqual({ items: ["terminal-2", "terminal-1"], active: "terminal-1" });
    expect(childProps(s, SidebarNoDeps).error).toBe("still busy");
    close();
    s.resolve(CloseTerminal, { terminalId: "terminal-1" });

    // The tab of a shell that has ended closes too. The next terminal is not taken for it
    s.childEmit(TerminalPanelNoDeps, "terminal-2", TerminalPanelEvents.Exited())
      .resolve(SaveLayout, Component.noop)
      .resolve(CloseTerminal, { terminalId: "terminal-2" });
    expect(tabs()).toEqual({ items: [], active: null });
    s.click(launcherButton("ターミナル")).resolve(SaveLayout, Component.noop);
    expect(tabs()).toEqual({ items: ["terminal-3"], active: "terminal-3" });

    // Without the server, the shell would go on without its tab
    s.loaded("workspace", workspace, { waiting: true }).childEmit(
      SidePanelNoDeps,
      "side-panel",
      SidePanelEvents.ClosedTab({ tab: "terminal-3" }),
    );
    expect(tabs().items).toEqual(["terminal-3"]);
  }).pipe(Effect.scoped, Effect.runSync);
});

test("App's shortcuts show the terminal last shown, or a new one, and hide it", () => {
  const featView = `worktree:${wtPath}`;
  Effect.gen(function* () {
    const s = yield* HtmlScene.make(AppNoDeps, {});
    const panel = () => childProps(s, SidePanelNoDeps);
    const toggleTerminal = (key: { readonly key: string; readonly ctrl?: boolean; readonly meta?: boolean }) =>
      s
        .fireDocument("keydown", { ...key, editable: true })
        .expectDefaultPrevented()
        .resolve(SaveLayout, Component.noop);
    s.loaded("workspace", workspace).loaded("providerModels", { providers: sampleProviderCatalog });

    // Ctrl+` and Cmd+J, even while typing
    toggleTerminal({ key: "`", ctrl: true });
    expect(panel()).toMatchObject({ open: true, tabs: { items: ["terminal-1"], active: "terminal-1" } });
    toggleTerminal({ key: "j", meta: true });
    expect(panel()).toMatchObject({ open: false, tabs: { active: "terminal-1" } });

    // Of several, it is the one shown last
    s.childEmit(SidePanelNoDeps, "side-panel", SidePanelEvents.ClickedNewTerminal())
      .resolve(SaveLayout, Component.noop)
      .childEmit(SidePanelNoDeps, "side-panel", SidePanelEvents.SelectedTab({ tab: "terminal-1" }))
      .resolve(SaveLayout, Component.noop)
      .childEmit(SidePanelNoDeps, "side-panel", SidePanelEvents.SelectedTab({ tab: "changes" }))
      .resolve(SaveLayout, Component.noop);
    toggleTerminal({ key: "j", meta: true });
    expect(panel().tabs).toEqual({ items: ["terminal-1", "terminal-2", "changes"], active: "terminal-1" });

    // While the panel is full, hiding it is going back to the thread
    s.childEmit(PanelButtonsNoDeps, "panel-buttons", PanelButtonsAction.ToggledFull()).resolve(
      SaveLayout,
      Component.noop,
    );
    toggleTerminal({ key: "j", meta: true });
    expect(childProps(s, WorktreeViewNoDeps, featView).panel?.front).toBe(false);
    toggleTerminal({ key: "j", meta: true });
    expect(childProps(s, WorktreeViewNoDeps, featView).panel?.front).toBe(true);
    s.childEmit(WorktreeViewNoDeps, featView, TabBarAction.ClickedNewTerminal()).resolve(SaveLayout, Component.noop);
    expect(childProps(s, WorktreeViewNoDeps, featView).panel?.tabs.active).toBe("terminal-3");

    // The terminal in the sidebar's menu is an app of its own
    s.childEmit(SidebarNoDeps, SidebarAction.ClickedOpenInTerminal({ path: wtPath })).expectExact(OpenInTerminal);
    expect(s.pending[0]?.command.args).toEqual({ path: wtPath });
    s.resolve(OpenInTerminal, { path: wtPath });
  }).pipe(Effect.scoped, Effect.runSync);
});

test("App keeps the terminals' tabs for each worktree", () => {
  Effect.gen(function* () {
    const s = yield* appWithPanel;
    s.click(launcherButton("ターミナル")).resolve(SaveLayout, Component.noop);

    expect(childProps(s, TerminalPanelNoDeps).takesKeyboard).toBe(true);

    // The panel stays open on another worktree, but without the tab, so no terminal starts there
    s.childEmit(SidebarNoDeps, SidebarAction.SelectedWorktree({ path: repoPath }));
    expect(childProps(s, SidePanelNoDeps)).toMatchObject({ open: true, tabs: { items: [], active: null } });
    expect(hasChild(s, TerminalPanelNoDeps)).toBe(false);

    // No two have the same id, in whatever worktree they are
    s.click(launcherButton("ターミナル")).resolve(SaveLayout, Component.noop);
    expect(childProps(s, TerminalPanelNoDeps)).toMatchObject({ terminalId: "terminal-2", cwd: repoPath });

    s.childEmit(SidebarNoDeps, SidebarAction.SelectedWorktree({ path: wtPath }));
    // One that is only there with its worktree leaves the keyboard where it is
    expect(childProps(s, TerminalPanelNoDeps)).toMatchObject({
      terminalId: "terminal-1",
      cwd: wtPath,
      takesKeyboard: false,
    });
  }).pipe(Effect.scoped, Effect.runSync);
});

const terminalProps = { terminalId: "terminal-1", cwd: "/tmp/repo", connected: true, takesKeyboard: true };
const opened = makeTerminalInfo("terminal-1");
const attach = AttachTerminal({ terminalId: "terminal-1", takesKeyboard: true });

test("TerminalPanel opens its terminal, connects again when asked, and tells that the shell has ended", () => {
  Effect.gen(function* () {
    const s = yield* HtmlScene.make(TerminalPanelNoDeps, terminalProps);
    const alert = HtmlLocator.role("alert");
    s.expectExact(OpenTerminal).expect(Locator.text("ターミナルを起動中…")).toExist();
    expect(s.pending[0]?.command.args).toEqual({ terminalId: "terminal-1", cwd: "/tmp/repo" });
    s.resolve(OpenTerminal, opened).expectMount(attach).mounted(AttachTerminal, { _tag: "Connected" });

    s.mounted(AttachTerminal, { _tag: "Disconnected" })
      .expect(alert)
      .toHaveText(/接続が切れました/)
      .click(HtmlLocator.role("button", { name: "再接続" }))
      .resolve(OpenTerminal, opened)
      .expectMount(attach)
      .expect(alert)
      .toBeAbsent();

    s.mounted(AttachTerminal, { _tag: "Exited" }).emitted(TerminalPanelEvents.Exited()).expectNone();
  }).pipe(Effect.scoped, Effect.runSync);
});

test("TerminalPanel says why its terminal could not be opened, and tries again when asked", () => {
  Effect.gen(function* () {
    const s = yield* HtmlScene.make(TerminalPanelNoDeps, terminalProps);
    s.fail(OpenTerminal, new CommandError({ message: "no pty" }))
      .expect(HtmlLocator.role("alert"))
      .toHaveText(/no pty/)
      .click(HtmlLocator.role("button", { name: "もう一度試す" }))
      .expect(HtmlLocator.role("alert"))
      .toBeAbsent()
      .resolve(OpenTerminal, opened)
      .expectMount(attach);
  }).pipe(Effect.scoped, Effect.runSync);
});

test("TerminalPanel waits for the server, and opens its terminal anew on one that was started again", () => {
  Effect.gen(function* () {
    const s = yield* HtmlScene.make(TerminalPanelNoDeps, { ...terminalProps, connected: false });
    s.expect(Locator.text("サーバー接続を待機中…"))
      .toExist()
      .expectNone()
      .props(terminalProps)
      .resolve(OpenTerminal, opened)
      .mounted(AttachTerminal, { _tag: "Connected" });

    // Only the connection of the page's events was lost
    s.props({ ...terminalProps, connected: false })
      .props(terminalProps)
      .expectNone();

    s.mounted(AttachTerminal, { _tag: "Disconnected" })
      .props({ ...terminalProps, connected: false })
      .expect(HtmlLocator.role("button", { name: "再接続" }))
      .toBeDisabled()
      .props(terminalProps)
      .resolve(OpenTerminal, opened)
      // The user may be writing a message, which must not end up in the shell
      .expectMount(AttachTerminal({ terminalId: "terminal-1", takesKeyboard: false }));
  }).pipe(Effect.scoped, Effect.runSync);
});

test("App starts a shell for each terminal's tab, keeps it while the panel is closed, and ends it with the tab", async () => {
  const repoPath = "/tmp/term-app";
  const fakeWorkspace = makeWorkspace({
    lastSeq: 1,
    projects: new Map([[repoPath, makeProject(repoPath, { addedSeq: 1 })]]),
  });

  let serverTerminals: Array<TerminalInfo> = [];
  const running = () => serverTerminals.map((t) => t.terminalId);

  const AppLiveTerm = AppNoDeps.pipe(
    Component.provide(
      Layer.mergeAll(
        liveWorkspaceLayer(fakeWorkspace),
        liveThreadsLayer(() => []),
        ProviderModels.toLayer(() => Effect.succeed({ providers: sampleProviderCatalog })),
        RefreshProviderModels.toLayer(() => Effect.void),
        WorktreeTerminals.layer.pipe(Layer.provide(HiramakeClient.layer)),
        OpenTerminal.layer.pipe(Layer.provide(HiramakeClient.layer)),
        CloseTerminal.layer.pipe(Layer.provide(HiramakeClient.layer)),
        unusedGitLayers,
        AddProject.toLayer(({ cwd }) => Effect.succeed({ cwd, seq: 1 })),
        RemoveProject.toLayer(({ cwd }) => Effect.succeed({ cwd })),
        CreateWorktree.toLayer(() => Effect.die("unused")),
        RemoveWorktree.toLayer(() => Effect.die("unused")),
        DiscardWorktree.toLayer(() => Effect.die("unused")),
        RunWorktreeSetup.toLayer(() => Effect.die("unused")),
        ConfirmRemoveProject.toLayer(() => Effect.succeed(false)),
        ConfirmRemoveWorktree.toLayer(() => Effect.succeed(false)),
        ConfirmDeleteThread.toLayer(() => Effect.succeed(false)),
        DeleteThread.toLayer(() => Effect.die("unused")),
        PickDirectory.toLayer(() => Effect.succeed(null)),
      ),
    ),
  );

  const PlatformTest = Layer.mergeAll(
    testConnection,
    Layer.succeed(
      HttpClient.HttpClient,
      HttpClient.make((req, url) => {
        if (req.method === "GET" && url.pathname === "/terminals") {
          const cwd = url.searchParams.get("cwd");
          const filtered = cwd ? serverTerminals.filter((t) => t.cwd === cwd) : serverTerminals;
          return Effect.succeed(
            HttpClientResponse.fromWeb(
              req,
              new Response(JSON.stringify({ terminals: filtered }), {
                status: 200,
                headers: { "content-type": "application/json" },
              }),
            ),
          );
        }
        if (req.method === "PUT" && url.pathname.startsWith("/terminals/")) {
          const id = decodeURIComponent(url.pathname.slice("/terminals/".length));
          const created = makeTerminalInfo(id, { cwd: repoPath });
          if (!running().includes(id)) serverTerminals = [...serverTerminals, created];
          return Effect.succeed(
            HttpClientResponse.fromWeb(
              req,
              new Response(JSON.stringify(created), {
                status: 200,
                headers: { "content-type": "application/json" },
              }),
            ),
          );
        }
        if (req.method === "DELETE" && url.pathname.startsWith("/terminals/")) {
          const id = decodeURIComponent(url.pathname.slice("/terminals/".length));
          serverTerminals = serverTerminals.filter((t) => t.terminalId !== id);
          return Effect.succeed(HttpClientResponse.fromWeb(req, new Response("", { status: 204 })));
        }
        return Effect.succeed(HttpClientResponse.fromWeb(req, new Response("", { status: 204 })));
      }),
    ),
  ).pipe(Layer.provideMerge(TestHost.layer()));

  await Effect.gen(function* () {
    const play = yield* HtmlPlay.make(AppLiveTerm, {});
    const buttons = (state: { readonly open: boolean; readonly terminalRunning: boolean }) =>
      ShowPanelButtons({ state: { full: false, ...state } });
    yield* play.expectMount(buttons({ open: false, terminalRunning: false }));

    yield* play.mounted(ShowPanelButtons, togglePanel);
    yield* play.click(launcherButton("ターミナル"));
    yield* play.expectMount(AttachTerminal({ terminalId: "terminal-1", takesKeyboard: true }));
    yield* play.expectMount(buttons({ open: true, terminalRunning: true }));
    yield* play.mounted(ShowSidePanel, SidePanelAction.ClickedNewTerminal());
    yield* play.expectMount(AttachTerminal({ terminalId: "terminal-2", takesKeyboard: true }));
    expect(running()).toEqual(["terminal-1", "terminal-2"]);

    // Closing the panel leaves both running, and opening it shows the one it was on
    yield* play.mounted(ShowPanelButtons, togglePanel);
    yield* play.expect(HtmlLocator.role("region", { name: "ターミナル" })).toBeAbsent();
    yield* play.expectMount(buttons({ open: false, terminalRunning: true }));
    yield* play.mounted(ShowPanelButtons, togglePanel);
    yield* play.expectMount(AttachTerminal({ terminalId: "terminal-2", takesKeyboard: true }));
    expect(running()).toEqual(["terminal-1", "terminal-2"]);

    yield* play.mounted(ShowSidePanel, SidePanelAction.ClosedTab({ tab: "terminal-2" }));
    yield* play.expectMount(AttachTerminal({ terminalId: "terminal-1", takesKeyboard: true }));
    expect(running()).toEqual(["terminal-1"]);
    yield* play.mounted(ShowSidePanel, SidePanelAction.ClosedTab({ tab: "terminal-1" }));
    yield* play.expect(launcherButton("ターミナル")).toExist();
    yield* play.expectMount(buttons({ open: true, terminalRunning: false }));
    expect(running()).toEqual([]);
  }).pipe(Effect.scoped, Effect.provide(PlatformTest), Effect.runPromise);
});
