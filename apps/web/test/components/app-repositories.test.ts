import { expect, test } from "bun:test";
import { emptyWorkspace } from "@hiramake/protocol";
import { Effect } from "effect";
import { Component } from "effect/ui";
import { HtmlLocator, HtmlScene } from "effect/ui/html/testing";
import { Locator } from "effect/ui/testing";
import { SidebarAction } from "@hiramake/protocol/window";
import { AppNoDeps } from "../../src/components/app/App";
import { SidebarNoDeps } from "../../src/components/app/Sidebar";
import {
  AddRepository,
  AddRepositoryResult,
  ChangeRepositoryIcon,
  CommandError,
  ConfirmInitGit,
  ConfirmRemoveRepository,
  CreateRepository,
  CreateWorktree,
  PickDirectory,
  PickNewFolder,
  RemoveRepository,
  RenameRepository,
} from "../../src/services/Commands";
import {
  makeRepository,
  makeThread,
  makeWorkspace,
  makeWorktree,
  sampleProviderCatalog,
} from "../../src/fixtures/workspace";
import { SaveLayout } from "../../src/services/LayoutStore";
import { SaveOpenTabs } from "../../src/services/OpenTabsStore";
import { defaultLayout } from "../../src/state/Layout";
import { childProps, paneState, worktreeChildren } from "./lib/scene";

const createButton = HtmlLocator.role("button", { name: "Create Repository…" });
const addExistingButton = HtmlLocator.role("button", { name: "Add Existing Folder…" });

/** The App without a repository, and with a server. */
const emptyApp = Effect.gen(function* () {
  const s = yield* HtmlScene.make(AppNoDeps, {});
  return s.loaded("workspace", emptyWorkspace).loaded("providerModels", { providers: sampleProviderCatalog });
});

test("App shows empty state when connected with no repositories, and adds a repository via folder picker", () => {
  Effect.gen(function* () {
    const s = yield* emptyApp;
    s.expect(HtmlLocator.role("heading", { name: "No repositories yet" }))
      .toExist()
      .expect(addExistingButton)
      .toBeDisabled(false)
      .click(addExistingButton)
      .expectExact(PickDirectory)
      .expect(createButton)
      .toBeDisabled(true)
      .resolve(PickDirectory, null)
      .expectNone()
      .childEmit(SidebarNoDeps, SidebarAction.ClickedAddExistingRepository())
      .expectExact(PickDirectory)
      .resolve(PickDirectory, "/Users/me/repository")
      .expectExact(AddRepository);
    expect(s.pending[0]?.command.args).toEqual({ cwd: "/Users/me/repository", initGit: false });

    s.resolve(AddRepository, AddRepositoryResult.Added({ cwd: "/Users/me/repository", seq: 1 }))
      .resolve(SaveLayout, Component.noop)
      .expect(HtmlLocator.role("status").pipe(Locator.and(Locator.text("Loading…"))))
      .toExist();

    const updatedWorkspace = makeWorkspace({
      lastSeq: 1,
      repositories: new Map([["/Users/me/repository", makeRepository("/Users/me/repository", { addedSeq: 1 })]]),
    });
    // The new repository's folder is selected and opens to a new-thread tab
    s.loaded("workspace", updatedWorkspace).expectBound({
      newThreads: ["auto:/Users/me/repository"],
      ...worktreeChildren("/Users/me/repository"),
    });
    expect(childProps(s, SidebarNoDeps)).toMatchObject({
      connected: true,
      activePath: "/Users/me/repository",
    });
    expect(paneState(s, "/Users/me/repository")).toMatchObject({
      activeKey: "auto:/Users/me/repository",
      tabs: [{ key: "auto:/Users/me/repository", title: "New Thread" }],
    });
  }).pipe(Effect.scoped, Effect.runSync);
});

test("App creates a repository in a new folder", () => {
  Effect.gen(function* () {
    const s = yield* emptyApp;
    s.click(createButton)
      .expectExact(PickNewFolder)
      .resolve(PickNewFolder, null)
      .expectNone()
      .childEmit(SidebarNoDeps, SidebarAction.ClickedCreateRepository())
      .resolve(PickNewFolder, "/Users/me/new")
      .expectExact(CreateRepository);
    expect(s.pending[0]?.command.args).toEqual({ cwd: "/Users/me/new" });
    expect(childProps(s, SidebarNoDeps).addingRepository).toBe(true);

    s.fail(CreateRepository, new CommandError({ message: "同じ名前のフォルダがあります" }));
    expect(childProps(s, SidebarNoDeps)).toMatchObject({
      addingRepository: false,
      error: "同じ名前のフォルダがあります",
    });

    s.childEmit(SidebarNoDeps, SidebarAction.ClickedCreateRepository())
      .resolve(PickNewFolder, "/Users/me/new")
      .resolve(CreateRepository, { cwd: "/Users/me/new", seq: 1 })
      .resolve(SaveLayout, Component.noop)
      .expect(HtmlLocator.role("status").pipe(Locator.and(Locator.text("Loading…"))))
      .toExist();
    expect(childProps(s, SidebarNoDeps).error).toBeNull();
  }).pipe(Effect.scoped, Effect.runSync);
});

test("App makes a picked folder a repository only once the user agrees", () => {
  Effect.gen(function* () {
    const s = yield* emptyApp;
    const pick = () =>
      s
        .childEmit(SidebarNoDeps, SidebarAction.ClickedAddExistingRepository())
        .resolve(PickDirectory, "/Users/me/plain")
        .resolve(AddRepository, AddRepositoryResult.NeedsGit({ cwd: "/Users/me/plain", outerRepository: "/Users/me" }))
        .expectExact(ConfirmInitGit);
    pick();
    expect(s.pending[0]?.command.args).toEqual({ name: "plain", outerRepository: "/Users/me" });
    expect(childProps(s, SidebarNoDeps).addingRepository).toBe(true);
    s.resolve(ConfirmInitGit, false).expectNone();
    expect(childProps(s, SidebarNoDeps)).toMatchObject({ addingRepository: false, error: null });

    pick().resolve(ConfirmInitGit, true).expectExact(AddRepository);
    expect(s.pending[0]?.command.args).toEqual({ cwd: "/Users/me/plain", initGit: true });
    s.fail(AddRepository, new CommandError({ message: "git: command not found" }));
    expect(childProps(s, SidebarNoDeps).error).toBe("git: command not found");
    s.childEmit(SidebarNoDeps, SidebarAction.DismissedError());
    expect(childProps(s, SidebarNoDeps).error).toBeNull();
  }).pipe(Effect.scoped, Effect.runSync);
});

test("App lists worktrees under repositories, creates one with '+', collapses, and removes the repository", () => {
  const t1 = makeThread({
    threadId: "t1",
    repositoryId: "/Users/me/hiramake",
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
    repositories: new Map([
      ["/Users/me/hiramake", makeRepository("/Users/me/hiramake", { addedSeq: 1 })],
      ["/Users/me/other", makeRepository("/Users/me/other", { addedSeq: 4, branch: "develop" })],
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
      repositories: [
        {
          cwd: "/Users/me/hiramake",
          collapsed: false,
          runningCount: 1,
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

    s.childEmit(SidebarNoDeps, SidebarAction.ToggledRepository({ cwd: "/Users/me/hiramake", open: false })).expectExact(
      SaveLayout,
    );
    expect(s.pending[0]?.command.args).toEqual({
      layout: { ...defaultLayout, collapsedRepositories: ["/Users/me/hiramake"] },
    });
    s.resolve(SaveLayout, Component.noop);
    expect(childProps(s, SidebarNoDeps).repositories[0]?.collapsed).toBe(true);
    s.childEmit(SidebarNoDeps, SidebarAction.ToggledRepository({ cwd: "/Users/me/hiramake", open: true })).resolve(
      SaveLayout,
      Component.noop,
    );
    expect(childProps(s, SidebarNoDeps).repositories[0]?.collapsed).toBe(false);

    // '+' creates a worktree; it is selected once the event stream catches up
    s.childEmit(
      SidebarNoDeps,
      SidebarAction.ClickedCreateWorktree({ repositoryCwd: "/Users/me/hiramake" }),
    ).expectExact(CreateWorktree);
    expect(s.pending[0]?.command.args).toEqual({ repositoryCwd: "/Users/me/hiramake" });
    expect(childProps(s, SidebarNoDeps).repositories[0]?.creating).toBe(true);

    s.resolve(CreateWorktree, { path: "/Users/me/hiramake/hiramake/new1", branch: "new1", seq: 6 })
      .resolve(SaveLayout, Component.noop)
      .expect(HtmlLocator.role("status").pipe(Locator.and(Locator.text("Loading…"))))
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
        ...worktreeChildren("/Users/me/hiramake/hiramake/k3j9x2", "/Users/me/hiramake/hiramake/new1"),
      });
    expect(childProps(s, SidebarNoDeps).activePath).toBe("/Users/me/hiramake/hiramake/new1");
    expect(childProps(s, SidebarNoDeps).repositories[0]?.creating).toBe(false);
    expect(childProps(s, SidebarNoDeps).repositories[0]?.worktrees[1]).toMatchObject({
      label: "New Worktree",
      unnamed: true,
    });
    expect(paneState(s, "/Users/me/hiramake/hiramake/new1")).toMatchObject({
      activeKey: "auto:/Users/me/hiramake/hiramake/new1",
    });

    s.childEmit(SidebarNoDeps, SidebarAction.ClickedRemoveRepository({ cwd: "/Users/me/hiramake" })).expectExact(
      ConfirmRemoveRepository,
    );
    expect(s.pending[0]?.command.args).toEqual({ name: "hiramake" });
    expect(childProps(s, SidebarNoDeps).confirmingRemoval).toBe(true);

    // Cancelling does nothing
    s.resolve(ConfirmRemoveRepository, false)
      .expectNone()
      .childEmit(SidebarNoDeps, SidebarAction.ClickedRemoveRepository({ cwd: "/Users/me/hiramake" }))
      .resolve(ConfirmRemoveRepository, true)
      .expectExact(RemoveRepository);
    expect(s.pending[0]?.command.args).toEqual({ cwd: "/Users/me/hiramake" });
    s.resolve(RemoveRepository, Component.noop)
      .resolve(SaveOpenTabs, Component.noop)
      .resolve(SaveLayout, Component.noop);
  }).pipe(Effect.scoped, Effect.runSync);
});

test("App renames a repository, and goes by its new name from then on", () => {
  const cwd = "/Users/me/hiramake";
  const named = (name: string | null) =>
    makeWorkspace({ lastSeq: name === null ? 1 : 2, repositories: new Map([[cwd, makeRepository(cwd, { name })]]) });
  Effect.gen(function* () {
    const s = yield* HtmlScene.make(AppNoDeps, {});
    s.loaded("workspace", named(null)).loaded("providerModels", { providers: sampleProviderCatalog });
    expect(childProps(s, SidebarNoDeps).repositories[0]?.name).toBe("hiramake");

    s.childEmit(SidebarNoDeps, SidebarAction.RenamedRepository({ cwd, name: "ADE" })).expectExact(RenameRepository);
    expect(s.pending[0]?.command.args).toEqual({ cwd, name: "ADE" });
    s.resolve(RenameRepository, Component.noop).loaded("workspace", named("ADE"));
    expect(childProps(s, SidebarNoDeps).repositories[0]?.name).toBe("ADE");
    s.childEmit(SidebarNoDeps, SidebarAction.ClickedRemoveRepository({ cwd })).expectExact(ConfirmRemoveRepository);
    expect(s.pending[0]?.command.args).toEqual({ name: "ADE" });
    s.resolve(ConfirmRemoveRepository, false)
      .childEmit(SidebarNoDeps, SidebarAction.RenamedRepository({ cwd, name: "" }))
      .fail(RenameRepository, new CommandError({ message: "no server" }));
    expect(childProps(s, SidebarNoDeps).error).toBe("no server");
  }).pipe(Effect.scoped, Effect.runSync);
});

test("App shows a worktree creation failure in the sidebar", () => {
  const workspace = makeWorkspace({
    lastSeq: 1,
    repositories: new Map([["/Users/me/hiramake", makeRepository("/Users/me/hiramake")]]),
  });
  Effect.gen(function* () {
    const s = yield* HtmlScene.make(AppNoDeps, {});
    s.loaded("workspace", workspace)
      .loaded("providerModels", { providers: sampleProviderCatalog })
      .childEmit(SidebarNoDeps, SidebarAction.ClickedCreateWorktree({ repositoryCwd: "/Users/me/hiramake" }))
      .fail(
        CreateWorktree,
        new CommandError({ message: "Worktree を作成できませんでした: fatal: invalid reference: HEAD" }),
      );
    expect(childProps(s, SidebarNoDeps).error).toMatch(/invalid reference/);
    expect(childProps(s, SidebarNoDeps).activePath).toBe("/Users/me/hiramake");
  }).pipe(Effect.scoped, Effect.runSync);
});

test("App gives a repository the icon that is picked in the sidebar", () => {
  const cwd = "/Users/me/hiramake";
  const withIcon = (icon: string | null) =>
    makeWorkspace({ lastSeq: icon === null ? 1 : 2, repositories: new Map([[cwd, makeRepository(cwd, { icon })]]) });
  Effect.gen(function* () {
    const s = yield* HtmlScene.make(AppNoDeps, {});
    s.loaded("workspace", withIcon(null)).loaded("providerModels", { providers: sampleProviderCatalog });
    expect(childProps(s, SidebarNoDeps).repositories[0]?.icon).toBeNull();

    s.childEmit(SidebarNoDeps, SidebarAction.PickedRepositoryIcon({ cwd, icon: "🚀" })).expectExact(
      ChangeRepositoryIcon,
    );
    expect(s.pending[0]?.command.args).toEqual({ cwd, icon: "🚀" });
    s.resolve(ChangeRepositoryIcon, Component.noop).loaded("workspace", withIcon("🚀"));
    expect(childProps(s, SidebarNoDeps).repositories[0]?.icon).toBe("🚀");
    s.childEmit(SidebarNoDeps, SidebarAction.PickedRepositoryIcon({ cwd, icon: null })).fail(
      ChangeRepositoryIcon,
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
      .expect(HtmlLocator.role("status").pipe(Locator.and(Locator.text("Connecting to server…"))))
      .toExist();
    expect(childProps(s, SidebarNoDeps)).toMatchObject({ connected: false, addingRepository: false, repositories: [] });
    s.childEmit(SidebarNoDeps, SidebarAction.ClickedCreateRepository())
      .childEmit(SidebarNoDeps, SidebarAction.ClickedAddExistingRepository())
      .childEmit(SidebarNoDeps, SidebarAction.ClickedCreateWorktree({ repositoryCwd: "/Users/me/hiramake" }))
      .childEmit(SidebarNoDeps, SidebarAction.ClickedRemoveRepository({ cwd: "/Users/me/hiramake" }))
      .childEmit(SidebarNoDeps, SidebarAction.ClickedRemoveWorktree({ path: "/Users/me/wt/feat" }))
      .expectNone();
  }).pipe(Effect.scoped, Effect.runSync);
});
