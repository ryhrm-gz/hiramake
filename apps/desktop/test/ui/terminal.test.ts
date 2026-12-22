import { expect, test } from "bun:test";
import type { TerminalInfo } from "@hiramake/protocol";
import { Effect, Layer } from "effect";
import { HttpClient, HttpClientResponse } from "effect/http";
import { Component } from "effect/ui";
import { Dialog, Tabs } from "effect/ui/kit";
import type { Html } from "effect/ui/html";
import { HtmlLocator, HtmlPlay, HtmlScene } from "effect/ui/html/testing";
import { Locator, TestHost } from "effect/ui/testing";
import { HiramakeClient } from "../../src/renderer/services/HiramakeClient";
import { AppNoDeps } from "../../src/renderer/components/app/App";
import { BranchMenuEvents, BranchMenuNoDeps } from "../../src/renderer/components/app/BranchMenu";
import { RevealSelected } from "../../src/renderer/components/kit/lib/RevealSelected";
import { SidebarEvents, SidebarNoDeps } from "../../src/renderer/components/app/Sidebar";
import { WorktreeViewNoDeps } from "../../src/renderer/components/app/WorktreeView";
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
} from "../../src/renderer/services/Commands";
import { DesktopBridge } from "../../src/renderer/services/DesktopBridge";
import { liveThreadsLayer, liveWorkspaceLayer } from "../../src/renderer/fixtures/live";
import { sampleProviderCatalog } from "../../src/renderer/fixtures/workspace";
import { ProviderModels } from "../../src/renderer/services/ProviderQueries";
import { DragDrawerEdge, DrawerEdgeDrag } from "../../src/renderer/components/terminal/lib/DragDrawerEdge";
import { TerminalDrawerEvents } from "../../src/renderer/components/terminal/lib/TerminalDrawerModel";
import { AttachTerminal } from "../../src/renderer/components/terminal/lib/TerminalMounts";
import { TerminalDrawer } from "../../src/renderer/components/terminal/TerminalDrawer";
import { TerminalPanelNoDeps } from "../../src/renderer/components/terminal/TerminalPanel";
import { TerminalPanelEvents } from "../../src/renderer/components/terminal/lib/TerminalPanelModel";
import { CloseTerminal, CreateTerminal, WorktreeTerminals } from "../../src/renderer/services/TerminalQueries";
import { SaveLayout } from "../../src/renderer/services/LayoutStore";
import { defaultLayout } from "../../src/renderer/state/Layout";
import { makeProject, makeTerminalInfo, makeThread, makeWorkspace, makeWorktree } from "./lib/builders";
import { unusedGitLayers } from "./lib/layers";
import { childProps, closeDialog, drawerOpen, railButton, selectTab } from "./lib/scene";

test("App toggles bottom terminal drawer from its rail button and shortcuts without adding a tab", () => {
  const repoPath = "/Users/me/hiramake";
  const wtPath = "/Users/me/wt/feat";
  const featView = `worktree:${wtPath}`;
  const workspace = makeWorkspace({
    lastSeq: 2,
    projects: new Map([[repoPath, makeProject(repoPath)]]),
    worktrees: new Map([[wtPath, makeWorktree(wtPath, repoPath, "feat/login")]]),
    threads: new Map([["t1", makeThread({ projectId: repoPath, worktreeId: wtPath, cwd: wtPath })]]),
  });

  Effect.gen(function* () {
    const s = yield* HtmlScene.make(AppNoDeps, {});

    s.loaded("workspace", workspace).loaded("providerModels", { providers: sampleProviderCatalog });
    s.expect(railButton("ターミナル")).toHaveAttribute("aria-expanded", "false");
    expect(drawerOpen(s, wtPath)).toBe(false);

    s.click(railButton("ターミナル")).resolve(SaveLayout, Component.noop);
    s.expect(railButton("ターミナル")).toHaveAttribute("aria-expanded", "true");
    expect(childProps(s, WorktreeViewNoDeps, featView)?.tabs).toHaveLength(1);
    expect(drawerOpen(s, wtPath)).toBe(true);

    // The drawer is resized, and its panel picks a terminal and closes it, for the current worktree
    s.childEmit(TerminalDrawer, `terminal-drawer:${wtPath}`, TerminalDrawerEvents.Resized({ height: 360 }));
    expect(childProps(s, TerminalDrawer, `terminal-drawer:${wtPath}`).height).toBe(360);
    s.expectNone()
      .childEmit(TerminalDrawer, `terminal-drawer:${wtPath}`, TerminalDrawerEvents.FinishedResizing())
      .expectExact(SaveLayout);
    expect(s.pending[0]?.command.args).toEqual({
      layout: { ...defaultLayout, terminalDrawers: [wtPath], terminalHeight: 360 },
    });
    s.resolve(SaveLayout, Component.noop);
    s.childEmit(
      TerminalPanelNoDeps,
      `terminal:${wtPath}`,
      TerminalPanelEvents.SelectedTerminal({ terminalId: "term-1" }),
    )
      .childEmit(TerminalPanelNoDeps, `terminal:${wtPath}`, TerminalPanelEvents.Closed())
      .resolve(SaveLayout, Component.noop);
    s.expect(railButton("ターミナル")).toHaveAttribute("aria-expanded", "false");

    // Ctrl+` and Cmd+J toggle the drawer even while typing inside an editable field
    s.fireDocument("keydown", { key: "`", ctrl: true }).expectDefaultPrevented().resolve(SaveLayout, Component.noop);
    s.expect(railButton("ターミナル")).toHaveAttribute("aria-expanded", "true");
    s.fireDocument("keydown", { key: "j", meta: true, editable: true })
      .expectDefaultPrevented()
      .resolve(SaveLayout, Component.noop);
    s.expect(railButton("ターミナル")).toHaveAttribute("aria-expanded", "false");

    // Clicking the button opens and closes cleanly
    s.click(railButton("ターミナル")).resolve(SaveLayout, Component.noop);
    s.expect(railButton("ターミナル")).toHaveAttribute("aria-expanded", "true");
    s.click(railButton("ターミナル")).resolve(SaveLayout, Component.noop);
    s.expect(railButton("ターミナル")).toHaveAttribute("aria-expanded", "false");

    // External terminal launcher remains intact
    s.childEmit(BranchMenuNoDeps, `branch:${wtPath}`, BranchMenuEvents.ClickedOpenInTerminal()).expectExact(
      OpenInTerminal,
    );
    expect(s.pending[0]?.command.args).toEqual({ path: wtPath });
    s.resolve(OpenInTerminal, { path: wtPath });
  }).pipe(Effect.scoped, Effect.runSync);
});

test("App opens the terminal drawer in each worktree on its own and keeps it behind Settings", () => {
  const repoPath = "/Users/me/hiramake";
  const wtPath = "/Users/me/wt/feat";
  const workspace = makeWorkspace({
    lastSeq: 2,
    projects: new Map([[repoPath, makeProject(repoPath)]]),
    worktrees: new Map([[wtPath, makeWorktree(wtPath, repoPath, "feat/login")]]),
    threads: new Map([["t1", makeThread({ projectId: repoPath, worktreeId: wtPath, cwd: wtPath })]]),
  });

  Effect.gen(function* () {
    const s = yield* HtmlScene.make(AppNoDeps, {});

    s.loaded("workspace", workspace)
      .loaded("providerModels", { providers: sampleProviderCatalog })
      .click(railButton("ターミナル"))
      .resolve(SaveLayout, Component.noop);
    s.expect(railButton("ターミナル")).toHaveAttribute("aria-expanded", "true");
    s.childEmit(
      TerminalPanelNoDeps,
      `terminal:${wtPath}`,
      TerminalPanelEvents.SelectedTerminal({ terminalId: "term-feat" }),
    );

    // Another worktree's drawer stays closed, so no terminal starts there
    s.childEmit(SidebarNoDeps, SidebarEvents.SelectedWorktree({ path: repoPath }));
    s.expect(railButton("ターミナル")).toHaveAttribute("aria-expanded", "false");
    expect(drawerOpen(s, repoPath)).toBe(false);

    // Opened there, it has that worktree's terminals
    s.click(railButton("ターミナル")).resolve(SaveLayout, Component.noop);
    s.expect(railButton("ターミナル")).toHaveAttribute("aria-expanded", "true");
    expect(drawerOpen(s, repoPath)).toBe(true);
    s.childEmit(
      TerminalPanelNoDeps,
      `terminal:${repoPath}`,
      TerminalPanelEvents.SelectedTerminal({ terminalId: "term-main" }),
    );

    // Settings open over the drawer, which stays
    s.childEmit(SidebarNoDeps, SidebarEvents.ClickedSettings());
    expect(drawerOpen(s, repoPath)).toBe(true);
    s.childEmit(Dialog, "settings", closeDialog);
    s.expect(railButton("ターミナル")).toHaveAttribute("aria-expanded", "true");
    expect(drawerOpen(s, repoPath)).toBe(true);
    s.childEmit(TerminalPanelNoDeps, `terminal:${repoPath}`, TerminalPanelEvents.Closed()).resolve(
      SaveLayout,
      Component.noop,
    );
    s.expect(railButton("ターミナル")).toHaveAttribute("aria-expanded", "false");

    // The first worktree's is still open, on the terminal picked there
    s.childEmit(SidebarNoDeps, SidebarEvents.SelectedWorktree({ path: wtPath }));
    s.expect(railButton("ターミナル")).toHaveAttribute("aria-expanded", "true");
    expect(childProps(s, TerminalPanelNoDeps, `terminal:${wtPath}`).preferredTerminalId).toBe("term-feat");
  }).pipe(Effect.scoped, Effect.runSync);
});

test("TerminalDrawer holds its content while open, and reports the drag of its edge", () => {
  Effect.gen(function* () {
    const slots = (h: Html.H<never>) => ({ content: h.div.attr("data-testid", "slot").children("Content") });
    const edge = HtmlLocator.role("separator", { name: "ターミナルの高さを調整" });
    const s = yield* HtmlScene.make(TerminalDrawer, { open: true, height: 280 }, { slots });
    s.expect(Locator.testId("slot"))
      .toHaveText("Content")
      .expectMount(DragDrawerEdge())
      .mounted(DragDrawerEdge, DrawerEdgeDrag.Started())
      .expect(edge)
      .toHaveAttribute("class", /(^| )bg-bl/)
      .mounted(DragDrawerEdge, DrawerEdgeDrag.Moved({ height: 340 }))
      .emitted(TerminalDrawerEvents.Resized({ height: 340 }))
      .mounted(DragDrawerEdge, DrawerEdgeDrag.Ended())
      .emitted(TerminalDrawerEvents.FinishedResizing())
      .expect(edge)
      .toHaveAttribute("class", /hover:bg-bl/);

    const closed = yield* HtmlScene.make(TerminalDrawer, { open: false, height: 280 }, { slots });
    closed.expect(Locator.testId("slot")).toBeAbsent();
  }).pipe(Effect.scoped, Effect.runSync);
});

test("TerminalPanel auto-spawns when empty, handles mount events, Reconnect, and replaces a shell that had ended", () => {
  const t1 = makeTerminalInfo("term-1");
  const t2 = makeTerminalInfo("term-2");

  Effect.gen(function* () {
    const s = yield* HtmlScene.make(TerminalPanelNoDeps, {
      cwd: "/tmp/repo",
      connected: true,
      preferredTerminalId: null,
    });

    s.loaded("terminals", [])
      .expectExact(CreateTerminal)
      .resolve(CreateTerminal, t1)
      .emitted(TerminalPanelEvents.SelectedTerminal({ terminalId: "term-1" }))
      .loaded("terminals", [t1])
      .expectMount(RevealSelected({ selected: true, label: "zsh" }))
      .expectMount(AttachTerminal({ terminalId: "term-1" }))
      .mounted(AttachTerminal, { _tag: "Connected" });

    // Disconnecting shows Reconnect button and remounts on click
    s.mounted(AttachTerminal, { _tag: "Disconnected" })
      .expect(Locator.text("切断"))
      .toExist()
      .click(HtmlLocator.role("button", { name: "再接続" }))
      .expectMount(AttachTerminal({ terminalId: "term-1" }))
      .expect(Locator.text("切断"))
      .toBeAbsent();

    // A shell that had already ended when it was opened gives its place to a new one, and the drawer stays
    s.mounted(AttachTerminal, { _tag: "FoundExited" })
      .expectExact(CloseTerminal)
      .resolve(CloseTerminal, { terminalId: "term-1" })
      .expectExact(CreateTerminal)
      .resolve(CreateTerminal, t2)
      .emitted(TerminalPanelEvents.SelectedTerminal({ terminalId: "term-2" }))
      .loaded("terminals", [t2])
      .expectMount(RevealSelected({ selected: true, label: "zsh" }))
      .expectMount(AttachTerminal({ terminalId: "term-2" }));
  }).pipe(Effect.scoped, Effect.runSync);
});

test("TerminalPanel closes the tab of a shell that ends, and the drawer with the last one", () => {
  const t1 = makeTerminalInfo("term-1");
  const t2 = makeTerminalInfo("term-2");

  Effect.gen(function* () {
    const s = yield* HtmlScene.make(TerminalPanelNoDeps, {
      cwd: "/tmp/repo",
      connected: true,
      preferredTerminalId: null,
    });

    s.loaded("terminals", [t1, t2])
      .expectMount(RevealSelected({ selected: true, label: "zsh" }))
      .expectMount(RevealSelected({ selected: false, label: "zsh 2" }))
      .mounted(AttachTerminal, { _tag: "Connected" });

    // Its neighbor is shown in its place
    s.mounted(AttachTerminal, { _tag: "Exited" })
      .expectExact(CloseTerminal)
      .resolve(CloseTerminal, { terminalId: "term-1" })
      .emitted(TerminalPanelEvents.SelectedTerminal({ terminalId: "term-2" }))
      .loaded("terminals", [t2])
      .expectMount(AttachTerminal({ terminalId: "term-2" }))
      .mounted(AttachTerminal, { _tag: "Connected" });

    // The last one closes the drawer, and no new terminal starts
    s.mounted(AttachTerminal, { _tag: "Exited" })
      .expectExact(CloseTerminal)
      .resolve(CloseTerminal, { terminalId: "term-2" })
      .emitted(TerminalPanelEvents.SelectedTerminal({ terminalId: null }), TerminalPanelEvents.Closed())
      .loaded("terminals", [])
      .expectNone();
  }).pipe(Effect.scoped, Effect.runSync);
});

test("TerminalPanel supports multiple terminals, tab switching, neighbor kill, closing last without respawn, and Hide", () => {
  const t1 = makeTerminalInfo("term-1");
  const t2 = makeTerminalInfo("term-2");

  Effect.gen(function* () {
    const s = yield* HtmlScene.make(TerminalPanelNoDeps, {
      cwd: "/tmp/repo",
      connected: true,
      preferredTerminalId: null,
    });

    // Existing terminal -> does NOT auto-spawn
    s.loaded("terminals", [t1])
      .expectMount(RevealSelected({ selected: true, label: "zsh" }))
      .expectMount(AttachTerminal({ terminalId: "term-1" }))
      .mounted(AttachTerminal, { _tag: "Connected" });

    // The first terminal shows as the active tab before any is picked
    s.expect(HtmlLocator.role("tab", { name: "zsh" })).toHaveAttribute("aria-selected", "true");

    // '+' spawns a second terminal
    s.click(HtmlLocator.role("button", { name: "新しいターミナル" }))
      .expectExact(CreateTerminal)
      .resolve(CreateTerminal, t2)
      .emitted(TerminalPanelEvents.SelectedTerminal({ terminalId: "term-2" }))
      .loaded("terminals", [t1, t2])
      .expectMount(RevealSelected({ selected: true, label: "zsh 2" }))
      .expectMount(AttachTerminal({ terminalId: "term-2" }))
      .expect(HtmlLocator.role("tab", { name: "zsh 2" }))
      .toHaveAttribute("aria-selected", "true");

    // Switch back to first tab
    s.childEmit(Tabs, selectTab("term-1"))
      .emitted(TerminalPanelEvents.SelectedTerminal({ terminalId: "term-1" }))
      .expectMount(AttachTerminal({ terminalId: "term-1" }));

    // Hide closes drawer without calling CloseTerminal
    s.click(HtmlLocator.role("button", { name: "ターミナルを隠す" })).emitted(TerminalPanelEvents.Closed());

    // Kill first terminal -> switches to neighbor t2
    s.click(HtmlLocator.role("button", { name: "ターミナル zsh を終了" }))
      .expectExact(CloseTerminal)
      .resolve(CloseTerminal, { terminalId: "term-1" })
      .emitted(TerminalPanelEvents.SelectedTerminal({ terminalId: "term-2" }))
      .loaded("terminals", [t2])
      .expectMount(AttachTerminal({ terminalId: "term-2" }));

    // Kill last terminal -> emits SelectedTerminal(null) + Closed and does NOT re-auto-spawn on empty []
    s.click(HtmlLocator.role("button", { name: "ターミナル zsh を終了" }))
      .expectExact(CloseTerminal)
      .resolve(CloseTerminal, { terminalId: "term-2" })
      .emitted(TerminalPanelEvents.SelectedTerminal({ terminalId: null }), TerminalPanelEvents.Closed())
      .loaded("terminals", [])
      .expectNone();
  }).pipe(Effect.scoped, Effect.runSync);
});

test("App Play integrates bottom terminal drawer with /terminals API (auto-create, add tab, hide, reopen reuse, kill last)", async () => {
  const repoPath = "/tmp/term-app";
  const fakeWorkspace = makeWorkspace({
    lastSeq: 1,
    projects: new Map([[repoPath, makeProject(repoPath, { addedSeq: 1 })]]),
  });

  let nextId = 1;
  let serverTerminals: Array<TerminalInfo> = [];
  const requests: Array<{ method: string; path: string }> = [];

  const AppLiveTerm = AppNoDeps.pipe(
    Component.provide(
      Layer.mergeAll(
        liveWorkspaceLayer(fakeWorkspace),
        liveThreadsLayer(() => []),
        ProviderModels.toLayer(() => Effect.succeed({ providers: sampleProviderCatalog })),
        WorktreeTerminals.layer.pipe(Layer.provide(HiramakeClient.layer)),
        CreateTerminal.layer.pipe(Layer.provide(HiramakeClient.layer)),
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
    DesktopBridge.layer({
      serverUrl: "http://127.0.0.1:4100",
      serverToken: "token",
      defaultCwd: "/tmp",
      homeDir: null,
    }),
    Layer.succeed(
      HttpClient.HttpClient,
      HttpClient.make((req, url) => {
        requests.push({ method: req.method, path: url.pathname });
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
        if (req.method === "POST" && url.pathname === "/terminals") {
          const body =
            req.body._tag === "Uint8Array"
              ? (JSON.parse(req.body.text ?? new TextDecoder().decode(req.body.body)) as { cwd: string })
              : { cwd: repoPath };
          const created = makeTerminalInfo(`term-${nextId++}`, { cwd: body.cwd });
          serverTerminals = [...serverTerminals, created];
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
    const toggleBtn = railButton("ターミナル");
    const runningBadge = HtmlLocator.role("img", { name: "実行中のターミナルあり" });
    yield* play.expect(runningBadge).toBeAbsent();

    // Open drawer -> auto-creates term-1
    yield* play.click(toggleBtn);
    yield* play.expect(toggleBtn).toHaveAttribute("aria-expanded", "true");
    yield* play.expect(HtmlLocator.role("tab", { name: "zsh" })).toHaveAttribute("aria-selected", "true");
    expect(serverTerminals.map((t) => t.terminalId)).toEqual(["term-1"]);
    yield* play.expect(runningBadge).toExist();

    // Add second terminal via '+'
    yield* play.click(HtmlLocator.role("button", { name: "新しいターミナル" }));
    yield* play.expect(HtmlLocator.role("tab", { name: "zsh 2" })).toHaveAttribute("aria-selected", "true");
    expect(serverTerminals.map((t) => t.terminalId)).toEqual(["term-1", "term-2"]);

    // Hide drawer -> keeps both shells alive on server
    yield* play.click(HtmlLocator.role("button", { name: "ターミナルを隠す" }));
    yield* play.expect(toggleBtn).toHaveAttribute("aria-expanded", "false");
    yield* play.expect(HtmlLocator.role("region", { name: "ターミナル" })).toBeAbsent();
    expect(serverTerminals).toHaveLength(2);
    yield* play.expect(runningBadge).toExist();

    // Reopen drawer -> reuses existing terminals and preserves active tab term-2 without POST /terminals
    const postsBeforeReopen = requests.filter((r) => r.method === "POST").length;
    yield* play.click(toggleBtn);
    yield* play.expect(HtmlLocator.role("tab", { name: "zsh 2" })).toHaveAttribute("aria-selected", "true");
    expect(requests.filter((r) => r.method === "POST").length).toBe(postsBeforeReopen);

    // Kill zsh 2 -> switches to zsh
    yield* play.click(HtmlLocator.role("button", { name: "ターミナル zsh 2 を終了" }));
    yield* play.expect(HtmlLocator.role("tab", { name: "zsh" })).toHaveAttribute("aria-selected", "true");
    expect(serverTerminals.map((t) => t.terminalId)).toEqual(["term-1"]);

    // Kill last zsh -> closes drawer automatically
    yield* play.click(HtmlLocator.role("button", { name: "ターミナル zsh を終了" }));
    yield* play.expect(toggleBtn).toHaveAttribute("aria-expanded", "false");
    yield* play.expect(HtmlLocator.role("tablist", { name: "ターミナル一覧" })).toBeAbsent();
    yield* play.expect(runningBadge).toBeAbsent();
    expect(serverTerminals).toEqual([]);
  }).pipe(Effect.scoped, Effect.provide(PlatformTest), Effect.runPromise);
});

test("TerminalPanel says why a terminal could not start or end, and keeps its tab", () => {
  const t1 = makeTerminalInfo("term-1");
  Effect.gen(function* () {
    const s = yield* HtmlScene.make(TerminalPanelNoDeps, {
      cwd: "/tmp/repo",
      connected: true,
      preferredTerminalId: null,
    });
    const alert = HtmlLocator.role("alert");
    s.loaded("terminals", [t1])
      .mounted(AttachTerminal, { _tag: "Connected" })
      .expectMount(RevealSelected({ selected: true, label: "zsh" }))
      .click(HtmlLocator.role("button", { name: "新しいターミナル" }))
      .fail(CreateTerminal, new CommandError({ message: "no pty" }))
      .expect(alert)
      .toHaveText(/no pty/);

    const close = HtmlLocator.role("button", { name: "ターミナル zsh を終了" });
    s.click(close)
      .fail(CloseTerminal, new CommandError({ message: "still busy" }))
      .expect(alert)
      .toHaveText(/still busy/)
      .expect(HtmlLocator.role("tab", { name: "zsh" }))
      .toExist()
      // It can be closed again
      .click(close)
      .expectExact(CloseTerminal)
      .expect(alert)
      .toBeAbsent()
      .resolve(CloseTerminal, { terminalId: "term-1" })
      .emitted(TerminalPanelEvents.SelectedTerminal({ terminalId: null }), TerminalPanelEvents.Closed());
  }).pipe(Effect.scoped, Effect.runSync);
});
