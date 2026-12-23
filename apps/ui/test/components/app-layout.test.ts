import { expect, test } from "bun:test";
import { Effect } from "effect";
import { Component } from "effect/ui";
import { HtmlLocator, HtmlScene } from "effect/ui/html/testing";
import { Locator } from "effect/ui/testing";
import { AppNoDeps } from "../../src/components/app/App";
import { MIN_SIDE_PANEL_WIDTH, SidePanelEvents } from "../../src/components/app/lib/SidePanelModel";
import { SidePanelNoDeps } from "../../src/components/app/SidePanel";
import { BranchMenuEvents, BranchMenuNoDeps } from "../../src/components/app/BranchMenu";
import { SidebarEvents, SidebarNoDeps } from "../../src/components/app/Sidebar";
import { WorktreeViewNoDeps } from "../../src/components/app/WorktreeView";
import { CommandError, CopyText, OpenInEditor, OpenInTerminal, ShowToast } from "../../src/services/Commands";
import { FilesPanelNoDeps } from "../../src/components/files/FilesPanel";
import { sampleProviderCatalog } from "../../src/fixtures/workspace";
import { GitDiffPanelNoDeps } from "../../src/components/git/GitDiffPanel";
import { PullPrimaryBranches, RefreshAllWorktreeGit } from "../../src/services/GitQueries";
import { RefreshProviderModels } from "../../src/services/ProviderQueries";
import { TerminalDrawer } from "../../src/components/terminal/TerminalDrawer";
import { loadLayout, SaveLayout } from "../../src/services/LayoutStore";
import { defaultLayout, type Layout } from "../../src/state/Layout";
import { makeProject, makeThread, makeWorkspace, makeWorktree } from "./lib/builders";
import { childProps, hasChild, railButton, sidePanelChildren } from "./lib/scene";

/** Runs `load` with `saved` as what `localStorage` has under every key. */
const withSaved = <A>(saved: string | null, load: () => A): A => {
  const original = Object.getOwnPropertyDescriptor(globalThis, "localStorage");
  Object.defineProperty(globalThis, "localStorage", { configurable: true, value: { getItem: () => saved } });
  try {
    return load();
  } finally {
    if (original === undefined) Reflect.deleteProperty(globalThis, "localStorage");
    else Object.defineProperty(globalThis, "localStorage", original);
  }
};

test("loadLayout starts with the default layout when none is saved or it doesn't parse", () => {
  const layout: Layout = { ...defaultLayout, sidebarOpen: false, sidePanelOpen: true, terminalDrawers: ["/repo"] };
  expect(withSaved(JSON.stringify(layout), loadLayout)).toEqual(layout);
  expect(withSaved(null, loadLayout)).toEqual(defaultLayout);
  expect(withSaved("{", loadLayout)).toEqual(defaultLayout);
  expect(withSaved(JSON.stringify({ sidebarOpen: false }), loadLayout)).toEqual(defaultLayout);
});

test("App starts in the saved layout", () => {
  const path = "/Users/me/hiramake";
  Effect.gen(function* () {
    const s = yield* HtmlScene.make(AppNoDeps, {
      layout: {
        sidebarOpen: false,
        collapsedProjects: [path],
        sidePanelOpen: true,
        sidePanelTab: "changes",
        sidePanelWidth: 500,
        terminalDrawers: [path],
        terminalHeight: 360,
      },
    });
    s.loaded(
      "workspace",
      makeWorkspace({ lastSeq: 1, projects: new Map([[path, makeProject(path, { addedSeq: 1 })]]) }),
    )
      .loaded("providerModels", { providers: sampleProviderCatalog })
      .expect(HtmlLocator.role("button", { name: "サイドバー" }))
      .toHaveAttribute("aria-expanded", "false");
    expect(childProps(s, SidebarNoDeps).projects[0]?.collapsed).toBe(true);
    expect(childProps(s, SidePanelNoDeps)).toEqual({ open: true, peeking: false, tab: "changes", width: 500 });
    expect(childProps(s, GitDiffPanelNoDeps).active).toBe(true);
    expect(childProps(s, TerminalDrawer, `terminal-drawer:${path}`)).toEqual({ open: true, height: 360 });
  }).pipe(Effect.scoped, Effect.runSync);
});

test("App opens the side panel beside the chat, resizes and closes it, and triggers external editor, terminal, and copy path actions", () => {
  const repoPath = "/Users/me/hiramake";
  const wtPath = "/Users/me/wt/feat";
  const featView = `worktree:${wtPath}`;
  const workspace = makeWorkspace({
    lastSeq: 2,
    projects: new Map([[repoPath, makeProject(repoPath, { addedSeq: 1 })]]),
    worktrees: new Map([[wtPath, makeWorktree(wtPath, repoPath, "feat/login", 2)]]),
    threads: new Map([
      [
        "t1",
        makeThread({
          threadId: "t1",
          projectId: repoPath,
          worktreeId: wtPath,
          cwd: wtPath,
          createdSeq: 2,
          title: "Check git diff",
        }),
      ],
    ]),
  });

  Effect.gen(function* () {
    const s = yield* HtmlScene.make(AppNoDeps, {});

    s.loaded("workspace", workspace)
      .loaded("providerModels", { providers: sampleProviderCatalog })
      .expectBound({ newThreads: [`auto:${wtPath}`], ...sidePanelChildren(wtPath) });
    expect(childProps(s, SidebarNoDeps)?.activePath).toBe(wtPath);

    expect(childProps(s, SidePanelNoDeps).open).toBe(false);
    expect(childProps(s, FilesPanelNoDeps).active).toBe(false);
    for (const name of ["ターミナル", "変更", "ファイル", "履歴"]) s.expect(railButton(name)).toExist();

    // The button at the top right opens it on the files
    const toggle = HtmlLocator.role("button", { name: "サイドパネル" });
    s.expect(toggle)
      .toHaveAttribute("aria-expanded", "false")
      .click(toggle)
      .resolve(SaveLayout, Component.noop)
      .expect(toggle)
      .toHaveAttribute("aria-expanded", "true")
      .expect(railButton("ファイル"))
      .toBeAbsent()
      .expect(railButton("ターミナル"))
      .toExist();
    expect(childProps(s, SidePanelNoDeps)).toEqual({
      open: true,
      peeking: false,
      tab: "files",
      width: defaultLayout.sidePanelWidth,
    });
    expect(childProps(s, FilesPanelNoDeps, wtPath)).toEqual({ path: wtPath, connected: true, active: true });
    expect(hasChild(s, GitDiffPanelNoDeps)).toBe(false);

    // Its tabs switch what it shows, and leave the chat's tabs alone
    s.childEmit(SidePanelNoDeps, "side-panel", SidePanelEvents.SelectedTab({ tab: "changes" })).resolve(
      SaveLayout,
      Component.noop,
    );
    expect(childProps(s, GitDiffPanelNoDeps, wtPath)).toEqual({ path: wtPath, connected: true, active: true });
    expect(hasChild(s, FilesPanelNoDeps)).toBe(false);
    expect(childProps(s, WorktreeViewNoDeps, featView)).toMatchObject({
      activeKey: `auto:${wtPath}`,
      tabs: [{ key: `auto:${wtPath}` }],
    });

    // Dragging its edge resizes it, down to its smallest width
    s.childEmit(SidePanelNoDeps, "side-panel", SidePanelEvents.Resized({ width: 700 }));
    expect(childProps(s, SidePanelNoDeps).width).toBe(700);
    s.childEmit(SidePanelNoDeps, "side-panel", SidePanelEvents.Resized({ width: 10 }));
    expect(childProps(s, SidePanelNoDeps).width).toBe(MIN_SIDE_PANEL_WIDTH);

    // The width is saved once the edge is let go, not at each step
    s.expectNone().childEmit(SidePanelNoDeps, "side-panel", SidePanelEvents.FinishedResizing()).expectExact(SaveLayout);
    expect(s.pending[0]?.command.args).toEqual({
      layout: { ...defaultLayout, sidePanelOpen: true, sidePanelTab: "changes", sidePanelWidth: MIN_SIDE_PANEL_WIDTH },
    });
    s.resolve(SaveLayout, Component.noop);

    // It stays active while it slides out, and reads nothing once it is gone
    s.click(toggle).resolve(SaveLayout, Component.noop);
    expect(childProps(s, SidePanelNoDeps).open).toBe(false);
    expect(childProps(s, GitDiffPanelNoDeps).active).toBe(true);
    s.childEmit(SidePanelNoDeps, "side-panel", SidePanelEvents.Closed());
    expect(childProps(s, GitDiffPanelNoDeps).active).toBe(false);

    // It opens again on the tab it was closed on
    s.click(toggle).resolve(SaveLayout, Component.noop);
    expect(childProps(s, SidePanelNoDeps)).toMatchObject({ open: true, tab: "changes" });

    // So do the rail's buttons and the branch's menu, each on its own tab
    s.click(toggle)
      .resolve(SaveLayout, Component.noop)
      .click(railButton("ファイル"))
      .resolve(SaveLayout, Component.noop);
    expect(childProps(s, SidePanelNoDeps)).toMatchObject({ open: true, tab: "files" });
    s.click(toggle)
      .resolve(SaveLayout, Component.noop)
      .childEmit(BranchMenuNoDeps, `branch:${wtPath}`, BranchMenuEvents.ClickedChanges())
      .resolve(SaveLayout, Component.noop);
    expect(childProps(s, SidePanelNoDeps)).toMatchObject({ open: true, tab: "changes" });

    // External actions
    expect(childProps(s, BranchMenuNoDeps)).toEqual({
      path: wtPath,
      connected: true,
      running: null,
      hasSetup: false,
      setupRunning: false,
    });
    s.childEmit(BranchMenuNoDeps, `branch:${wtPath}`, BranchMenuEvents.ClickedOpenInEditor()).expectExact(OpenInEditor);
    expect(s.pending[0]?.command.args).toEqual({ path: wtPath });
    s.resolve(OpenInEditor, { path: wtPath });

    s.childEmit(BranchMenuNoDeps, `branch:${wtPath}`, BranchMenuEvents.ClickedOpenInEditor()).fail(
      OpenInEditor,
      new CommandError({ message: "Editor failed to launch" }),
    );
    expect(childProps(s, SidebarNoDeps)?.error).toMatch(/Editor failed to launch/);
    s.childEmit(SidebarNoDeps, SidebarEvents.DismissedError());
    expect(childProps(s, SidebarNoDeps)?.error).toBeNull();

    s.childEmit(BranchMenuNoDeps, `branch:${wtPath}`, BranchMenuEvents.ClickedOpenInTerminal()).expectExact(
      OpenInTerminal,
    );
    expect(s.pending[0]?.command.args).toEqual({ path: wtPath });
    s.resolve(OpenInTerminal, { path: wtPath });

    s.childEmit(BranchMenuNoDeps, `branch:${wtPath}`, BranchMenuEvents.ClickedCopyPath()).expectExact(CopyText);
    expect(s.pending[0]?.command.args).toEqual({ text: wtPath });
    s.resolve(CopyText, { text: wtPath }).expectExact(ShowToast);
    expect(s.pending[0]?.command.args).toEqual({
      id: "copied-path",
      title: "パスをコピーしました",
      description: wtPath,
    });
    s.resolve(ShowToast, Component.noop);

    // Window focus refreshes watched git queries and the models, and asks the server to pull the primary branches
    s.fireWindow("focus")
      .expectExact(RefreshAllWorktreeGit, PullPrimaryBranches, RefreshProviderModels)
      .resolve(RefreshAllWorktreeGit, Component.noop)
      .resolve(PullPrimaryBranches, Component.noop)
      .resolve(RefreshProviderModels, Component.noop);
  }).pipe(Effect.scoped, Effect.runSync);
});

test("App closes the sidebar, floats it while the pointer is at the left edge, and docks it again", () => {
  const path = "/Users/me/hiramake";
  Effect.gen(function* () {
    const s = yield* HtmlScene.make(AppNoDeps, {});
    s.loaded(
      "workspace",
      makeWorkspace({ lastSeq: 1, projects: new Map([[path, makeProject(path, { addedSeq: 1 })]]) }),
    )
      .loaded("providerModels", { providers: sampleProviderCatalog })
      .expectBound({ newThreads: [`auto:${path}`], ...sidePanelChildren(path) });

    const toggle = HtmlLocator.role("button", { name: "サイドバー" });
    const edge = Locator.testId("sidebar-edge");
    const frame = Locator.testId("sidebar-frame");
    const backdrop = Locator.testId("sidebar-backdrop");
    const sidebarOpen = () => childProps(s, WorktreeViewNoDeps, `worktree:${path}`).sidebarOpen;
    s.expect(toggle)
      .toHaveAttribute("aria-expanded", "true")
      .expect(edge)
      .toBeAbsent()
      .expect(frame)
      .toHaveAttribute("class", /(^| )top-0/)
      .expect(frame)
      .toHaveAttribute("class", /(^| )translate-x-0/);

    // Closed, it makes room for the main pane but stays mounted
    s.click(toggle)
      .resolve(SaveLayout, Component.noop)
      .expect(toggle)
      .toHaveAttribute("aria-expanded", "false")
      .expect(frame)
      .toHaveAttribute("class", /invisible/);
    expect(sidebarOpen()).toBe(false);
    expect(childProps(s, SidebarNoDeps).activePath).toBe(path);

    // The pointer at the edge brings it out over the main pane, but not its tabs, until it is elsewhere in the window
    s.fire(edge, "pointerenter", { pointerType: "mouse" })
      .expect(frame)
      .toHaveAttribute("class", /(^| )top-\[calc\(var\(--titlebar-height\)-1px\)\]/)
      .expect(frame)
      .toHaveAttribute("class", /(^| )translate-x-0/);
    expect(sidebarOpen()).toBe(false);
    s.fire(backdrop, "pointerenter", { pointerType: "mouse" })
      .expect(frame)
      .toHaveAttribute("class", /invisible/)
      .expect(backdrop)
      .toBeAbsent();

    // So does leaving for another window
    s.fire(edge, "pointerenter", { pointerType: "mouse" })
      .expect(backdrop)
      .toExist()
      .fireWindow("blur")
      .expect(frame)
      .toHaveAttribute("class", /invisible/);

    // An error, shown only in the sidebar, brings it out too
    s.childEmit(BranchMenuNoDeps, `branch:${path}`, BranchMenuEvents.ClickedOpenInEditor())
      .fail(OpenInEditor, new CommandError({ message: "Editor failed to launch" }))
      .expect(frame)
      .toHaveAttribute("class", /(^| )translate-x-0/)
      .childEmit(SidebarNoDeps, SidebarEvents.DismissedError())
      .expect(frame)
      .toHaveAttribute("class", /invisible/);

    // The toggle docks the floating sidebar
    s.fire(edge, "pointerenter", { pointerType: "mouse" })
      .click(toggle)
      .resolve(SaveLayout, Component.noop)
      .expect(toggle)
      .toHaveAttribute("aria-expanded", "true")
      .expect(edge)
      .toBeAbsent();
    expect(sidebarOpen()).toBe(true);
  }).pipe(Effect.scoped, Effect.runSync);
});

test("App floats the closed side panel while the pointer is at the right edge, and docks it", () => {
  const path = "/Users/me/hiramake";
  Effect.gen(function* () {
    const s = yield* HtmlScene.make(AppNoDeps, {});
    s.loaded(
      "workspace",
      makeWorkspace({ lastSeq: 1, projects: new Map([[path, makeProject(path, { addedSeq: 1 })]]) }),
    )
      .loaded("providerModels", { providers: sampleProviderCatalog })
      .expectBound({ newThreads: [`auto:${path}`], ...sidePanelChildren(path) });
    const panel = () => childProps(s, SidePanelNoDeps);
    const emit = (event: SidePanelEvents) => s.childEmit(SidePanelNoDeps, "side-panel", event);

    // Held out, it shows its content but leaves the chat's width, and so the rail, alone
    emit(SidePanelEvents.EnteredEdge());
    expect(panel()).toMatchObject({ open: false, peeking: true });
    expect(childProps(s, FilesPanelNoDeps).active).toBe(true);
    s.expect(railButton("ファイル")).toExist();

    // Its tabs switch what it shows without docking it
    emit(SidePanelEvents.SelectedTab({ tab: "changes" })).resolve(SaveLayout, Component.noop);
    expect(panel()).toMatchObject({ open: false, peeking: true, tab: "changes" });

    // The end of an earlier slide does not stop what it reads, and that of its own does
    emit(SidePanelEvents.Closed());
    expect(childProps(s, GitDiffPanelNoDeps).active).toBe(true);
    emit(SidePanelEvents.Left());
    expect(panel()).toMatchObject({ open: false, peeking: false });
    expect(childProps(s, GitDiffPanelNoDeps).active).toBe(true);
    emit(SidePanelEvents.Closed());
    expect(childProps(s, GitDiffPanelNoDeps).active).toBe(false);

    // Leaving for another window sends it away too
    emit(SidePanelEvents.EnteredEdge());
    s.fireWindow("blur");
    expect(panel().peeking).toBe(false);

    // The toggle docks the floating panel
    emit(SidePanelEvents.EnteredEdge());
    s.click(HtmlLocator.role("button", { name: "サイドパネル" })).resolve(SaveLayout, Component.noop);
    expect(panel()).toMatchObject({ open: true, peeking: false });
  }).pipe(Effect.scoped, Effect.runSync);
});
