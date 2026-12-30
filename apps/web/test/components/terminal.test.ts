import { expect, test } from "bun:test";
import type { TerminalInfo } from "@hiramake/protocol";
import { Effect, Layer } from "effect";
import { HttpClient, HttpClientResponse } from "effect/http";
import { Component } from "effect/ui";
import { HtmlLocator, HtmlPlay, HtmlScene } from "effect/ui/html/testing";
import { Locator, TestHost } from "effect/ui/testing";
import { PaneAction, SidebarAction } from "@hiramake/protocol/window";
import { HiramakeClient } from "../../src/services/HiramakeClient";
import { AppNoDeps } from "../../src/components/app/App";
import { autoTabId } from "../../src/components/app/lib/panes";
import { ShowPane } from "../../src/components/app/lib/windowParts";
import { PaneViewNoDeps } from "../../src/components/app/PaneView";
import { SidebarNoDeps } from "../../src/components/app/Sidebar";
import { ToolbarButtonsEvents, ToolbarButtonsNoDeps } from "../../src/components/app/ToolbarButtons";
import { CommandError, OpenInTerminal, ShowToast } from "../../src/services/Commands";
import { AddPassageComment } from "../../src/services/PassageComments";
import { SelectionComment, SelectionCommentEvents } from "../../src/components/comment/SelectionComment";
import { workbenchConnection } from "../../src/fixtures/connection";
import { liveThreadsLayer, liveWorkspaceLayer } from "../../src/fixtures/live";
import {
  makeRepository,
  makeThread,
  makeWorkspace,
  makeWorktree,
  sampleProviderCatalog,
} from "../../src/fixtures/workspace";
import { ProviderModels } from "../../src/services/ProviderQueries";
import { AttachTerminal } from "../../src/components/terminal/lib/TerminalMounts";
import { TerminalPanelNoDeps } from "../../src/components/terminal/TerminalPanel";
import { TerminalPanelEvents } from "../../src/components/terminal/lib/TerminalPanelModel";
import { CloseTerminal, OpenTerminal, WorktreeTerminals } from "../../src/services/TerminalQueries";
import { NewThreadPanel } from "../../src/components/thread/NewThreadPanel";
import { SaveOpenTabs } from "../../src/services/OpenTabsStore";
import { makeTerminalInfo } from "../../src/fixtures/terminal";
import { unusedGitLayers, unusedRepositoryLayers } from "./lib/layers";
import { childProps, hasChild, paneKey, paneState, pickTool, tabKeys } from "./lib/scene";

const repoPath = "/Users/me/hiramake";
const wtPath = "/Users/me/wt/feat";
const workspace = makeWorkspace({
  lastSeq: 2,
  repositories: new Map([[repoPath, makeRepository(repoPath)]]),
  worktrees: new Map([[wtPath, makeWorktree(wtPath, repoPath, "feat/login")]]),
  threads: new Map([["t1", makeThread({ repositoryId: repoPath, worktreeId: wtPath, cwd: wtPath })]]),
});

/** The App on the worktree, with what the user does in one of its panes. */
const app = Effect.gen(function* () {
  const s = yield* HtmlScene.make(AppNoDeps, {});
  s.loaded("workspace", workspace).loaded("providerModels", { providers: sampleProviderCatalog });
  const inPane = (action: PaneAction, pane = "pane-0", path = wtPath) =>
    s.childEmit(PaneViewNoDeps, paneKey(path, pane), action).resolve(SaveOpenTabs, Component.noop);
  /** What the server says of the worktree's terminals, which it is asked for once there is a tab of one. */
  const running = (...terminals: ReadonlyArray<TerminalInfo>) => s.loaded("terminals", terminals);
  return { s, inPane, running };
});

const auto = autoTabId(wtPath);

test("App opens each terminal in a tab of its own, and ends it with the tab", () => {
  Effect.gen(function* () {
    const { s, inPane, running } = yield* app;
    const tabs = () => paneState(s, wtPath);
    inPane(pickTool("terminal"));
    running();
    expect(tabs()).toMatchObject({
      activeKey: "terminal-1",
      tabs: [{ key: auto }, { key: "terminal-1", title: "Terminal" }],
    });
    expect(childProps(s, TerminalPanelNoDeps)).toEqual({
      terminalId: "terminal-1",
      cwd: wtPath,
      title: "Terminal",
      composer: auto,
      connected: true,
      takesKeyboard: true,
    });

    inPane(pickTool("terminal"));
    expect(tabs()).toMatchObject({
      activeKey: "terminal-2",
      tabs: [{}, {}, { key: "terminal-2", title: "Terminal 2" }],
    });
    expect(childProps(s, TerminalPanelNoDeps).terminalId).toBe("terminal-2");

    // Closing a tab ends its shell; one that could not be ended has its tab back
    const close = () => inPane(PaneAction.ClosedTab({ key: "terminal-1" })).expectExact(CloseTerminal);
    close();
    expect(s.pending[0]?.command.args).toEqual({ terminalId: "terminal-1", cwd: wtPath });
    expect(tabKeys(s, wtPath)).toEqual([auto, "terminal-2"]);
    s.fail(CloseTerminal, new CommandError({ message: "still busy" })).resolve(SaveOpenTabs, Component.noop);
    expect(tabs()).toMatchObject({
      activeKey: "terminal-1",
      tabs: [{ key: auto }, { key: "terminal-2" }, { key: "terminal-1" }],
    });
    expect(childProps(s, SidebarNoDeps).error).toBe("still busy");
    close();
    s.resolve(CloseTerminal, Component.noop);

    // The tab of a shell that has ended closes too. The next terminal is not taken for it
    s.childEmit(TerminalPanelNoDeps, "terminal-2", TerminalPanelEvents.Exited())
      .resolve(SaveOpenTabs, Component.noop)
      .resolve(CloseTerminal, Component.noop);
    expect(tabKeys(s, wtPath)).toEqual([auto]);
    inPane(pickTool("terminal"));
    expect(tabKeys(s, wtPath)).toEqual([auto, "terminal-3"]);

    // Without the server, the shell would go on without its tab
    running();
    s.loaded("workspace", workspace, { waiting: true })
      .childEmit(PaneViewNoDeps, paneKey(wtPath), PaneAction.ClosedTab({ key: "terminal-3" }))
      .expectNone();
    expect(tabKeys(s, wtPath)).toEqual([auto, "terminal-3"]);
  }).pipe(Effect.scoped, Effect.runSync);
});

test("the app's shortcut shows the terminal last shown, or a new one, and goes back to the thread from it", () => {
  Effect.gen(function* () {
    const { s, inPane, running } = yield* app;
    const toggleTerminal = () =>
      s
        .childEmit(ToolbarButtonsNoDeps, "toolbar-buttons", ToolbarButtonsEvents.ToggledTerminal())
        .resolve(SaveOpenTabs, Component.noop);

    // The first one gets a pane of its own, beside the composer
    toggleTerminal();
    running();
    expect(paneState(s, wtPath, "pane-1")).toMatchObject({
      activeKey: "terminal-1",
      focused: true,
      tabs: [{ key: "terminal-1" }],
    });
    expect(childProps(s, TerminalPanelNoDeps).takesKeyboard).toBe(true);
    toggleTerminal();
    expect(paneState(s, wtPath)).toMatchObject({ activeKey: auto, focused: true });
    expect(paneState(s, wtPath, "pane-1").focused).toBe(false);

    // Of several, it is the one shown last
    inPane(pickTool("terminal"), "pane-1");
    inPane(PaneAction.SelectedTab({ key: "terminal-1" }), "pane-1");
    inPane(pickTool("changes"), "pane-1");
    inPane(PaneAction.Focused());
    toggleTerminal();
    expect(paneState(s, wtPath, "pane-1")).toMatchObject({
      activeKey: "terminal-1",
      focused: true,
      tabs: [{ key: "terminal-1" }, { key: "terminal-2" }, { key: "changes" }],
    });

    // Among the thread's own tabs, it comes in front of the thread and goes behind it again
    inPane(PaneAction.DroppedTab({ key: "terminal-1", side: null }));
    expect(paneState(s, wtPath)).toMatchObject({ activeKey: "terminal-1", focused: true });
    toggleTerminal();
    expect(paneState(s, wtPath).activeKey).toBe(auto);
    toggleTerminal();
    expect(paneState(s, wtPath).activeKey).toBe("terminal-1");

    // The terminal in the sidebar's menu is an app of its own
    s.childEmit(SidebarNoDeps, SidebarAction.ClickedOpenInTerminal({ path: wtPath })).expectExact(OpenInTerminal);
    expect(s.pending[0]?.command.args).toEqual({ path: wtPath });
    s.resolve(OpenInTerminal, Component.noop);
  }).pipe(Effect.scoped, Effect.runSync);
});

test("App keeps the terminals' tabs for each worktree", () => {
  Effect.gen(function* () {
    const { s, inPane, running } = yield* app;
    inPane(pickTool("terminal"));
    running();
    expect(childProps(s, TerminalPanelNoDeps).takesKeyboard).toBe(true);

    // Another worktree has its own tabs, so no terminal starts there
    s.childEmit(SidebarNoDeps, SidebarAction.SelectedWorktree({ path: repoPath }));
    expect(tabKeys(s, repoPath)).toEqual([autoTabId(repoPath)]);
    expect(hasChild(s, TerminalPanelNoDeps)).toBe(false);

    // No two have the same id, in whatever worktree they are
    inPane(pickTool("terminal"), "pane-0", repoPath);
    running();
    expect(childProps(s, TerminalPanelNoDeps)).toMatchObject({ terminalId: "terminal-2", cwd: repoPath });

    s.childEmit(SidebarNoDeps, SidebarAction.SelectedWorktree({ path: wtPath }));
    running();
    // One that is only there with its worktree leaves the keyboard where it is
    expect(childProps(s, TerminalPanelNoDeps)).toMatchObject({
      terminalId: "terminal-1",
      cwd: wtPath,
      takesKeyboard: false,
    });
  }).pipe(Effect.scoped, Effect.runSync);
});

test("App tells the composers which terminals and run commands a message can name", () => {
  Effect.gen(function* () {
    const { s, inPane, running } = yield* app;
    const names = () => childProps(s, NewThreadPanel, auto).terminals;
    expect(names()).toEqual([]);
    inPane(pickTool("terminal"));
    running();
    inPane(pickTool("terminal"));
    running(
      makeTerminalInfo("terminal-2", { cwd: wtPath }),
      makeTerminalInfo("run-7f", { cwd: wtPath, run: { runId: "dev", name: "Dev server" }, status: "exited" }),
      makeTerminalInfo("terminal-1", { cwd: wtPath }),
      // Its tab is closed, so the user can't see which that would be.
      makeTerminalInfo("terminal-9", { cwd: wtPath }),
    );
    inPane(PaneAction.SelectedTab({ key: auto }));
    expect(names()).toEqual([
      { name: "terminal-1", title: "Terminal", run: null },
      { name: "terminal-2", title: "Terminal 2", run: null },
      { name: "run-dev", title: "Run: Dev server", run: "exited" },
    ]);
  }).pipe(Effect.scoped, Effect.runSync);
});

test("App writes a comment on a terminal in the thread behind it, and shows that one only to send it", () => {
  Effect.gen(function* () {
    const { s, inPane, running } = yield* app;
    inPane(pickTool("terminal"));
    running();
    const comment = { passage: "@terminal:terminal-1\n1 fail", comment: "why?", send: false };
    s.childEmit(TerminalPanelNoDeps, "terminal-1", TerminalPanelEvents.Commented(comment)).expectExact(
      AddPassageComment,
      ShowToast,
    );
    expect(s.pending[0]?.command.args).toEqual({ tabId: auto, comment });
    s.resolve(AddPassageComment, Component.noop).resolve(ShowToast, Component.noop);
    expect(paneState(s, wtPath).activeKey).toBe("terminal-1");
    s.childEmit(TerminalPanelNoDeps, "terminal-1", TerminalPanelEvents.Commented({ ...comment, send: true }))
      .resolve(SaveOpenTabs, Component.noop)
      .resolve(AddPassageComment, Component.noop);
    expect(paneState(s, wtPath).activeKey).toBe(auto);
  }).pipe(Effect.scoped, Effect.runSync);
});

const terminalProps = {
  terminalId: "terminal-1",
  cwd: "/tmp/repo",
  title: "Terminal",
  composer: "t1",
  connected: true,
  takesKeyboard: true,
};
const opened = makeTerminalInfo("terminal-1");
const attach = AttachTerminal({ terminalId: "terminal-1", takesKeyboard: true });

test("TerminalPanel opens its terminal, connects again when asked, and tells that the shell has ended", () => {
  Effect.gen(function* () {
    const s = yield* HtmlScene.make(TerminalPanelNoDeps, terminalProps);
    const alert = HtmlLocator.role("alert");
    s.expectExact(OpenTerminal).expect(Locator.text("Starting terminal…")).toExist();
    expect(s.pending[0]?.command.args).toEqual({ terminalId: "terminal-1", cwd: "/tmp/repo" });
    s.resolve(OpenTerminal, opened).expectMount(attach).mounted(AttachTerminal, { _tag: "Connected" });

    s.mounted(AttachTerminal, { _tag: "Disconnected" })
      .expect(alert)
      .toHaveText(/Disconnected from terminal\./)
      .click(HtmlLocator.role("button", { name: "Reconnect" }))
      .resolve(OpenTerminal, opened)
      .expectMount(attach)
      .expect(alert)
      .toBeAbsent();

    s.mounted(AttachTerminal, { _tag: "Exited" }).emitted(TerminalPanelEvents.Exited()).expectNone();
  }).pipe(Effect.scoped, Effect.runSync);
});

test("TerminalPanel passes on a comment on what is selected in it, and offers none without a composer", () => {
  Effect.gen(function* () {
    const s = yield* HtmlScene.make(TerminalPanelNoDeps, terminalProps);
    s.resolve(OpenTerminal, opened);
    s.mounted(AttachTerminal, { _tag: "Connected" });
    expect(childProps(s, SelectionComment)).toEqual({
      source: { _tag: "Terminal", terminalId: "terminal-1", name: "terminal-1", title: "Terminal" },
      composer: "t1",
    });
    const comment = { passage: "@terminal:terminal-1\n1 fail", comment: "why?", send: false };
    s.childEmit(SelectionComment, "comment", SelectionCommentEvents.Commented(comment)).emitted(
      TerminalPanelEvents.Commented(comment),
    );
    s.props({ ...terminalProps, composer: null });
    expect(hasChild(s, SelectionComment)).toBe(false);
  }).pipe(Effect.scoped, Effect.runSync);
});

test("TerminalPanel says why its terminal could not be opened, and tries again when asked", () => {
  Effect.gen(function* () {
    const s = yield* HtmlScene.make(TerminalPanelNoDeps, terminalProps);
    s.fail(OpenTerminal, new CommandError({ message: "no pty" }))
      .expect(HtmlLocator.role("alert"))
      .toHaveText(/no pty/)
      .click(HtmlLocator.role("button", { name: "Retry" }))
      .expect(HtmlLocator.role("alert"))
      .toBeAbsent()
      .resolve(OpenTerminal, opened)
      .expectMount(attach);
  }).pipe(Effect.scoped, Effect.runSync);
});

test("TerminalPanel waits for the server, and opens its terminal anew on one that was started again", () => {
  Effect.gen(function* () {
    const s = yield* HtmlScene.make(TerminalPanelNoDeps, { ...terminalProps, connected: false });
    s.expect(Locator.text("Waiting for server connection…"))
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
      .expect(HtmlLocator.role("button", { name: "Reconnect" }))
      .toBeDisabled()
      .props(terminalProps)
      .resolve(OpenTerminal, opened)
      // The user may be writing a message, which must not end up in the shell
      .expectMount(AttachTerminal({ terminalId: "terminal-1", takesKeyboard: false }));
  }).pipe(Effect.scoped, Effect.runSync);
});

test("App starts a shell for each terminal's tab, keeps it while another tab is shown, and ends it with the tab", async () => {
  const repoPath = "/tmp/term-app";
  const fakeWorkspace = makeWorkspace({
    lastSeq: 1,
    repositories: new Map([[repoPath, makeRepository(repoPath, { addedSeq: 1 })]]),
  });

  let serverTerminals: Array<TerminalInfo> = [];
  const running = () => serverTerminals.map((t) => t.terminalId);

  const AppLiveTerm = AppNoDeps.pipe(
    Component.provide(
      Layer.mergeAll(
        liveWorkspaceLayer(fakeWorkspace),
        liveThreadsLayer(() => []),
        ProviderModels.toLayer(() => Effect.succeed({ providers: sampleProviderCatalog })),
        WorktreeTerminals.layer.pipe(Layer.provide(HiramakeClient.layer)),
        OpenTerminal.layer.pipe(Layer.provide(HiramakeClient.layer)),
        CloseTerminal.layer.pipe(Layer.provide(HiramakeClient.layer)),
        unusedRepositoryLayers,
        unusedGitLayers,
      ),
    ),
  );

  const PlatformTest = Layer.mergeAll(
    workbenchConnection,
    Layer.succeed(
      HttpClient.HttpClient,
      HttpClient.make((req, url) => {
        if (req.method === "GET" && url.pathname === "/terminals") {
          const terminals = serverTerminals.filter(({ cwd }) => cwd === url.searchParams.get("cwd"));
          return Effect.succeed(HttpClientResponse.fromWeb(req, Response.json({ terminals })));
        }
        if (req.method === "PUT" && url.pathname.startsWith("/terminals/")) {
          const id = url.pathname.slice("/terminals/".length);
          const created = makeTerminalInfo(id, { cwd: repoPath });
          if (!running().includes(id)) serverTerminals = [...serverTerminals, created];
          return Effect.succeed(HttpClientResponse.fromWeb(req, Response.json(created)));
        }
        if (req.method === "DELETE" && url.pathname.startsWith("/terminals/")) {
          const id = url.pathname.slice("/terminals/".length);
          serverTerminals = serverTerminals.filter((t) => t.terminalId !== id);
          return Effect.succeed(HttpClientResponse.fromWeb(req, new Response("", { status: 204 })));
        }
        return Effect.succeed(HttpClientResponse.fromWeb(req, new Response("", { status: 204 })));
      }),
    ),
  ).pipe(Layer.provideMerge(TestHost.layer()));

  await Effect.gen(function* () {
    const play = yield* HtmlPlay.make(AppLiveTerm, {});
    const terminal = HtmlLocator.role("region", { name: "Terminal" });
    yield* play.mounted(ShowPane, pickTool("terminal"));
    yield* play.expectMount(AttachTerminal({ terminalId: "terminal-1", takesKeyboard: true }));
    yield* play.mounted(ShowPane, pickTool("terminal"));
    yield* play.expectMount(AttachTerminal({ terminalId: "terminal-2", takesKeyboard: true }));
    expect(running()).toEqual(["terminal-1", "terminal-2"]);

    // Behind another tab both go on, and the one that is picked is shown again
    yield* play.mounted(ShowPane, PaneAction.SelectedTab({ key: autoTabId(repoPath) }));
    yield* play.expect(terminal).toBeAbsent();
    yield* play.mounted(ShowPane, PaneAction.SelectedTab({ key: "terminal-2" }));
    yield* play.expectMount(AttachTerminal({ terminalId: "terminal-2", takesKeyboard: true }));
    expect(running()).toEqual(["terminal-1", "terminal-2"]);

    yield* play.mounted(ShowPane, PaneAction.ClosedTab({ key: "terminal-2" }));
    yield* play.expectMount(AttachTerminal({ terminalId: "terminal-1", takesKeyboard: true }));
    expect(running()).toEqual(["terminal-1"]);
    yield* play.mounted(ShowPane, PaneAction.ClosedTab({ key: "terminal-1" }));
    yield* play.expect(terminal).toBeAbsent();
    expect(running()).toEqual([]);
  }).pipe(Effect.scoped, Effect.provide(PlatformTest), Effect.runPromise);
});
