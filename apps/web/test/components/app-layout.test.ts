import { expect, test } from "bun:test";
import { Effect } from "effect";
import { Component } from "effect/ui";
import { HtmlScene } from "effect/ui/html/testing";
import {
  MIN_PANE_WIDTH,
  PanelButtonsAction,
  SidebarAction,
  type SidePanelTab,
  TabBarAction,
} from "@hiramake/protocol/window";
import { AppNoDeps } from "../../src/components/app/App";
import { PanelButtonsNoDeps } from "../../src/components/app/PanelButtons";
import { SidePanelEvents } from "../../src/components/app/lib/SidePanelModel";
import { SidePanelNoDeps } from "../../src/components/app/SidePanel";
import { GitButtonNoDeps } from "../../src/components/app/GitButton";
import { SidebarNoDeps } from "../../src/components/app/Sidebar";
import { WorktreeViewNoDeps } from "../../src/components/app/WorktreeView";
import { CommandError, CopyText, OpenInEditor, OpenInTerminal, ShowToast } from "../../src/services/Commands";
import { FilesPanelNoDeps } from "../../src/components/files/FilesPanel";
import {
  makeProject,
  makeThread,
  makeWorkspace,
  makeWorktree,
  sampleProviderCatalog,
} from "../../src/fixtures/workspace";
import { GitDiffPanelNoDeps } from "../../src/components/git/GitDiffPanel";
import { GitDiffPanelEvents } from "../../src/components/git/lib/GitDiffPanelModel";
import { AddPassageComment } from "../../src/services/PassageComments";
import { RefreshAllPullRequests, RefreshPullRequest } from "../../src/services/PullRequestQueries";
import { PullMainWorktrees, RefreshAllWorktreeGit } from "../../src/services/GitQueries";
import { RefreshProviderModels } from "../../src/services/ProviderQueries";
import { TerminalPanelNoDeps } from "../../src/components/terminal/TerminalPanel";
import { SaveOpenTabs } from "../../src/services/OpenTabsStore";
import { NewThreadPanel, NewThreadPanelEvents } from "../../src/components/thread/NewThreadPanel";
import { loadLayout, SaveLayout } from "../../src/services/LayoutStore";
import { defaultLayout, type Layout } from "../../src/state/Layout";
import { withSaved } from "../globals";
import { childProps, hasChild, launcherButton, sidePanelChildren, togglePanel } from "./lib/scene";

test("loadLayout starts with the default layout when none is saved or it doesn't parse", () => {
  const layout: Layout = {
    ...defaultLayout,
    sidePanelOpen: true,
    sidePanelTabs: { "/repo": { items: ["terminal-1"], active: "terminal-1" } },
  };
  expect(withSaved(JSON.stringify(layout), loadLayout)).toEqual(layout);
  expect(withSaved(null, loadLayout)).toEqual(defaultLayout);
  expect(withSaved("{", loadLayout)).toEqual(defaultLayout);
  expect(withSaved(JSON.stringify({ sidePanelOpen: true }), loadLayout)).toEqual(defaultLayout);
});

test("App starts in the saved layout", () => {
  const path = "/Users/me/hiramake";
  Effect.gen(function* () {
    const s = yield* HtmlScene.make(AppNoDeps, {
      layout: {
        collapsedProjects: [path],
        sidePanelOpen: true,
        sidePanelFull: false,
        sidePanelWidth: 500,
        sidePanelTabs: { [path]: { items: ["changes", "terminal-1"], active: "changes" } },
        nextTerminal: 2,
      },
    });
    s.loaded(
      "workspace",
      makeWorkspace({ lastSeq: 1, projects: new Map([[path, makeProject(path, { addedSeq: 1 })]]) }),
    ).loaded("providerModels", { providers: sampleProviderCatalog });
    expect(childProps(s, SidebarNoDeps).projects[0]?.collapsed).toBe(true);
    expect(childProps(s, SidePanelNoDeps)).toEqual({
      open: true,
      tabs: { items: ["changes", "terminal-1"], active: "changes" },
      width: 500,
    });
    expect(childProps(s, GitDiffPanelNoDeps).active).toBe(true);
    expect(hasChild(s, TerminalPanelNoDeps)).toBe(false);
  }).pipe(Effect.scoped, Effect.runSync);
});

test("App opens the side panel beside the chat, resizes and closes it, and triggers external editor, terminal, and copy path actions", () => {
  const repoPath = "/Users/me/hiramake";
  const wtPath = "/Users/me/wt/feat";
  const featView = `worktree:${wtPath}`;
  const workspace = makeWorkspace({
    lastSeq: 2,
    projects: new Map([[repoPath, makeProject(repoPath, { addedSeq: 1 })]]),
    worktrees: new Map([[wtPath, makeWorktree(wtPath, repoPath, "feat/login")]]),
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
    expect(childProps(s, SidebarNoDeps).activePath).toBe(wtPath);

    expect(childProps(s, SidePanelNoDeps).open).toBe(false);
    expect(hasChild(s, FilesPanelNoDeps)).toBe(false);

    // The button at the top right opens it, on the list of what it can show
    const toggle = () =>
      s.childEmit(PanelButtonsNoDeps, "panel-buttons", togglePanel).resolve(SaveLayout, Component.noop);
    const buttons = { path: wtPath, connected: true, full: false, commands: [] };
    expect(childProps(s, PanelButtonsNoDeps)).toEqual({ ...buttons, open: false });
    toggle();
    expect(childProps(s, PanelButtonsNoDeps)).toEqual({ ...buttons, open: true });
    expect(childProps(s, SidePanelNoDeps)).toEqual({
      open: true,
      tabs: { items: [], active: null },
      width: defaultLayout.sidePanelWidth,
    });
    for (const name of ["変更", "プルリクエスト", "ファイル", "履歴", "リソース", "ターミナル"]) s.expect(launcherButton(name)).toExist();

    // What is picked there opens in a tab
    s.click(launcherButton("ファイル")).resolve(SaveLayout, Component.noop);
    expect(childProps(s, SidePanelNoDeps).tabs).toEqual({ items: ["files"], active: "files" });
    s.expect(launcherButton("ファイル")).toBeAbsent();
    expect(childProps(s, FilesPanelNoDeps, wtPath)).toEqual({ path: wtPath, connected: true, active: true });
    expect(hasChild(s, GitDiffPanelNoDeps)).toBe(false);

    // Its tabs switch what it shows, and leave the chat's tabs alone
    s.childEmit(SidePanelNoDeps, "side-panel", SidePanelEvents.SelectedTab({ tab: "changes" })).resolve(
      SaveLayout,
      Component.noop,
    );
    expect(childProps(s, GitDiffPanelNoDeps, wtPath)).toEqual({
      path: wtPath,
      connected: true,
      active: true,
      composer: `auto:${wtPath}`,
      threadId: null,
    });
    expect(hasChild(s, FilesPanelNoDeps)).toBe(false);
    expect(childProps(s, WorktreeViewNoDeps, featView)).toMatchObject({
      activeKey: `auto:${wtPath}`,
      tabs: [{ key: `auto:${wtPath}` }],
    });

    // Dragging its edge resizes it, down to its smallest width
    s.childEmit(SidePanelNoDeps, "side-panel", SidePanelEvents.Resized({ width: 700 }));
    expect(childProps(s, SidePanelNoDeps).width).toBe(700);
    s.childEmit(SidePanelNoDeps, "side-panel", SidePanelEvents.Resized({ width: 10 }));
    expect(childProps(s, SidePanelNoDeps).width).toBe(MIN_PANE_WIDTH);

    // The width is saved once the edge is let go, not at each step
    s.expectNone().childEmit(SidePanelNoDeps, "side-panel", SidePanelEvents.FinishedResizing()).expectExact(SaveLayout);
    expect(s.pending[0]?.command.args).toEqual({
      layout: {
        ...defaultLayout,
        sidePanelOpen: true,
        sidePanelWidth: MIN_PANE_WIDTH,
        sidePanelTabs: { [wtPath]: { items: ["files", "changes"], active: "changes" } },
      },
    });
    s.resolve(SaveLayout, Component.noop);

    // It stays active while it slides out, and reads nothing once it is gone
    toggle();
    expect(childProps(s, SidePanelNoDeps).open).toBe(false);
    expect(childProps(s, GitDiffPanelNoDeps).active).toBe(true);
    s.childEmit(SidePanelNoDeps, "side-panel", SidePanelEvents.Closed());
    expect(childProps(s, GitDiffPanelNoDeps).active).toBe(false);

    // It opens again on the tab it was closed on
    toggle();
    expect(childProps(s, SidePanelNoDeps)).toMatchObject({ open: true, tabs: { active: "changes" } });

    // Closing a tab shows its neighbour, and the last one brings the launcher back
    const close = (tab: SidePanelTab | null) =>
      s
        .childEmit(SidePanelNoDeps, "side-panel", SidePanelEvents.ClosedTab({ tab }))
        .resolve(SaveLayout, Component.noop);
    close("changes");
    expect(childProps(s, SidePanelNoDeps).tabs).toEqual({ items: ["files"], active: "files" });
    close("files");
    expect(childProps(s, SidePanelNoDeps)).toMatchObject({ open: true, tabs: { items: [], active: null } });

    // Closing the launcher closes the panel, which opens on it again
    close(null);
    expect(childProps(s, SidePanelNoDeps).open).toBe(false);
    toggle();
    s.childEmit(SidePanelNoDeps, "side-panel", SidePanelEvents.SelectedTab({ tab: "changes" })).resolve(
      SaveLayout,
      Component.noop,
    );
    expect(childProps(s, SidePanelNoDeps)).toMatchObject({ open: true, tabs: { active: "changes" } });

    expect(childProps(s, GitButtonNoDeps, `git:${wtPath}`)).toEqual({ path: wtPath, connected: true, running: null });

    // What the sidebar's menu of a worktree does
    s.childEmit(SidebarNoDeps, SidebarAction.ClickedOpenInEditor({ path: wtPath })).expectExact(OpenInEditor);
    expect(s.pending[0]?.command.args).toEqual({ path: wtPath });
    s.resolve(OpenInEditor, Component.noop);

    s.childEmit(SidebarNoDeps, SidebarAction.ClickedOpenInEditor({ path: wtPath })).fail(
      OpenInEditor,
      new CommandError({ message: "Editor failed to launch" }),
    );
    expect(childProps(s, SidebarNoDeps).error).toMatch(/Editor failed to launch/);
    s.childEmit(SidebarNoDeps, SidebarAction.DismissedError());
    expect(childProps(s, SidebarNoDeps).error).toBeNull();

    s.childEmit(SidebarNoDeps, SidebarAction.ClickedOpenInTerminal({ path: wtPath })).expectExact(OpenInTerminal);
    expect(s.pending[0]?.command.args).toEqual({ path: wtPath });
    s.resolve(OpenInTerminal, Component.noop);

    s.childEmit(SidebarNoDeps, SidebarAction.ClickedCopyPath({ path: wtPath })).expectExact(CopyText);
    expect(s.pending[0]?.command.args).toEqual({ text: wtPath });
    s.resolve(CopyText, { text: wtPath }).expectExact(ShowToast);
    expect(s.pending[0]?.command.args).toEqual({
      id: "copied-path",
      title: "パスをコピーしました",
      description: wtPath,
    });
    s.resolve(ShowToast, Component.noop);

    // Window focus refreshes watched git queries, the models and the pull requests, and asks the server to pull the main worktrees
    s.fireWindow("focus")
      .expectExact(
        RefreshAllWorktreeGit,
        RefreshAllPullRequests,
        PullMainWorktrees,
        RefreshProviderModels,
        RefreshPullRequest,
      )
      .resolve(RefreshAllWorktreeGit, Component.noop)
      .resolve(RefreshAllPullRequests, Component.noop)
      .resolve(PullMainWorktrees, Component.noop)
      .resolve(RefreshProviderModels, Component.noop)
      .resolve(RefreshPullRequest, Component.noop);
  }).pipe(Effect.scoped, Effect.runSync);
});

test("App makes the side panel full, with its tabs beside the threads', and gives it its size back", () => {
  const path = "/Users/me/hiramake";
  const view = `worktree:${path}`;
  Effect.gen(function* () {
    const s = yield* HtmlScene.make(AppNoDeps, {});
    s.loaded(
      "workspace",
      makeWorkspace({ lastSeq: 1, projects: new Map([[path, makeProject(path, { addedSeq: 1 })]]) }),
    )
      .loaded("providerModels", { providers: sampleProviderCatalog })
      .expectBound({ newThreads: [`auto:${path}`], ...sidePanelChildren(path) });
    const toggleFull = PanelButtonsAction.ToggledFull();
    const buttons = () => childProps(s, PanelButtonsNoDeps);
    const panel = () => childProps(s, WorktreeViewNoDeps, view).panel;
    const emit = (event: TabBarAction) => s.childEmit(WorktreeViewNoDeps, view, event);

    s.childEmit(PanelButtonsNoDeps, "panel-buttons", togglePanel)
      .resolve(SaveLayout, Component.noop)
      .click(launcherButton("変更"))
      .resolve(SaveLayout, Component.noop);
    expect(panel()).toBeNull();

    // Full, it takes the main pane over
    s.childEmit(PanelButtonsNoDeps, "panel-buttons", toggleFull).expectExact(SaveLayout);
    expect(s.pending[0]?.command.args).toMatchObject({ layout: { sidePanelOpen: true, sidePanelFull: true } });
    s.resolve(SaveLayout, Component.noop);
    expect(buttons()).toMatchObject({ open: true, full: true });
    expect(hasChild(s, SidePanelNoDeps)).toBe(false);
    expect(panel()).toEqual({
      tabs: { items: ["changes"], active: "changes" },
      front: true,
      order: [`auto:${path}`, "changes"],
    });
    expect(childProps(s, GitDiffPanelNoDeps).active).toBe(true);

    // A comment that is only added leaves the diff in front, and one that is sent goes with the composer
    const tabId = `auto:${path}`;
    const comment = { passage: "src/a.ts:1\n+a", comment: "why?", send: false };
    s.childEmit(GitDiffPanelNoDeps, path, GitDiffPanelEvents.Commented(comment)).expectExact(
      AddPassageComment,
      ShowToast,
    );
    expect(s.pending[0]?.command.args).toEqual({ tabId, comment });
    s.resolve(AddPassageComment, Component.noop).resolve(ShowToast, Component.noop);
    expect(panel()?.front).toBe(true);
    s.childEmit(GitDiffPanelNoDeps, path, GitDiffPanelEvents.Commented({ ...comment, send: true })).expectExact(
      AddPassageComment,
    );
    s.resolve(AddPassageComment, Component.noop);
    expect(panel()?.front).toBe(false);
    emit(TabBarAction.SelectedPanelTab({ tab: "changes" })).resolve(SaveLayout, Component.noop);

    // A thread's tab comes in front of it, and it reads nothing behind
    emit(TabBarAction.SelectedTab({ key: `auto:${path}` })).resolve(SaveOpenTabs, Component.noop);
    expect(panel()?.front).toBe(false);
    expect(hasChild(s, GitDiffPanelNoDeps)).toBe(false);
    emit(TabBarAction.SelectedPanelTab({ tab: "files" })).resolve(SaveLayout, Component.noop);
    expect(panel()).toMatchObject({ tabs: { items: ["changes", "files"], active: "files" }, front: true });
    expect(childProps(s, FilesPanelNoDeps).active).toBe(true);

    // Back at its size, it is beside the chat with the same tabs
    s.childEmit(PanelButtonsNoDeps, "panel-buttons", toggleFull).resolve(SaveLayout, Component.noop);
    expect(buttons()).toMatchObject({ open: true, full: false });
    expect(panel()).toBeNull();
    expect(childProps(s, SidePanelNoDeps)).toMatchObject({
      open: true,
      tabs: { items: ["changes", "files"], active: "files" },
    });

    // Full and out of tabs, closing the launcher closes the panel and leaves the thread
    s.childEmit(PanelButtonsNoDeps, "panel-buttons", toggleFull).resolve(SaveLayout, Component.noop);
    for (const tab of ["files", "changes", null] as const) {
      emit(TabBarAction.ClosedPanelTab({ tab })).resolve(SaveLayout, Component.noop);
    }
    expect(panel()).toBeNull();
    expect(buttons().open).toBe(false);
  }).pipe(Effect.scoped, Effect.runSync);
});

test("App keeps the order that the threads' tabs and those of the full side panel are dragged to", () => {
  const path = "/Users/me/hiramake";
  const view = `worktree:${path}`;
  const threads = ["t1", "t2"].map((threadId, i) => makeThread({ threadId, cwd: path, createdSeq: i + 2 }));
  Effect.gen(function* () {
    const s = yield* HtmlScene.make(AppNoDeps, {
      openTabs: {
        tabs: { [path]: { items: threads.map(({ threadId }) => ({ _tag: "Thread" as const, threadId })), active: "t1" } },
        nextTabId: 1,
        fullTabOrders: {},
      },
      layout: {
        ...defaultLayout,
        sidePanelOpen: true,
        sidePanelFull: true,
        sidePanelTabs: { [path]: { items: ["changes", "files"], active: "changes" } },
      },
    });
    s.loaded(
      "workspace",
      makeWorkspace({
        lastSeq: 3,
        projects: new Map([[path, makeProject(path)]]),
        threads: new Map(threads.map((thread) => [thread.threadId, thread])),
      }),
    ).loaded("providerModels", { providers: sampleProviderCatalog });
    const emit = (event: TabBarAction) => s.childEmit(WorktreeViewNoDeps, view, event);
    const order = () => childProps(s, WorktreeViewNoDeps, view).panel?.order;
    const toggleFull = () =>
      s
        .childEmit(PanelButtonsNoDeps, "panel-buttons", PanelButtonsAction.ToggledFull())
        .resolve(SaveLayout, Component.noop);
    expect(order()).toEqual(["t1", "t2", "changes", "files"]);

    // A tab of the panel goes between the threads', and one of its own past another
    emit(TabBarAction.MovedTab({ key: "files", to: 1 })).expectExact(SaveOpenTabs, SaveLayout);
    expect(s.pending[0]?.command.args).toMatchObject({
      openTabs: { fullTabOrders: { [path]: ["t1", "files", "t2", "changes"] } },
    });
    expect(s.pending[1]?.command.args).toMatchObject({
      layout: { sidePanelTabs: { [path]: { items: ["files", "changes"], active: "changes" } } },
    });
    s.resolve(SaveOpenTabs, Component.noop).resolve(SaveLayout, Component.noop);
    expect(order()).toEqual(["t1", "files", "t2", "changes"]);

    // Beside the chat the threads' are moved among themselves, and the panel's keep their places between them
    toggleFull();
    emit(TabBarAction.MovedTab({ key: "t2", to: 0 })).expectExact(SaveOpenTabs).resolve(SaveOpenTabs, Component.noop);
    toggleFull();
    expect(order()).toEqual(["t2", "files", "t1", "changes"]);

    // A composer takes the place of its thread, and a tab that is opened again comes last
    emit(TabBarAction.SelectedTab({ key: "t2" })).resolve(SaveOpenTabs, Component.noop);
    emit(TabBarAction.ClickedReplaceThread()).resolve(SaveOpenTabs, Component.noop);
    expect(order()).toEqual(["new-1", "files", "t1", "changes"]);
    emit(TabBarAction.ClosedPanelTab({ tab: "files" }))
      .expectExact(SaveLayout, SaveOpenTabs)
      .resolve(SaveLayout, Component.noop)
      .resolve(SaveOpenTabs, Component.noop);
    emit(TabBarAction.SelectedPanelTab({ tab: "files" })).resolve(SaveLayout, Component.noop);
    expect(order()).toEqual(["new-1", "t1", "changes", "files"]);

    // A thread that starts while something is left in its composer comes right after it
    emit(TabBarAction.MovedTab({ key: "changes", to: 1 }))
      .resolve(SaveOpenTabs, Component.noop)
      .resolve(SaveLayout, Component.noop);
    emit(TabBarAction.SelectedTab({ key: "new-1" })).resolve(SaveOpenTabs, Component.noop);
    s.childEmit(NewThreadPanel, "new-1", NewThreadPanelEvents.Started({ threadId: "t3", draftLeft: true })).resolve(
      SaveOpenTabs,
      Component.noop,
    );
    expect(order()).toEqual(["new-1", "t3", "changes", "t1", "files"]);
  }).pipe(Effect.scoped, Effect.runSync);
});
