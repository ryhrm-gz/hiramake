import { expect, test } from "bun:test";
import { defaultSettings, type ThreadState, type WorkspaceState } from "@hiramake/protocol";
import { Effect } from "effect";
import { Component } from "effect/ui";
import { HtmlScene } from "effect/ui/html/testing";
import { Locator } from "effect/ui/testing";
import { SidebarAction, TabBarAction } from "@hiramake/protocol/window";
import { AppNoDeps } from "../../src/components/app/App";
import { SidebarNoDeps } from "../../src/components/app/Sidebar";
import { WorktreeSetupBannerEvents, WorktreeSetupBannerNoDeps } from "../../src/components/app/WorktreeSetupBanner";
import { WorktreeViewNoDeps } from "../../src/components/app/WorktreeView";
import {
  CommandError,
  ConfirmRemoveWorktree,
  ConfirmSkipTeardown,
  CreateWorktree,
  DiscardWorktree,
  RemoveWorktree,
  WorktreeRemovalResult,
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
import { childProps } from "./lib/scene";

const removed = WorktreeRemovalResult.Removed({ branchError: null });

test("App deletes a worktree after confirmation and falls back to the project folder", () => {
  const thread = makeThread({
    threadId: "t1",
    projectId: "/Users/me/hiramake",
    worktreeId: "/Users/me/wt/feat",
    cwd: "/Users/me/wt/feat",
    createdSeq: 3,
    title: "Feat work",
  });
  const workspace = makeWorkspace({
    lastSeq: 3,
    projects: new Map([["/Users/me/hiramake", makeProject("/Users/me/hiramake")]]),
    worktrees: new Map([["/Users/me/wt/feat", makeWorktree("/Users/me/wt/feat", "/Users/me/hiramake", "feat/login")]]),
    threads: new Map([[thread.threadId, thread]]),
    settings: { ...defaultSettings, deleteThreadsWithWorktree: true },
  });

  Effect.gen(function* () {
    const s = yield* HtmlScene.make(AppNoDeps, {});

    s.loaded("workspace", workspace).loaded("providerModels", { providers: sampleProviderCatalog });
    expect(childProps(s, SidebarNoDeps).activePath).toBe("/Users/me/wt/feat");

    s.childEmit(SidebarNoDeps, SidebarAction.ClickedRemoveWorktree({ path: "/Users/me/wt/feat" })).expectExact(
      ConfirmRemoveWorktree,
    );
    expect(s.pending[0]?.command.args).toEqual({
      branch: "feat/login",
      threadCount: 1,
      deleteThreads: true,
      deleteBranch: true,
      merged: false,
    });

    // Cancelling does nothing
    s.resolve(ConfirmRemoveWorktree, false)
      .expectNone()
      .childEmit(SidebarNoDeps, SidebarAction.ClickedRemoveWorktree({ path: "/Users/me/wt/feat" }))
      .resolve(ConfirmRemoveWorktree, true)
      .expectExact(RemoveWorktree);
    expect(s.pending[0]?.command.args).toEqual({ path: "/Users/me/wt/feat", skipTeardown: false });
    expect(
      childProps(s, SidebarNoDeps).projects[0]?.worktrees.find((w) => w.path === "/Users/me/wt/feat")?.deleting,
    ).toBe(true);

    s.resolve(RemoveWorktree, removed).resolve(SaveOpenTabs, Component.noop).resolve(SaveLayout, Component.noop);
    expect(childProps(s, SidebarNoDeps).error).toBeNull();
    s.loaded(
      "workspace",
      makeWorkspace({
        ...workspace,
        lastSeq: 6,
        worktrees: new Map([
          [
            "/Users/me/wt/feat",
            { ...makeWorktree("/Users/me/wt/feat", "/Users/me/hiramake", "feat/login"), removed: true },
          ],
        ]),
        threads: new Map(),
      }),
    );
    expect(childProps(s, SidebarNoDeps)).toMatchObject({
      activePath: "/Users/me/hiramake",
      projects: [{ worktrees: [{ path: "/Users/me/hiramake", label: "main" }] }],
    });
    expect(childProps(s, WorktreeViewNoDeps, "worktree:/Users/me/hiramake")).toMatchObject({
      activeKey: "auto:/Users/me/hiramake",
    });
  }).pipe(Effect.scoped, Effect.runSync);
});

test("App shows a worktree deletion failure and keeps the worktree, with its banner closed", () => {
  const workspace = makeWorkspace({
    lastSeq: 2,
    projects: new Map([["/Users/me/hiramake", makeProject("/Users/me/hiramake")]]),
    worktrees: new Map([["/Users/me/wt/feat", makeWorktree("/Users/me/wt/feat", "/Users/me/hiramake", "feat/login")]]),
  });
  const banner = "setup-banner:/Users/me/wt/feat";
  Effect.gen(function* () {
    const s = yield* HtmlScene.make(AppNoDeps, {});
    s.loaded("workspace", workspace)
      .loaded("providerModels", { providers: sampleProviderCatalog })
      .childEmit(SidebarNoDeps, SidebarAction.SelectedWorktree({ path: "/Users/me/wt/feat" }))
      .childEmit(WorktreeSetupBannerNoDeps, banner, WorktreeSetupBannerEvents.ClickedDismiss())
      .childEmit(SidebarNoDeps, SidebarAction.ClickedRemoveWorktree({ path: "/Users/me/wt/feat" }));
    expect(s.pending[0]?.command.args).toEqual({
      branch: "feat/login",
      threadCount: 0,
      deleteThreads: false,
      deleteBranch: true,
      merged: false,
    });
    s.resolve(ConfirmRemoveWorktree, true).fail(
      RemoveWorktree,
      new CommandError({ message: "Worktree を削除できませんでした: fatal: not a working tree" }),
    );
    expect(childProps(s, SidebarNoDeps).error).toMatch(/not a working tree/);
    expect(childProps(s, WorktreeSetupBannerNoDeps, banner).dismissed).toBe(true);
    expect(
      childProps(s, SidebarNoDeps).projects[0]?.worktrees.find((w) => w.path === "/Users/me/wt/feat")?.deleting,
    ).toBe(false);
  }).pipe(Effect.scoped, Effect.runSync);
});

test("App goes on waiting for a new worktree while another one is removed", () => {
  const [project, path] = ["/Users/me/hiramake", "/Users/me/wt/feat"];
  const workspace = makeWorkspace({
    lastSeq: 2,
    projects: new Map([[project, makeProject(project)]]),
    worktrees: new Map([[path, makeWorktree(path, project, "feat/login")]]),
  });
  Effect.gen(function* () {
    const s = yield* HtmlScene.make(AppNoDeps, {});
    s.loaded("workspace", workspace)
      .loaded("providerModels", { providers: sampleProviderCatalog })
      .childEmit(SidebarNoDeps, SidebarAction.ClickedRemoveWorktree({ path }))
      .resolve(ConfirmRemoveWorktree, true)
      .keepPending(RemoveWorktree)
      .childEmit(SidebarNoDeps, SidebarAction.ClickedCreateWorktree({ projectCwd: project }))
      .resolve(CreateWorktree, { path: "/Users/me/wt/new", branch: "new", seq: 3 })
      .resolve(SaveLayout, Component.noop)
      .expect(Locator.text("読み込み中…"))
      .toExist()
      .resolve(RemoveWorktree, removed)
      .resolve(SaveOpenTabs, Component.noop)
      .resolve(SaveLayout, Component.noop)
      .expect(Locator.text("読み込み中…"))
      .toExist();
  }).pipe(Effect.scoped, Effect.runSync);
});

test("App reports a branch that could not be deleted after removing its worktree", () => {
  const workspace = makeWorkspace({
    lastSeq: 2,
    projects: new Map([["/Users/me/hiramake", makeProject("/Users/me/hiramake")]]),
    worktrees: new Map([["/Users/me/wt/feat", makeWorktree("/Users/me/wt/feat", "/Users/me/hiramake", "feat/login")]]),
    settings: { ...defaultSettings, deleteBranchWithWorktree: false },
  });
  Effect.gen(function* () {
    const s = yield* HtmlScene.make(AppNoDeps, {});
    s.loaded("workspace", workspace)
      .loaded("providerModels", { providers: sampleProviderCatalog })
      .childEmit(SidebarNoDeps, SidebarAction.ClickedRemoveWorktree({ path: "/Users/me/wt/feat" }));
    expect(s.pending[0]?.command.args).toMatchObject({ deleteBranch: false });
    s.resolve(ConfirmRemoveWorktree, true)
      .resolve(
        RemoveWorktree,
        WorktreeRemovalResult.Removed({
          branchError: "error: cannot delete branch 'feat' used by worktree at '/Users/me/hiramake'",
        }),
      )
      .resolve(SaveOpenTabs, Component.noop)
      .resolve(SaveLayout, Component.noop);
    expect(childProps(s, SidebarNoDeps).error).toMatch(
      /Worktree は削除されましたが、ブランチを削除できませんでした: .*cannot delete branch 'feat'/,
    );
  }).pipe(Effect.scoped, Effect.runSync);
});

const newWorktree = "/Users/me/wt/brave-otter-x3k9q2";

const workspaceWithNewWorktree = (threads: ReadonlyArray<ThreadState> = []) =>
  makeWorkspace({
    lastSeq: 2,
    projects: new Map([["/Users/me/hiramake", makeProject("/Users/me/hiramake")]]),
    worktrees: new Map([[newWorktree, makeWorktree(newWorktree, "/Users/me/hiramake", "brave-otter-x3k9q2")]]),
    threads: new Map(threads.map((thread) => [thread.threadId, thread])),
  });

/** The App on `path`, whose last tab was just closed. */
const closeLastTab = Effect.fnUntraced(function* (workspace: WorkspaceState, path: string) {
  const s = yield* HtmlScene.make(AppNoDeps, {});
  s.loaded("workspace", workspace)
    .loaded("providerModels", { providers: sampleProviderCatalog })
    .childEmit(SidebarNoDeps, SidebarAction.SelectedWorktree({ path }))
    .childEmit(WorktreeViewNoDeps, `worktree:${path}`, TabBarAction.ClosedTab({ key: `auto:${path}` }))
    .resolve(SaveOpenTabs, Component.noop);
  const isDeleting = () => childProps(s, SidebarNoDeps).projects[0]?.worktrees.find((w) => w.path === path)?.deleting;
  return { s, isDeleting };
});

test("App removes a worktree whose last tab closes before any message was sent in it", () => {
  Effect.gen(function* () {
    const { s, isDeleting } = yield* closeLastTab(workspaceWithNewWorktree(), newWorktree);
    s.expectExact(DiscardWorktree);
    expect(s.pending[0]?.command.args).toEqual({ path: newWorktree });
    expect(isDeleting()).toBe(true);

    s.resolve(DiscardWorktree, removed)
      .resolve(SaveOpenTabs, Component.noop)
      .resolve(SaveLayout, Component.noop)
      .expectNone();
    expect(childProps(s, SidebarNoDeps)).toMatchObject({ activePath: "/Users/me/hiramake", error: null });
  }).pipe(Effect.scoped, Effect.runSync);
});

test("App asks before removing a closed worktree that has changes, and keeps one a thread was started in", () => {
  Effect.gen(function* () {
    const changed = yield* closeLastTab(workspaceWithNewWorktree(), newWorktree);
    changed.s
      .resolve(DiscardWorktree, WorktreeRemovalResult.InUse({ use: "changes" }))
      .expectExact(ConfirmRemoveWorktree);
    expect(changed.s.pending[0]?.command.args).toMatchObject({ branch: "brave-otter-x3k9q2", threadCount: 0 });
    expect(changed.isDeleting()).toBe(false);
    changed.s.resolve(ConfirmRemoveWorktree, false).expectNone();

    const started = yield* closeLastTab(workspaceWithNewWorktree(), newWorktree);
    started.s.resolve(DiscardWorktree, WorktreeRemovalResult.InUse({ use: "threads" })).expectNone();
    expect(started.isDeleting()).toBe(false);

    const failed = yield* closeLastTab(workspaceWithNewWorktree(), newWorktree);
    failed.s.fail(DiscardWorktree, new CommandError({ message: "fatal: locked" })).expectNone();
    expect(failed.isDeleting()).toBe(false);
    expect(childProps(failed.s, SidebarNoDeps).error).toBe("fatal: locked");
  }).pipe(Effect.scoped, Effect.runSync);
});

test("App keeps a worktree with a thread, and the project folder, when their last tab closes", () => {
  const thread = makeThread({
    threadId: "t1",
    projectId: "/Users/me/hiramake",
    worktreeId: newWorktree,
    cwd: newWorktree,
    createdSeq: 3,
    title: "Work",
  });
  Effect.gen(function* () {
    for (const path of [newWorktree, "/Users/me/hiramake"]) {
      const { s, isDeleting } = yield* closeLastTab(workspaceWithNewWorktree([thread]), path);
      s.expectNone();
      expect(isDeleting()).toBe(false);
      expect(childProps(s, WorktreeViewNoDeps, `worktree:${path}`).tabs).toMatchObject([{ title: "新しいスレッド" }]);
    }
  }).pipe(Effect.scoped, Effect.runSync);
});

test("App asks whether to remove a worktree whose teardown failed, and does so without it", () => {
  const failed = WorktreeRemovalResult.TeardownFailed({ message: "exit 1", output: "busy" });
  Effect.gen(function* () {
    const { s, isDeleting } = yield* closeLastTab(workspaceWithNewWorktree(), newWorktree);
    s.resolve(DiscardWorktree, failed).expectExact(ConfirmSkipTeardown);
    expect(s.pending[0]?.command.args).toEqual({ branch: "brave-otter-x3k9q2", message: "exit 1", output: "busy" });
    expect(isDeleting()).toBe(false);
    expect(childProps(s, SidebarNoDeps).confirmingRemoval).toBe(true);
    s.resolve(ConfirmSkipTeardown, false).expectNone();

    s.childEmit(SidebarNoDeps, SidebarAction.ClickedRemoveWorktree({ path: newWorktree }))
      .resolve(ConfirmRemoveWorktree, true)
      .resolve(RemoveWorktree, failed)
      .resolve(ConfirmSkipTeardown, true)
      .expectExact(RemoveWorktree);
    expect(s.pending[0]?.command.args).toEqual({ path: newWorktree, skipTeardown: true });
    expect(isDeleting()).toBe(true);
    s.resolve(RemoveWorktree, removed).resolve(SaveOpenTabs, Component.noop).resolve(SaveLayout, Component.noop);
    expect(childProps(s, SidebarNoDeps).activePath).toBe("/Users/me/hiramake");
  }).pipe(Effect.scoped, Effect.runSync);
});
