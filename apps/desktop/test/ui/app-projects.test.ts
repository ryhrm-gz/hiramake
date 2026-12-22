import { expect, test } from "bun:test";
import { emptyWorkspace } from "@hiramake/protocol";
import { Effect } from "effect";
import { Component } from "effect/ui";
import { HtmlLocator, HtmlScene } from "effect/ui/html/testing";
import { AppNoDeps } from "../../src/renderer/components/app/App";
import { SidebarEvents, SidebarNoDeps } from "../../src/renderer/components/app/Sidebar";
import { WorktreeViewNoDeps } from "../../src/renderer/components/app/WorktreeView";
import {
  AddProject,
  CommandError,
  ConfirmRemoveProject,
  CreateWorktree,
  PickDirectory,
  RemoveProject,
} from "../../src/renderer/services/Commands";
import { sampleProviderCatalog } from "../../src/renderer/fixtures/workspace";
import { SaveLayout } from "../../src/renderer/services/LayoutStore";
import { SaveOpenTabs } from "../../src/renderer/services/OpenTabsStore";
import { defaultLayout } from "../../src/renderer/state/Layout";
import { makeProject, makeThread, makeWorkspace, makeWorktree } from "./lib/builders";
import { childProps, sidePanelChildren } from "./lib/scene";

test("App shows initial connecting state before workspace loads", () => {
  Effect.gen(function* () {
    const s = yield* HtmlScene.make(AppNoDeps, {});
    s.keepPending("workspace")
      .keepPending("providerModels")
      .expect(HtmlLocator.role("heading", { name: "サーバーに接続中" }))
      .toExist();
    expect(childProps(s, SidebarNoDeps)).toMatchObject({
      connected: false,
      addingProject: false,
      projects: [],
    });
  }).pipe(Effect.scoped, Effect.runSync);
});

test("App shows empty state when connected with no projects, and adds a project via folder picker", () => {
  Effect.gen(function* () {
    const s = yield* HtmlScene.make(AppNoDeps, {});
    const selectFolderBtn = HtmlLocator.role("button", { name: "フォルダを選択…" });

    s.loaded("workspace", emptyWorkspace)
      .loaded("providerModels", { providers: sampleProviderCatalog })
      .expect(HtmlLocator.role("heading", { name: "プロジェクトがまだありません" }))
      .toExist()
      .expect(selectFolderBtn)
      .toBeDisabled(false)
      .click(selectFolderBtn)
      .expectExact(PickDirectory)
      .resolve(PickDirectory, null)
      .expectNone()
      .childEmit(SidebarNoDeps, SidebarEvents.ClickedAddProject())
      .expectExact(PickDirectory)
      .resolve(PickDirectory, "/Users/me/project")
      .expectExact(AddProject);
    expect(s.pending[0]?.command.args).toEqual({ cwd: "/Users/me/project" });

    s.resolve(AddProject, { cwd: "/Users/me/project", seq: 1 })
      .resolve(SaveLayout, Component.noop)
      .expect(HtmlLocator.role("heading", { name: "読み込み中…" }))
      .toExist();

    const updatedWorkspace = makeWorkspace({
      lastSeq: 1,
      projects: new Map([["/Users/me/project", makeProject("/Users/me/project", { addedSeq: 1 })]]),
    });
    // The new project's folder is selected and opens to a new-thread tab
    s.loaded("workspace", updatedWorkspace).expectBound({
      newThreads: ["auto:/Users/me/project"],
      ...sidePanelChildren("/Users/me/project"),
    });
    expect(childProps(s, SidebarNoDeps)).toMatchObject({
      connected: true,
      activePath: "/Users/me/project",
    });
    expect(childProps(s, WorktreeViewNoDeps, "worktree:/Users/me/project")).toMatchObject({
      activeKey: "auto:/Users/me/project",
      tabs: [{ key: "auto:/Users/me/project", title: "新しいスレッド" }],
    });
  }).pipe(Effect.scoped, Effect.runSync);
});

test("App shows a git error when the picked folder is not a repository", () => {
  Effect.gen(function* () {
    const s = yield* HtmlScene.make(AppNoDeps, {});
    s.loaded("workspace", emptyWorkspace)
      .loaded("providerModels", { providers: sampleProviderCatalog })
      .childEmit(SidebarNoDeps, SidebarEvents.ClickedAddProject())
      .resolve(PickDirectory, "/Users/me/plain")
      .fail(
        AddProject,
        new CommandError({
          message: "Git リポジトリではありません — 先に `git init` を実行してください (/Users/me/plain)",
        }),
      );
    expect(childProps(s, SidebarNoDeps).error).toMatch(/Git リポジトリではありません/);
    s.childEmit(SidebarNoDeps, SidebarEvents.DismissedError());
    expect(childProps(s, SidebarNoDeps).error).toBeNull();
  }).pipe(Effect.scoped, Effect.runSync);
});

test("App lists worktrees under projects, creates one with '+', collapses, and removes the project", () => {
  const t1 = makeThread({
    threadId: "t1",
    projectId: "/Users/me/hiramake",
    worktreeId: "/Users/me/hiramake/hiramake/k3j9x2",
    cwd: "/Users/me/hiramake/hiramake/k3j9x2",
    status: "running",
    createdSeq: 3,
    title: "Fix sidebar bug",
    pendingApprovals: [
      {
        requestId: "req-1",
        toolName: "Bash",
        inputJson: '{"command":"ls"}',
        reason: null,
        at: "2026-12-13T10:00:05.000Z",
      },
    ],
  });
  const workspace = makeWorkspace({
    lastSeq: 5,
    projects: new Map([
      ["/Users/me/hiramake", makeProject("/Users/me/hiramake", { addedSeq: 1 })],
      ["/Users/me/other", makeProject("/Users/me/other", { addedSeq: 4, branch: "develop" })],
    ]),
    worktrees: new Map([
      [
        "/Users/me/hiramake/hiramake/k3j9x2",
        makeWorktree("/Users/me/hiramake/hiramake/k3j9x2", "/Users/me/hiramake", "fix/sidebar"),
      ],
    ]),
    threads: new Map([[t1.threadId, t1]]),
  });

  Effect.gen(function* () {
    const s = yield* HtmlScene.make(AppNoDeps, {});

    // The worktree with the most recent thread is shown first
    s.loaded("workspace", workspace).loaded("providerModels", { providers: sampleProviderCatalog });
    expect(childProps(s, SidebarNoDeps)).toMatchObject({
      activePath: "/Users/me/hiramake/hiramake/k3j9x2",
      projects: [
        {
          cwd: "/Users/me/hiramake",
          collapsed: false,
          approvalCount: 1,
          worktrees: [
            { path: "/Users/me/hiramake", label: "main", isRoot: true },
            {
              path: "/Users/me/hiramake/hiramake/k3j9x2",
              label: "fix/sidebar",
              unnamed: false,
              runningCount: 1,
              approvalCount: 1,
            },
          ],
        },
        { cwd: "/Users/me/other", worktrees: [{ label: "develop" }] },
      ],
    });

    s.childEmit(SidebarNoDeps, SidebarEvents.ToggledProject({ cwd: "/Users/me/hiramake", open: false })).expectExact(
      SaveLayout,
    );
    expect(s.pending[0]?.command.args).toEqual({
      layout: { ...defaultLayout, collapsedProjects: ["/Users/me/hiramake"] },
    });
    s.resolve(SaveLayout, Component.noop);
    expect(childProps(s, SidebarNoDeps).projects[0]?.collapsed).toBe(true);
    s.childEmit(SidebarNoDeps, SidebarEvents.ToggledProject({ cwd: "/Users/me/hiramake", open: true })).resolve(
      SaveLayout,
      Component.noop,
    );
    expect(childProps(s, SidebarNoDeps).projects[0]?.collapsed).toBe(false);

    // '+' creates a worktree; it is selected once the event stream catches up
    s.childEmit(SidebarNoDeps, SidebarEvents.ClickedCreateWorktree({ projectCwd: "/Users/me/hiramake" })).expectExact(
      CreateWorktree,
    );
    expect(s.pending[0]?.command.args).toEqual({ projectCwd: "/Users/me/hiramake" });
    expect(childProps(s, SidebarNoDeps).projects[0]?.creating).toBe(true);

    s.resolve(CreateWorktree, { path: "/Users/me/hiramake/hiramake/new1", branch: "new1", seq: 6 })
      .resolve(SaveLayout, Component.noop)
      .expect(HtmlLocator.role("heading", { name: "読み込み中…" }))
      .toExist()
      .loaded(
        "workspace",
        makeWorkspace({
          ...workspace,
          lastSeq: 6,
          worktrees: new Map([
            ...workspace.worktrees,
            [
              "/Users/me/hiramake/hiramake/new1",
              makeWorktree("/Users/me/hiramake/hiramake/new1", "/Users/me/hiramake", "new1", 6),
            ],
          ]),
        }),
      )
      // The worktree shown before keeps its composer bound, so its draft survives
      .expectBound({
        newThreads: ["auto:/Users/me/hiramake/hiramake/k3j9x2", "auto:/Users/me/hiramake/hiramake/new1"],
        ...sidePanelChildren("/Users/me/hiramake/hiramake/k3j9x2", "/Users/me/hiramake/hiramake/new1"),
      });
    expect(childProps(s, SidebarNoDeps).activePath).toBe("/Users/me/hiramake/hiramake/new1");
    expect(childProps(s, SidebarNoDeps).projects[0]?.creating).toBe(false);
    expect(childProps(s, SidebarNoDeps).projects[0]?.worktrees[1]).toMatchObject({
      label: "新しいワークツリー",
      unnamed: true,
    });
    expect(childProps(s, WorktreeViewNoDeps, "worktree:/Users/me/hiramake/hiramake/new1")).toMatchObject({
      activeKey: "auto:/Users/me/hiramake/hiramake/new1",
    });

    s.childEmit(SidebarNoDeps, SidebarEvents.ClickedRemoveProject({ cwd: "/Users/me/hiramake" })).expectExact(
      ConfirmRemoveProject,
    );
    expect(s.pending[0]?.command.args).toEqual({ name: "hiramake" });
    expect(childProps(s, SidebarNoDeps).confirmingRemoval).toBe(true);

    // Cancelling does nothing
    s.resolve(ConfirmRemoveProject, false)
      .expectNone()
      .childEmit(SidebarNoDeps, SidebarEvents.ClickedRemoveProject({ cwd: "/Users/me/hiramake" }))
      .resolve(ConfirmRemoveProject, true)
      .expectExact(RemoveProject);
    expect(s.pending[0]?.command.args).toEqual({ cwd: "/Users/me/hiramake" });
    s.resolve(RemoveProject, { cwd: "/Users/me/hiramake" })
      .resolve(SaveOpenTabs, Component.noop)
      .resolve(SaveLayout, Component.noop);
  }).pipe(Effect.scoped, Effect.runSync);
});

test("App shows a worktree creation failure in the sidebar", () => {
  const workspace = makeWorkspace({
    lastSeq: 1,
    projects: new Map([["/Users/me/hiramake", makeProject("/Users/me/hiramake")]]),
  });
  Effect.gen(function* () {
    const s = yield* HtmlScene.make(AppNoDeps, {});
    s.loaded("workspace", workspace)
      .loaded("providerModels", { providers: sampleProviderCatalog })
      .childEmit(SidebarNoDeps, SidebarEvents.ClickedCreateWorktree({ projectCwd: "/Users/me/hiramake" }))
      .fail(
        CreateWorktree,
        new CommandError({ message: "Worktree を作成できませんでした: fatal: invalid reference: HEAD" }),
      );
    expect(childProps(s, SidebarNoDeps).error).toMatch(/invalid reference/);
    expect(childProps(s, SidebarNoDeps).activePath).toBe("/Users/me/hiramake");
  }).pipe(Effect.scoped, Effect.runSync);
});

test("App asks nothing of the server before it is connected", () => {
  Effect.gen(function* () {
    const s = yield* HtmlScene.make(AppNoDeps, {});
    s.keepPending("workspace")
      .keepPending("providerModels")
      .expect(HtmlLocator.role("heading", { name: "サーバーに接続中" }))
      .toExist();
    expect(childProps(s, SidebarNoDeps).connected).toBe(false);
    s.childEmit(SidebarNoDeps, SidebarEvents.ClickedAddProject())
      .childEmit(SidebarNoDeps, SidebarEvents.ClickedCreateWorktree({ projectCwd: "/Users/me/hiramake" }))
      .childEmit(SidebarNoDeps, SidebarEvents.ClickedRemoveProject({ cwd: "/Users/me/hiramake" }))
      .childEmit(SidebarNoDeps, SidebarEvents.ClickedRemoveWorktree({ path: "/Users/me/wt/feat" }))
      .expectNone();
  }).pipe(Effect.scoped, Effect.runSync);
});
