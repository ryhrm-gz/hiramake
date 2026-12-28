import { expect, test } from "bun:test";
import { emptyWorkspace } from "@hiramake/protocol";
import { Effect } from "effect";
import { Component } from "effect/ui";
import { HtmlLocator, HtmlScene } from "effect/ui/html/testing";
import { Locator } from "effect/ui/testing";
import { SidebarAction } from "@hiramake/protocol/window";
import { AppNoDeps } from "../../src/components/app/App";
import { SidebarNoDeps } from "../../src/components/app/Sidebar";
import { WorktreeViewNoDeps } from "../../src/components/app/WorktreeView";
import {
  AddProject,
  AddProjectResult,
  ChangeProjectIcon,
  CommandError,
  ConfirmInitGit,
  ConfirmRemoveProject,
  CreateProject,
  CreateWorktree,
  PickDirectory,
  PickNewFolder,
  RemoveProject,
  RenameProject,
} from "../../src/services/Commands";
import {
  makeProject,
  makeThread,
  makeWorkspace,
  makeWorktree,
  sampleProviderCatalog,
} from "../../src/fixtures/workspace";
import { SaveLayout } from "../../src/services/LayoutStore";
import { SaveOpenTabs } from "../../src/services/OpenTabsStore";
import { defaultLayout } from "../../src/state/Layout";
import { childProps, sidePanelChildren } from "./lib/scene";

const createButton = HtmlLocator.role("button", { name: "プロジェクトを作成…" });
const addExistingButton = HtmlLocator.role("button", { name: "既存のフォルダを選択…" });

/** The App without a project, and with a server. */
const emptyApp = Effect.gen(function* () {
  const s = yield* HtmlScene.make(AppNoDeps, {});
  return s.loaded("workspace", emptyWorkspace).loaded("providerModels", { providers: sampleProviderCatalog });
});

test("App shows empty state when connected with no projects, and adds a project via folder picker", () => {
  Effect.gen(function* () {
    const s = yield* emptyApp;
    s.expect(HtmlLocator.role("heading", { name: "プロジェクトがまだありません" }))
      .toExist()
      .expect(addExistingButton)
      .toBeDisabled(false)
      .click(addExistingButton)
      .expectExact(PickDirectory)
      .expect(createButton)
      .toBeDisabled(true)
      .resolve(PickDirectory, null)
      .expectNone()
      .childEmit(SidebarNoDeps, SidebarAction.ClickedAddExistingProject())
      .expectExact(PickDirectory)
      .resolve(PickDirectory, "/Users/me/project")
      .expectExact(AddProject);
    expect(s.pending[0]?.command.args).toEqual({ cwd: "/Users/me/project", initGit: false });

    s.resolve(AddProject, AddProjectResult.Added({ cwd: "/Users/me/project", seq: 1 }))
      .resolve(SaveLayout, Component.noop)
      .expect(HtmlLocator.role("status").pipe(Locator.and(Locator.text("読み込み中…"))))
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

test("App creates a project in a new folder", () => {
  Effect.gen(function* () {
    const s = yield* emptyApp;
    s.click(createButton)
      .expectExact(PickNewFolder)
      .resolve(PickNewFolder, null)
      .expectNone()
      .childEmit(SidebarNoDeps, SidebarAction.ClickedCreateProject())
      .resolve(PickNewFolder, "/Users/me/new")
      .expectExact(CreateProject);
    expect(s.pending[0]?.command.args).toEqual({ cwd: "/Users/me/new" });
    expect(childProps(s, SidebarNoDeps).addingProject).toBe(true);

    s.fail(CreateProject, new CommandError({ message: "同じ名前のフォルダがあります" }));
    expect(childProps(s, SidebarNoDeps)).toMatchObject({
      addingProject: false,
      error: "同じ名前のフォルダがあります",
    });

    s.childEmit(SidebarNoDeps, SidebarAction.ClickedCreateProject())
      .resolve(PickNewFolder, "/Users/me/new")
      .resolve(CreateProject, { cwd: "/Users/me/new", seq: 1 })
      .resolve(SaveLayout, Component.noop)
      .expect(HtmlLocator.role("status").pipe(Locator.and(Locator.text("読み込み中…"))))
      .toExist();
    expect(childProps(s, SidebarNoDeps).error).toBeNull();
  }).pipe(Effect.scoped, Effect.runSync);
});

test("App makes a picked folder a repository only once the user agrees", () => {
  Effect.gen(function* () {
    const s = yield* emptyApp;
    const pick = () =>
      s
        .childEmit(SidebarNoDeps, SidebarAction.ClickedAddExistingProject())
        .resolve(PickDirectory, "/Users/me/plain")
        .resolve(AddProject, AddProjectResult.NeedsGit({ cwd: "/Users/me/plain", outerRepository: "/Users/me" }))
        .expectExact(ConfirmInitGit);
    pick();
    expect(s.pending[0]?.command.args).toEqual({ name: "plain", outerRepository: "/Users/me" });
    expect(childProps(s, SidebarNoDeps).addingProject).toBe(true);
    s.resolve(ConfirmInitGit, false).expectNone();
    expect(childProps(s, SidebarNoDeps)).toMatchObject({ addingProject: false, error: null });

    pick().resolve(ConfirmInitGit, true).expectExact(AddProject);
    expect(s.pending[0]?.command.args).toEqual({ cwd: "/Users/me/plain", initGit: true });
    s.fail(AddProject, new CommandError({ message: "git: command not found" }));
    expect(childProps(s, SidebarNoDeps).error).toBe("git: command not found");
    s.childEmit(SidebarNoDeps, SidebarAction.DismissedError());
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

    s.childEmit(SidebarNoDeps, SidebarAction.ToggledProject({ cwd: "/Users/me/hiramake", open: false })).expectExact(
      SaveLayout,
    );
    expect(s.pending[0]?.command.args).toEqual({
      layout: { ...defaultLayout, collapsedProjects: ["/Users/me/hiramake"] },
    });
    s.resolve(SaveLayout, Component.noop);
    expect(childProps(s, SidebarNoDeps).projects[0]?.collapsed).toBe(true);
    s.childEmit(SidebarNoDeps, SidebarAction.ToggledProject({ cwd: "/Users/me/hiramake", open: true })).resolve(
      SaveLayout,
      Component.noop,
    );
    expect(childProps(s, SidebarNoDeps).projects[0]?.collapsed).toBe(false);

    // '+' creates a worktree; it is selected once the event stream catches up
    s.childEmit(SidebarNoDeps, SidebarAction.ClickedCreateWorktree({ projectCwd: "/Users/me/hiramake" })).expectExact(
      CreateWorktree,
    );
    expect(s.pending[0]?.command.args).toEqual({ projectCwd: "/Users/me/hiramake" });
    expect(childProps(s, SidebarNoDeps).projects[0]?.creating).toBe(true);

    s.resolve(CreateWorktree, { path: "/Users/me/hiramake/hiramake/new1", branch: "new1", seq: 6 })
      .resolve(SaveLayout, Component.noop)
      .expect(HtmlLocator.role("status").pipe(Locator.and(Locator.text("読み込み中…"))))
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
              makeWorktree("/Users/me/hiramake/hiramake/new1", "/Users/me/hiramake", "new1", { createdSeq: 6 }),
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
      label: "新しい Worktree",
      unnamed: true,
    });
    expect(childProps(s, WorktreeViewNoDeps, "worktree:/Users/me/hiramake/hiramake/new1")).toMatchObject({
      activeKey: "auto:/Users/me/hiramake/hiramake/new1",
    });

    s.childEmit(SidebarNoDeps, SidebarAction.ClickedRemoveProject({ cwd: "/Users/me/hiramake" })).expectExact(
      ConfirmRemoveProject,
    );
    expect(s.pending[0]?.command.args).toEqual({ name: "hiramake" });
    expect(childProps(s, SidebarNoDeps).confirmingRemoval).toBe(true);

    // Cancelling does nothing
    s.resolve(ConfirmRemoveProject, false)
      .expectNone()
      .childEmit(SidebarNoDeps, SidebarAction.ClickedRemoveProject({ cwd: "/Users/me/hiramake" }))
      .resolve(ConfirmRemoveProject, true)
      .expectExact(RemoveProject);
    expect(s.pending[0]?.command.args).toEqual({ cwd: "/Users/me/hiramake" });
    s.resolve(RemoveProject, Component.noop).resolve(SaveOpenTabs, Component.noop).resolve(SaveLayout, Component.noop);
  }).pipe(Effect.scoped, Effect.runSync);
});

test("App renames a project, and goes by its new name from then on", () => {
  const cwd = "/Users/me/hiramake";
  const named = (name: string | null) =>
    makeWorkspace({ lastSeq: name === null ? 1 : 2, projects: new Map([[cwd, makeProject(cwd, { name })]]) });
  Effect.gen(function* () {
    const s = yield* HtmlScene.make(AppNoDeps, {});
    s.loaded("workspace", named(null)).loaded("providerModels", { providers: sampleProviderCatalog });
    expect(childProps(s, SidebarNoDeps).projects[0]?.name).toBe("hiramake");

    s.childEmit(SidebarNoDeps, SidebarAction.RenamedProject({ cwd, name: "ADE" })).expectExact(RenameProject);
    expect(s.pending[0]?.command.args).toEqual({ cwd, name: "ADE" });
    s.resolve(RenameProject, Component.noop).loaded("workspace", named("ADE"));
    expect(childProps(s, SidebarNoDeps).projects[0]?.name).toBe("ADE");
    s.childEmit(SidebarNoDeps, SidebarAction.ClickedRemoveProject({ cwd })).expectExact(ConfirmRemoveProject);
    expect(s.pending[0]?.command.args).toEqual({ name: "ADE" });
    s.resolve(ConfirmRemoveProject, false)
      .childEmit(SidebarNoDeps, SidebarAction.RenamedProject({ cwd, name: "" }))
      .fail(RenameProject, new CommandError({ message: "no server" }));
    expect(childProps(s, SidebarNoDeps).error).toBe("no server");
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
      .childEmit(SidebarNoDeps, SidebarAction.ClickedCreateWorktree({ projectCwd: "/Users/me/hiramake" }))
      .fail(
        CreateWorktree,
        new CommandError({ message: "Worktree を作成できませんでした: fatal: invalid reference: HEAD" }),
      );
    expect(childProps(s, SidebarNoDeps).error).toMatch(/invalid reference/);
    expect(childProps(s, SidebarNoDeps).activePath).toBe("/Users/me/hiramake");
  }).pipe(Effect.scoped, Effect.runSync);
});

test("App gives a project the icon that is picked in the sidebar", () => {
  const cwd = "/Users/me/hiramake";
  const withIcon = (icon: string | null) =>
    makeWorkspace({ lastSeq: icon === null ? 1 : 2, projects: new Map([[cwd, makeProject(cwd, { icon })]]) });
  Effect.gen(function* () {
    const s = yield* HtmlScene.make(AppNoDeps, {});
    s.loaded("workspace", withIcon(null)).loaded("providerModels", { providers: sampleProviderCatalog });
    expect(childProps(s, SidebarNoDeps).projects[0]?.icon).toBeNull();

    s.childEmit(SidebarNoDeps, SidebarAction.PickedProjectIcon({ cwd, icon: "🚀" })).expectExact(ChangeProjectIcon);
    expect(s.pending[0]?.command.args).toEqual({ cwd, icon: "🚀" });
    s.resolve(ChangeProjectIcon, Component.noop).loaded("workspace", withIcon("🚀"));
    expect(childProps(s, SidebarNoDeps).projects[0]?.icon).toBe("🚀");
    s.childEmit(SidebarNoDeps, SidebarAction.PickedProjectIcon({ cwd, icon: null })).fail(
      ChangeProjectIcon,
      new CommandError({ message: "no server" }),
    );
    expect(childProps(s, SidebarNoDeps).error).toBe("no server");
  }).pipe(Effect.scoped, Effect.runSync);
});

test("App asks nothing of the server before it is connected", () => {
  Effect.gen(function* () {
    const s = yield* HtmlScene.make(AppNoDeps, {});
    s.keepPending("workspace")
      .keepPending("providerModels")
      .expect(HtmlLocator.role("status").pipe(Locator.and(Locator.text("サーバーに接続中…"))))
      .toExist();
    expect(childProps(s, SidebarNoDeps)).toMatchObject({ connected: false, addingProject: false, projects: [] });
    s.childEmit(SidebarNoDeps, SidebarAction.ClickedCreateProject())
      .childEmit(SidebarNoDeps, SidebarAction.ClickedAddExistingProject())
      .childEmit(SidebarNoDeps, SidebarAction.ClickedCreateWorktree({ projectCwd: "/Users/me/hiramake" }))
      .childEmit(SidebarNoDeps, SidebarAction.ClickedRemoveProject({ cwd: "/Users/me/hiramake" }))
      .childEmit(SidebarNoDeps, SidebarAction.ClickedRemoveWorktree({ path: "/Users/me/wt/feat" }))
      .expectNone();
  }).pipe(Effect.scoped, Effect.runSync);
});
