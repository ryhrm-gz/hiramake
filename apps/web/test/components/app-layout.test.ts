import { expect, test } from "bun:test";
import { Effect } from "effect";
import { Component } from "effect/ui";
import { HtmlScene } from "effect/ui/html/testing";
import { SidebarAction } from "@hiramake/protocol/window";
import { AppNoDeps } from "../../src/components/app/App";
import { AppMessage } from "../../src/components/app/lib/AppModel";
import { GitButtonNoDeps } from "../../src/components/app/GitButton";
import { PaneViewNoDeps } from "../../src/components/app/PaneView";
import { SidebarNoDeps } from "../../src/components/app/Sidebar";
import { CommandError, CopyText, OpenInEditor, OpenInTerminal, ShowToast } from "../../src/services/Commands";
import { newThreadTab, threadBesideTools } from "../../src/fixtures/panes";
import { makeRepository, makeThread, makeWorkspace, makeWorktree } from "../../src/fixtures/workspace";
import { GitDiffPanelNoDeps } from "../../src/components/git/GitDiffPanel";
import { RefreshAllPullRequests, RefreshPullRequest } from "../../src/services/PullRequestQueries";
import { PullMainWorktrees, RefreshAllWorktreeGit } from "../../src/services/GitQueries";
import { LookAtProjects } from "../../src/services/ProjectCommands";
import { RefreshProviderModels } from "../../src/services/ProviderQueries";
import { TerminalPanelNoDeps } from "../../src/components/terminal/TerminalPanel";
import { loadLayout, SaveLayout } from "../../src/services/LayoutStore";
import { defaultLayout, type Layout } from "../../src/state/Layout";
import { noOpenTabs } from "../../src/state/OpenTabs";
import { withSaved } from "../globals";
import { childProps, hasChild, loadedModels, paneState, tabKeys, worktreeChildren } from "./lib/scene";

test("loadLayout starts with the default layout when none is saved or it doesn't parse", () => {
  const layout: Layout = { collapsedRepositories: ["/repo"] };
  expect(withSaved(JSON.stringify(layout), loadLayout)).toEqual(layout);
  expect(withSaved(null, loadLayout)).toEqual(defaultLayout);
  expect(withSaved("{", loadLayout)).toEqual(defaultLayout);
  expect(withSaved(JSON.stringify({ collapsedRepositories: true }), loadLayout)).toEqual(defaultLayout);
});

test("App starts in the saved layout, with the saved tabs in their panes", () => {
  const path = "/Users/me/hiramake";
  Effect.gen(function* () {
    const s = yield* HtmlScene.make(AppNoDeps, {
      layout: { collapsedRepositories: [path] },
      openTabs: {
        ...noOpenTabs,
        panes: { [path]: threadBesideTools([newThreadTab("new-1")], ["changes", "terminal-1"]) },
        nextTabId: 2,
        nextPaneId: 2,
        nextTerminal: 2,
      },
    });
    s.loaded(
      "workspace",
      makeWorkspace({ lastSeq: 1, repositories: new Map([[path, makeRepository(path, { addedSeq: 1 })]]) }),
    )
      .loadedMany("providerModels", loadedModels)
      .loaded("terminals", []);
    expect(childProps(s, SidebarNoDeps).repositories[0]?.collapsed).toBe(true);
    expect(tabKeys(s, path)).toEqual(["new-1"]);
    expect(paneState(s, path, "pane-1")).toMatchObject({
      activeKey: "changes",
      tabs: [{ key: "changes" }, { key: "terminal-1" }],
      top: true,
      alone: false,
    });
    expect(childProps(s, GitDiffPanelNoDeps).active).toBe(true);
    // A terminal's shell starts only once its tab is shown
    expect(hasChild(s, TerminalPanelNoDeps)).toBe(false);

    // A repository that is folded or unfolded is kept
    s.childEmit(SidebarNoDeps, SidebarAction.ToggledRepository({ cwd: path, open: true })).expectExact(SaveLayout);
    expect(s.pending[0]?.command.args).toEqual({ layout: defaultLayout });
    s.resolve(SaveLayout, Component.noop);
  }).pipe(Effect.scoped, Effect.runSync);
});

test("App triggers external editor, terminal, and copy path actions, and reads again when its window gets the focus", () => {
  const repoPath = "/Users/me/hiramake";
  const wtPath = "/Users/me/wt/feat";
  const workspace = makeWorkspace({
    lastSeq: 2,
    repositories: new Map([[repoPath, makeRepository(repoPath, { addedSeq: 1 })]]),
    worktrees: new Map([[wtPath, makeWorktree(wtPath, repoPath, "feat/login")]]),
    threads: new Map([
      [
        "t1",
        makeThread({
          threadId: "t1",
          repositoryId: repoPath,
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
      .loadedMany("providerModels", loadedModels)
      .expectBound({ newThreads: [`auto:${wtPath}`], ...worktreeChildren(wtPath) });
    expect(childProps(s, SidebarNoDeps).activePath).toBe(wtPath);
    expect(paneState(s, wtPath)).toMatchObject({ activeKey: `auto:${wtPath}`, focused: true, top: true, alone: true });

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
      title: "Copied path",
      description: wtPath,
    });
    s.resolve(ShowToast, Component.noop);

    // Window focus refreshes watched git queries, the models and the pull requests, and asks the server to pull the main
    // worktrees and to look at the projects
    s.fireWindow("focus")
      .expectExact(
        RefreshAllWorktreeGit,
        RefreshAllPullRequests,
        PullMainWorktrees,
        LookAtProjects,
        RefreshProviderModels,
        RefreshPullRequest,
      )
      .resolve(RefreshAllWorktreeGit, Component.noop)
      .resolve(RefreshAllPullRequests, Component.noop)
      .resolve(PullMainWorktrees, Component.noop)
      .resolve(LookAtProjects, Component.noop)
      .resolve(RefreshProviderModels, Component.noop)
      .resolve(RefreshPullRequest, Component.noop);
  }).pipe(Effect.scoped, Effect.runSync);
});

test("App suspends active pane DOM when the window stays hidden and restores immediately when visible", () => {
  const path = "/Users/me/hiramake";
  Effect.gen(function* () {
    const s = yield* HtmlScene.make(AppNoDeps, {
      openTabs: {
        ...noOpenTabs,
        panes: { [path]: threadBesideTools([newThreadTab("new-1")], ["changes"]) },
        nextTabId: 2,
        nextPaneId: 2,
        nextTerminal: 1,
      },
    });
    s.loaded(
      "workspace",
      makeWorkspace({ lastSeq: 1, repositories: new Map([[path, makeRepository(path, { addedSeq: 1 })]]) }),
    ).loadedMany("providerModels", loadedModels);

    expect(hasChild(s, PaneViewNoDeps)).toBe(true);
    expect(childProps(s, GitDiffPanelNoDeps).active).toBe(true);

    // Hiding schedules suspension; once suspended, active pane views unmount while bound children survive.
    s.subscription("window-visible", AppMessage.ChangedWindowVisible({ visible: false }));
    expect(hasChild(s, PaneViewNoDeps)).toBe(true);
    s.subscription("suspend-hidden", AppMessage.SuspendedHiddenWindow());
    expect(hasChild(s, PaneViewNoDeps)).toBe(false);
    s.expectBound({ newThreads: ["new-1"], changes: [path], ...worktreeChildren(path) });

    // Showing the window restores panes immediately.
    s.subscription("window-visible", AppMessage.ChangedWindowVisible({ visible: true }));
    expect(hasChild(s, PaneViewNoDeps)).toBe(true);
    expect(childProps(s, GitDiffPanelNoDeps).active).toBe(true);
  }).pipe(Effect.scoped, Effect.runSync);
});
