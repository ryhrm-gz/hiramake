import { expect, test } from "bun:test";
import type { GitChanges, GitComparison, ThreadState } from "@hiramake/protocol";
import { SidebarAction } from "@hiramake/protocol/window";
import { Effect, Layer } from "effect";
import { HttpClient, HttpClientResponse } from "effect/http";
import { Component } from "effect/ui";
import { HtmlPlay, HtmlScene } from "effect/ui/html/testing";
import { Locator, TestHost } from "effect/ui/testing";
import { HiramakeClient } from "../../src/services/HiramakeClient";
import { AppNoDeps } from "../../src/components/app/App";
import { GitButtonEvents, GitButtonNoDeps } from "../../src/components/app/GitButton";
import { NewThreadPanel, NewThreadPanelEvents } from "../../src/components/thread/NewThreadPanel";
import { autoTabId } from "../../src/components/app/lib/panes";
import { ShowPane, ShowWorktreeGit } from "../../src/components/app/lib/windowParts";
import { SidebarNoDeps } from "../../src/components/app/Sidebar";
import {
  CommandError,
  ConfirmRemoveWorktree,
  RemoveWorktree,
  SendGitAction,
  ShowToast,
} from "../../src/services/Commands";
import { providerModelsLayer } from "../../src/fixtures/commands";
import { workbenchConnection } from "../../src/fixtures/connection";
import { liveThreadsLayer, liveWorkspaceLayer } from "../../src/fixtures/live";
import {
  makeRepository,
  makeThread,
  makeWorkspace,
  makeWorktree,
  sampleProviderCatalog,
} from "../../src/fixtures/workspace";
import type { GitOperation } from "../../src/components/git/lib/gitOperations";
import {
  MergeFromBase,
  MergeIntoBase,
  PushBranch,
  RefreshAllWorktreeGit,
  RefreshWorktreeGit,
  WorktreeGitBranchChanges,
  WorktreeGitChanges,
  WorktreeGitComparison,
  WorktreeGitStatus,
} from "../../src/services/GitQueries";
import { SaveOpenTabs } from "../../src/services/OpenTabsStore";
import { GitReads } from "../../src/services/GitReads";
import { ShownWorktree } from "../../src/services/ShownWorktree";
import { makePane, makePanes, threadTab } from "../../src/fixtures/panes";
import { noOpenTabs } from "../../src/state/OpenTabs";
import { branchFile, makeGitStatus, modifiedFile } from "../../src/fixtures/git";
import { makePullRequest } from "../../src/fixtures/pullRequest";
import { ConfirmMergePullRequest, MergePullRequest } from "../../src/services/PullRequestQueries";
import { PullRequestPanelEvents } from "../../src/components/pull-request/lib/PullRequestPanelModel";
import { PullRequestPanelNoDeps } from "../../src/components/pull-request/PullRequestPanel";
import { mergeOf } from "../../src/components/pull-request/lib/pullRequestState";
import { AppMessage } from "../../src/components/app/lib/AppModel";
import { unusedGitLayers, unusedRepositoryLayers, unusedTerminalLayers } from "./lib/layers";
import { childProps, loadedModels, paneState, pickTool, tabKeys } from "./lib/scene";

test("App has the agent of the shown thread carry out one git action at a time in a worktree", () => {
  const cwd = "/Users/me/hiramake";
  const button = `git:${cwd}`;
  const thread = makeThread({ threadId: "t1", cwd });
  const workspace = (thread: ThreadState) =>
    makeWorkspace({
      lastSeq: 2,
      repositories: new Map([[cwd, makeRepository(cwd, { addedSeq: 1 })]]),
      threads: new Map([[thread.threadId, thread]]),
    });
  const openTabs = { ...noOpenTabs, panes: { [cwd]: makePanes(makePane("pane-0", [threadTab("t1")])) } };
  Effect.gen(function* () {
    const s = yield* HtmlScene.make(AppNoDeps, { openTabs });
    s.loaded("workspace", workspace(thread)).loadedMany("providerModels", loadedModels);
    const running = () => childProps(s, GitButtonNoDeps, button).running;
    const pickOperation = (operation: GitOperation) =>
      s.childEmit(GitButtonNoDeps, button, GitButtonEvents.PickedOperation({ operation }));

    pickOperation("commit")
      .fail(SendGitAction, new CommandError({ message: "no provider" }))
      .expectNone();
    expect(running()).toBeNull();
    expect(childProps(s, SidebarNoDeps).error).toBe("no provider");

    pickOperation("commit").expectExact(SendGitAction);
    expect(s.pending[0]?.command.args).toEqual({ threadId: "t1", action: "commit" });
    expect(running()).toBe("commit");
    s.keepPending(SendGitAction);
    pickOperation("push").expectExact(SendGitAction);
    s.resolve(SendGitAction, Component.noop).expectNone();

    // From here on the thread says what is going on, until its turn is over.
    s.loaded("workspace", workspace({ ...thread, status: "running", gitAction: "commit" }));
    expect(running()).toBe("commit");
    pickOperation("push").expectNone();
    expect(paneState(s, cwd).tabs.map(({ key }) => key)).toEqual(["t1"]);
    s.loaded("workspace", workspace(thread));
    expect(running()).toBeNull();
  }).pipe(Effect.scoped, Effect.runSync);
});

test("App has the shown composer start the thread for a git action where no thread is shown", () => {
  const cwd = "/Users/me/hiramake";
  const button = `git:${cwd}`;
  const composer = `auto:${cwd}`;
  Effect.gen(function* () {
    const s = yield* HtmlScene.make(AppNoDeps, {});
    s.loaded(
      "workspace",
      makeWorkspace({ lastSeq: 1, repositories: new Map([[cwd, makeRepository(cwd, { addedSeq: 1 })]]) }),
    ).loadedMany("providerModels", loadedModels);
    const running = () => childProps(s, GitButtonNoDeps, button).running;
    const pickCommit = () =>
      s.childEmit(GitButtonNoDeps, button, GitButtonEvents.PickedOperation({ operation: "commit" })).expectNone();
    const tabs = () => {
      const { tabs, activeKey } = paneState(s, cwd);
      return { keys: tabs.map(({ key }) => key), activeKey };
    };

    pickCommit();
    expect(running()).toBe("commit");
    s.childEmit(NewThreadPanel, composer, NewThreadPanelEvents.FailedGitAction()).expectNone();
    expect(running()).toBeNull();

    // What is written in the composer stays beside the thread.
    pickCommit();
    s.childEmit(
      NewThreadPanel,
      composer,
      NewThreadPanelEvents.Started({ threadId: "t1", path: "/code/app", draftLeft: true }),
    ).resolve(SaveOpenTabs, Component.noop);
    expect(running()).toBeNull();
    expect(tabs()).toEqual({ keys: [composer, "t1"], activeKey: "t1" });
  }).pipe(Effect.scoped, Effect.runSync);
});

test("App pushes and merges without an agent, one git operation at a time, and tells how it went", () => {
  const cwd = "/Users/me/hiramake";
  const button = `git:${cwd}`;
  Effect.gen(function* () {
    const s = yield* HtmlScene.make(AppNoDeps, {});
    s.loaded(
      "workspace",
      makeWorkspace({ lastSeq: 1, repositories: new Map([[cwd, makeRepository(cwd, { addedSeq: 1 })]]) }),
    ).loadedMany("providerModels", loadedModels);
    const running = () => childProps(s, GitButtonNoDeps, button).running;
    const pickOperation = (operation: GitOperation) =>
      s.childEmit(GitButtonNoDeps, button, GitButtonEvents.PickedOperation({ operation }));

    pickOperation("push").expectExact(PushBranch);
    expect(s.pending[0]?.command.args).toEqual({ path: cwd });
    expect(running()).toBe("push");
    s.keepPending(PushBranch);
    pickOperation("commit").expectExact(PushBranch);
    s.resolve(PushBranch, { remote: "origin", branch: "main" }).expectExact(ShowToast);
    expect(s.pending[0]?.command.args).toEqual({
      id: `pushed:${cwd}`,
      title: "Pushed",
      description: "origin/main",
    });
    s.resolve(ShowToast, Component.noop);
    expect(running()).toBeNull();

    pickOperation("mergeIntoBase").expectExact(MergeIntoBase);
    expect(s.pending[0]?.command.args).toEqual({ path: cwd });
    expect(running()).toBe("mergeIntoBase");
    s.resolve(MergeIntoBase, { branch: "feat", baseBranch: "main" }).expectExact(ShowToast);
    expect(s.pending[0]?.command.args).toEqual({
      id: `merged:${cwd}`,
      title: "Merged into main",
      description: "feat",
    });
    s.resolve(ShowToast, Component.noop);
    expect(running()).toBeNull();

    pickOperation("mergeFromBase").expectExact(MergeFromBase);
    expect(s.pending[0]?.command.args).toEqual({ path: cwd });
    expect(running()).toBe("mergeFromBase");
    s.resolve(MergeFromBase, { branch: "feat", baseBranch: "main" }).expectExact(ShowToast);
    expect(s.pending[0]?.command.args).toEqual({
      id: `merged-from-base:${cwd}`,
      title: "Updated from main",
      description: "feat",
    });
    s.resolve(ShowToast, Component.noop);
    expect(running()).toBeNull();

    pickOperation("push")
      .fail(PushBranch, new CommandError({ message: "no access" }))
      .expectNone();
    expect(running()).toBeNull();
    expect(childProps(s, SidebarNoDeps).error).toBe("no access");
    pickOperation("mergeIntoBase")
      .fail(MergeIntoBase, new CommandError({ message: "conflicts" }))
      .expectNone();
    expect(running()).toBeNull();
    expect(childProps(s, SidebarNoDeps).error).toBe("conflicts");
  }).pipe(Effect.scoped, Effect.runSync);
});

test("App asks before it removes a worktree whose pull request is merged, and shows the removal on the button", () => {
  const cwd = "/Users/me/hiramake";
  const path = "/Users/me/wt/feat";
  const button = `git:${path}`;
  Effect.gen(function* () {
    const s = yield* HtmlScene.make(AppNoDeps, {});
    s.loaded(
      "workspace",
      makeWorkspace({
        lastSeq: 2,
        repositories: new Map([[cwd, makeRepository(cwd)]]),
        worktrees: new Map([[path, makeWorktree(path, cwd, "feat")]]),
      }),
    ).loadedMany("providerModels", loadedModels);
    const running = () => childProps(s, GitButtonNoDeps, button).running;
    s.childEmit(SidebarNoDeps, SidebarAction.SelectedWorktree({ path }));
    const pickRemoval = () =>
      s.childEmit(GitButtonNoDeps, button, GitButtonEvents.PickedOperation({ operation: "removeWorktree" }));

    pickRemoval().expectExact(ConfirmRemoveWorktree);
    expect(s.pending[0]?.command.args).toMatchObject({ branch: "feat", merged: true });
    s.resolve(ConfirmRemoveWorktree, false).expectNone();
    expect(running()).toBeNull();

    pickRemoval().resolve(ConfirmRemoveWorktree, true).expectExact(RemoveWorktree);
    expect(s.pending[0]?.command.args).toEqual({ path, skipTeardown: false });
    expect(running()).toBe("removeWorktree");
    s.fail(RemoveWorktree, new CommandError({ message: "locked" })).expectNone();
    expect(running()).toBeNull();
    expect(childProps(s, SidebarNoDeps).error).toBe("locked");
  }).pipe(Effect.scoped, Effect.runSync);
});

test("App asks before it merges a pull request, and tells whether it is merged", () => {
  const cwd = "/Users/me/hiramake";
  const button = `git:${cwd}`;
  Effect.gen(function* () {
    const s = yield* HtmlScene.make(AppNoDeps, {});
    s.loaded(
      "workspace",
      makeWorkspace({ lastSeq: 1, repositories: new Map([[cwd, makeRepository(cwd, { addedSeq: 1 })]]) }),
    ).loadedMany("providerModels", loadedModels);
    const running = () => childProps(s, GitButtonNoDeps, button).running;
    const pullRequest = makePullRequest();
    const merge = mergeOf(pullRequest)!;
    const pickMerge = (auto = false) =>
      s.childEmit(GitButtonNoDeps, button, GitButtonEvents.PickedMerge({ merge: { ...merge, auto } }));
    const toastTitle = () => {
      const title = (s.pending[0]?.command.args as { readonly title: string }).title;
      s.resolve(ShowToast, Component.noop);
      return title;
    };

    pickMerge().expectExact(ConfirmMergePullRequest);
    expect(s.pending[0]?.command.args).toEqual(merge);
    s.resolve(ConfirmMergePullRequest, false).expectNone();
    expect(running()).toBeNull();

    pickMerge().resolve(ConfirmMergePullRequest, true).expectExact(MergePullRequest);
    expect(s.pending[0]?.command.args).toEqual({ path: cwd, merge });
    expect(running()).toBe("mergePullRequest");
    s.resolve(MergePullRequest, { merged: true }).expectExact(ShowToast);
    expect(toastTitle()).toBe("Merged PR #12");
    expect(running()).toBeNull();

    // As where the repository has a queue.
    pickMerge().resolve(ConfirmMergePullRequest, true).resolve(MergePullRequest, { merged: false });
    expect(toastTitle()).toBe("Requested merge for PR #12");
    pickMerge(true).resolve(ConfirmMergePullRequest, true).resolve(MergePullRequest, { merged: false });
    expect(toastTitle()).toBe("Enabled auto-merge for PR #12");

    pickMerge()
      .resolve(ConfirmMergePullRequest, true)
      .fail(MergePullRequest, new CommandError({ message: "not mergeable" }))
      .expectNone();
    expect(running()).toBeNull();
    expect(childProps(s, SidebarNoDeps).error).toBe("not mergeable");
  }).pipe(Effect.scoped, Effect.runSync);
});

test("App shows the pull request in a pane beside the thread, from the git button and from a notification", () => {
  const cwd = "/Users/me/hiramake";
  const path = "/Users/me/wt/feat";
  Effect.gen(function* () {
    const s = yield* HtmlScene.make(AppNoDeps, {});
    s.loaded(
      "workspace",
      makeWorkspace({
        lastSeq: 2,
        repositories: new Map([[cwd, makeRepository(cwd)]]),
        worktrees: new Map([[path, makeWorktree(path, cwd, "feat")]]),
      }),
    ).loadedMany("providerModels", loadedModels);
    const panelOf = (path: string) => childProps(s, PullRequestPanelNoDeps, path);

    s.childEmit(GitButtonNoDeps, `git:${cwd}`, GitButtonEvents.PickedOperation({ operation: "openPullRequest" }))
      .resolve(SaveOpenTabs, Component.noop)
      .expectNone();
    expect(panelOf(cwd)).toEqual({ path: cwd, connected: true, active: true, running: null });
    expect(tabKeys(s, cwd)).toEqual([autoTabId(cwd)]);
    expect(paneState(s, cwd, "pane-1")).toMatchObject({ activeKey: "pullRequest", focused: true });

    // What is picked in it goes the same way as from the button.
    s.childEmit(PullRequestPanelNoDeps, cwd, PullRequestPanelEvents.PickedMerge({ merge: mergeOf(makePullRequest())! }))
      .resolve(ConfirmMergePullRequest, true)
      .expectExact(MergePullRequest);
    expect(panelOf(cwd).running).toBe("mergePullRequest");
    s.resolve(MergePullRequest, { merged: true }).resolve(ShowToast, Component.noop);

    s.subscription("pull-requests-to-open", AppMessage.PickedNotifiedPullRequest({ path }))
      .resolve(SaveOpenTabs, Component.noop)
      .expectNone();
    expect(childProps(s, SidebarNoDeps).activePath).toBe(path);
    expect(panelOf(path).path).toBe(path);
    s.subscription(
      "pull-requests-to-open",
      AppMessage.PickedNotifiedPullRequest({ path: "/Users/me/wt/gone" }),
    ).expectNone();
  }).pipe(Effect.scoped, Effect.runSync);
});

test("App Play integrates HiramakeClient /git/status in the sidebar and the comparisons in the changes' tab", async () => {
  const repoPath = "/tmp/git-app";
  const fakeWorkspace = makeWorkspace({
    lastSeq: 1,
    repositories: new Map([[repoPath, makeRepository(repoPath, { addedSeq: 1 })]]),
  });

  const liveStatus = makeGitStatus(repoPath, {
    branch: "main",
    upstream: "origin/main",
    ahead: 2,
    behind: 0,
    files: [modifiedFile("src/index.ts", 1, 1)],
  });

  const from = "1".repeat(40);
  const to = "2".repeat(40);
  const liveChanges: GitChanges = { from, to, baseBranch: null, reviews: [], reviewed: from };
  const liveComparison: GitComparison = {
    from,
    to,
    files: [
      {
        ...branchFile("src/index.ts", "modified", 1, 1),
        patch: [
          "diff --git a/src/index.ts b/src/index.ts",
          "--- a/src/index.ts",
          "+++ b/src/index.ts",
          "@@ -1 +1 @@",
          "-const v = 1",
          "+const v = 2",
          "",
        ].join("\n"),
        truncated: false,
      },
    ],
    totalFiles: 1,
    filesTruncated: false,
  };

  const AppLiveGit = AppNoDeps.pipe(
    Component.provide(
      Layer.mergeAll(
        liveWorkspaceLayer(fakeWorkspace),
        liveThreadsLayer(() => []),
        providerModelsLayer(sampleProviderCatalog),
        unusedRepositoryLayers,
        unusedGitLayers,
        // In place of those of `unusedGitLayers`.
        Layer.mergeAll(
          WorktreeGitStatus.layer,
          WorktreeGitBranchChanges.layer,
          WorktreeGitChanges.layer,
          WorktreeGitComparison.layer,
        ).pipe(Layer.provide([HiramakeClient.layer, ShownWorktree.layer, GitReads.layer])),
        RefreshWorktreeGit.layer,
        RefreshAllWorktreeGit.layer,
        unusedTerminalLayers,
      ),
    ),
  );

  const PlatformTest = Layer.mergeAll(
    workbenchConnection,
    Layer.succeed(
      HttpClient.HttpClient,
      HttpClient.make((req, url) => {
        if (req.method === "GET" && url.pathname === "/git/status") {
          return Effect.succeed(HttpClientResponse.fromWeb(req, Response.json(liveStatus)));
        }
        if (req.method === "GET" && url.pathname === "/git/changes") {
          return Effect.succeed(HttpClientResponse.fromWeb(req, Response.json(liveChanges)));
        }
        if (req.method === "POST" && url.pathname === "/git/compare") {
          return Effect.succeed(HttpClientResponse.fromWeb(req, Response.json(liveComparison)));
        }
        return Effect.succeed(HttpClientResponse.fromWeb(req, new Response("", { status: 204 })));
      }),
    ),
  ).pipe(Layer.provideMerge(TestHost.layer()));

  await Effect.gen(function* () {
    const play = yield* HtmlPlay.make(AppLiveGit, {});
    yield* play.expectMount(
      ShowWorktreeGit({
        state: { path: repoPath, changedFiles: 1, ahead: 2, behind: 0, standing: null, pullRequest: null },
      }),
    );

    yield* play.mounted(ShowPane, pickTool("changes"));
    const quiet = {
      naming: false,
      tool: null,
      file: null,
      provider: null,
      running: false,
      approvals: 0,
      unread: false,
      failed: false,
    };
    yield* play.expectMount(
      ShowPane({
        id: "pane-0",
        state: {
          path: repoPath,
          project: false,
          activeKey: "changes",
          tabs: [
            { ...quiet, key: autoTabId(repoPath), title: "New Thread" },
            { ...quiet, key: "changes", title: "Changes", tool: "changes" },
          ],
          focused: true,
          top: true,
          alone: true,
        },
      }),
    );
    yield* play.expect(Locator.text("const v = 2")).toExist();
  }).pipe(Effect.scoped, Effect.provide(PlatformTest), Effect.runPromise);
});
