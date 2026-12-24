import { expect, test } from "bun:test";
import type { GitFileDiff, ThreadState } from "@hiramake/protocol";
import { Effect, Layer } from "effect";
import { HttpClient, HttpClientResponse } from "effect/http";
import { Component } from "effect/ui";
import { HtmlPlay, HtmlScene } from "effect/ui/html/testing";
import { Locator, TestHost } from "effect/ui/testing";
import { HiramakeClient } from "../../src/services/HiramakeClient";
import { AppNoDeps } from "../../src/components/app/App";
import { BranchMenuEvents, BranchMenuNoDeps } from "../../src/components/app/BranchMenu";
import { ShowPanelButtons, ShowSidePanel, ShowWorktreeGit } from "../../src/components/app/lib/windowParts";
import { SidebarNoDeps } from "../../src/components/app/Sidebar";
import { WorktreeViewNoDeps } from "../../src/components/app/WorktreeView";
import {
  AddProject,
  CommandError,
  ConfirmDeleteThread,
  ConfirmRemoveProject,
  ConfirmRemoveWorktree,
  CopyText,
  CreateWorktree,
  DeleteThread,
  DiscardWorktree,
  OpenInEditor,
  OpenInTerminal,
  PickDirectory,
  RemoveProject,
  RemoveWorktree,
  RunWorktreeSetup,
  ShowToast,
  StartGitAction,
} from "../../src/services/Commands";
import { testConnection } from "../connection";
import { fileQueriesLayer } from "../../src/fixtures/files";
import { liveThreadsLayer, liveWorkspaceLayer } from "../../src/fixtures/live";
import { sampleProviderCatalog } from "../../src/fixtures/workspace";
import type { GitOperation } from "../../src/components/git/lib/gitOperations";
import {
  MergeFromBase,
  MergeIntoBase,
  PullPrimaryBranches,
  PushBranch,
  RefreshAllWorktreeGit,
  RefreshWorktreeGit,
  WorktreeGitBranchChanges,
  WorktreeGitDiff,
  WorktreeGitStatus,
} from "../../src/services/GitQueries";
import { ProviderModels, RefreshProviderModels } from "../../src/services/ProviderQueries";
import { SaveLayout } from "../../src/services/LayoutStore";
import { SaveOpenTabs } from "../../src/services/OpenTabsStore";
import { defaultLayout } from "../../src/state/Layout";
import { quietAppLayer } from "../../src/fixtures/commands";
import { makeGitStatus, makeProject, makeThread, makeWorkspace } from "./lib/builders";
import { unusedTerminalLayers } from "./lib/layers";
import { childProps, launcherButton, togglePanel } from "./lib/scene";

test("App has an agent carry out one git action at a time in a worktree, in a thread it shows", () => {
  const cwd = "/Users/me/hiramake";
  const menu = `branch:${cwd}`;
  const workspace = (...threads: ReadonlyArray<ThreadState>) =>
    makeWorkspace({
      lastSeq: 1 + threads.length,
      projects: new Map([[cwd, makeProject(cwd, { addedSeq: 1 })]]),
      threads: new Map(threads.map((thread) => [thread.threadId, thread])),
    });
  Effect.gen(function* () {
    const s = yield* HtmlScene.make(AppNoDeps, {});
    s.loaded("workspace", workspace()).loaded("providerModels", { providers: sampleProviderCatalog });
    const running = () => childProps(s, BranchMenuNoDeps, menu).running;
    const pickOperation = (operation: GitOperation) =>
      s.childEmit(BranchMenuNoDeps, menu, BranchMenuEvents.PickedGitOperation({ operation }));

    pickOperation("commit")
      .fail(StartGitAction, new CommandError({ message: "no provider" }))
      .expectNone();
    expect(running()).toBeNull();
    expect(childProps(s, SidebarNoDeps).error).toBe("no provider");

    pickOperation("commit").expectExact(StartGitAction);
    expect(s.pending[0]?.command.args).toEqual({ path: cwd, action: "commit" });
    expect(running()).toBe("commit");
    s.keepPending(StartGitAction);
    pickOperation("push").expectExact(StartGitAction);

    s.resolve(StartGitAction, { threadId: "t-git" }).expectExact(SaveOpenTabs).resolve(SaveOpenTabs, Component.noop);

    // From here on the thread says what is going on, until its turn is over.
    const thread = makeThread({ threadId: "t-git", cwd, status: "running", gitAction: "commit" });
    s.loaded("workspace", workspace(thread));
    expect(running()).toBe("commit");
    pickOperation("push").expectNone();
    // The composer it was started over is still there, with what was written in it.
    const { tabs, activeKey } = childProps(s, WorktreeViewNoDeps, `worktree:${cwd}`);
    expect(activeKey).toBe("t-git");
    expect(tabs.map(({ key }) => key)).toEqual([`auto:${cwd}`, "t-git"]);
    s.loaded("workspace", workspace({ ...thread, status: "idle", gitAction: null }));
    expect(running()).toBeNull();
  }).pipe(Effect.scoped, Effect.runSync);
});

test("App pushes and merges without an agent, one git operation at a time, and tells how it went", () => {
  const cwd = "/Users/me/hiramake";
  const menu = `branch:${cwd}`;
  Effect.gen(function* () {
    const s = yield* HtmlScene.make(AppNoDeps, {});
    s.loaded(
      "workspace",
      makeWorkspace({ lastSeq: 1, projects: new Map([[cwd, makeProject(cwd, { addedSeq: 1 })]]) }),
    ).loaded("providerModels", { providers: sampleProviderCatalog });
    const running = () => childProps(s, BranchMenuNoDeps, menu).running;
    const pickOperation = (operation: GitOperation) =>
      s.childEmit(BranchMenuNoDeps, menu, BranchMenuEvents.PickedGitOperation({ operation }));

    pickOperation("push").expectExact(PushBranch);
    expect(s.pending[0]?.command.args).toEqual({ path: cwd });
    expect(running()).toBe("push");
    s.keepPending(PushBranch);
    pickOperation("commit").expectExact(PushBranch);
    s.resolve(PushBranch, { remote: "origin", branch: "main" }).expectExact(ShowToast);
    expect(s.pending[0]?.command.args).toEqual({
      id: `pushed:${cwd}`,
      title: "プッシュしました",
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
      title: "main にマージしました",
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
      title: "main を取り込みました",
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

test("App Play integrates HiramakeClient /git/status in the sidebar and /git/diff view", async () => {
  const repoPath = "/tmp/git-app";
  const fakeWorkspace = makeWorkspace({
    lastSeq: 1,
    projects: new Map([[repoPath, makeProject(repoPath, { addedSeq: 1 })]]),
  });

  const liveStatus = makeGitStatus(repoPath, {
    branch: "main",
    upstream: "origin/main",
    ahead: 2,
    behind: 0,
    files: [
      {
        path: "src/index.ts",
        origPath: null,
        staged: null,
        unstaged: "modified",
        stagedAdditions: null,
        stagedDeletions: null,
        unstagedAdditions: 1,
        unstagedDeletions: 1,
        binary: false,
      },
    ],
  });

  const liveDiff: GitFileDiff = {
    path: repoPath,
    file: "src/index.ts",
    scope: "unstaged",
    patch: [
      "diff --git a/src/index.ts b/src/index.ts",
      "--- a/src/index.ts",
      "+++ b/src/index.ts",
      "@@ -1 +1 @@",
      "-const v = 1",
      "+const v = 2",
      "",
    ].join("\n"),
    binary: false,
    truncated: false,
  };

  const AppLiveGit = AppNoDeps.pipe(
    Component.provide(
      Layer.mergeAll(
        liveWorkspaceLayer(fakeWorkspace),
        liveThreadsLayer(() => []),
        ProviderModels.toLayer(() => Effect.succeed({ providers: sampleProviderCatalog })),
        RefreshProviderModels.toLayer(() => Effect.void),
        WorktreeGitStatus.layer.pipe(Layer.provide(HiramakeClient.layer)),
        WorktreeGitBranchChanges.layer.pipe(Layer.provide(HiramakeClient.layer)),
        WorktreeGitDiff.layer.pipe(Layer.provide(HiramakeClient.layer)),
        fileQueriesLayer({ contents: {} }),
        RefreshWorktreeGit.layer,
        RefreshAllWorktreeGit.layer,
        PullPrimaryBranches.toLayer(() => Effect.void),
        StartGitAction.toLayer(() => Effect.die("unused")),
        PushBranch.toLayer(() => Effect.die("unused")),
        MergeFromBase.toLayer(() => Effect.die("unused")),
        MergeIntoBase.toLayer(() => Effect.die("unused")),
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
        OpenInEditor.toLayer(({ path }) => Effect.succeed({ path })),
        OpenInTerminal.toLayer(({ path }) => Effect.succeed({ path })),
        CopyText.toLayer(({ text }) => Effect.succeed({ text })),
        quietAppLayer,
        SaveOpenTabs.toLayer(() => Effect.void),
        SaveLayout.toLayer(() => Effect.void),
        unusedTerminalLayers,
      ),
    ),
  );

  const PlatformTest = Layer.mergeAll(
    testConnection,
    Layer.succeed(
      HttpClient.HttpClient,
      HttpClient.make((req, url) => {
        if (req.method === "GET" && url.pathname === "/git/status") {
          return Effect.succeed(
            HttpClientResponse.fromWeb(
              req,
              new Response(JSON.stringify(liveStatus), {
                status: 200,
                headers: { "content-type": "application/json" },
              }),
            ),
          );
        }
        if (req.method === "GET" && url.pathname === "/git/diff") {
          return Effect.succeed(
            HttpClientResponse.fromWeb(
              req,
              new Response(JSON.stringify(liveDiff), {
                status: 200,
                headers: { "content-type": "application/json" },
              }),
            ),
          );
        }
        return Effect.succeed(HttpClientResponse.fromWeb(req, new Response("", { status: 204 })));
      }),
    ),
  ).pipe(Layer.provideMerge(TestHost.layer()));

  await Effect.gen(function* () {
    const play = yield* HtmlPlay.make(AppLiveGit, {});
    yield* play.expectMount(
      ShowWorktreeGit({ state: { path: repoPath, changedFiles: 1, ahead: 2, behind: 0, isPrimary: false } }),
    );

    yield* play.mounted(ShowPanelButtons, togglePanel);
    yield* play.click(launcherButton("変更"));
    yield* play.expectMount(
      ShowSidePanel({
        state: {
          open: true,
          width: defaultLayout.sidePanelWidth,
          resizing: false,
          tabs: { items: ["changes"], active: "changes" },
        },
      }),
    );
    yield* play.expect(Locator.text("const v = 2")).toExist();
  }).pipe(Effect.scoped, Effect.provide(PlatformTest), Effect.runPromise);
});
