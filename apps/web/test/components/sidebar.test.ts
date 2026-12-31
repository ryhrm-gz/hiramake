import { expect, test } from "bun:test";
import { SidebarAction, type SidebarState, type WorktreeGitState } from "@hiramake/protocol/window";
import { Effect } from "effect";
import { HtmlScene } from "effect/ui/html/testing";
import { ShowSidebar, ShowWorktreeGit, ShowWorktreeRuns } from "../../src/components/app/lib/windowParts";
import { SidebarNoDeps } from "../../src/components/app/Sidebar";
import { WorktreeGitNoDeps } from "../../src/components/app/WorktreeGit";
import { WorktreeRunsNoDeps } from "../../src/components/app/WorktreeRuns";
import { makeGitStatus, modifiedFile } from "../../src/fixtures/git";
import { makeCheck, makePullRequest } from "../../src/fixtures/pullRequest";
import { makeTerminalInfo } from "../../src/fixtures/terminal";
import { mountArgs } from "./lib/scene";

test("Sidebar has the app show the repositories, and passes on what the user does with them", () => {
  const state: SidebarState = {
    connected: true,
    projects: [],
    repositories: [
      {
        cwd: "/code/app",
        name: "app",
        disambiguator: null,
        icon: null,
        collapsed: false,
        creating: false,
        runningCount: 0,
        approvalCount: 0,
        unreadCount: 0,
        failedCount: 0,
        worktrees: [
          {
            path: "/code/app",
            label: "main",
            unnamed: false,
            naming: false,
            isRoot: true,
            runningCount: 0,
            approvalCount: 0,
            unreadCount: 0,
            failedCount: 0,
            stopped: null,
            hasSetup: false,
            setupStatus: null,
            deleting: false,
            projectStatus: null,
          },
        ],
      },
    ],
    threads: [],
    activePath: "/code/app",
    activeThreadId: null,
    isNewThread: false,
    error: null,
    addingRepository: false,
    removingRepository: false,
    confirmingRemoval: false,
  };
  Effect.gen(function* () {
    const s = yield* HtmlScene.make(SidebarNoDeps, state);
    s.expectMount(ShowSidebar({ state }));
    const action = SidebarAction.SelectedWorktree({ path: "/code/app" });
    s.mounted(ShowSidebar, action).emitted(action);
    const failed = { ...state, error: "Git リポジトリではありません" };
    s.props(failed).expectMount(ShowSidebar({ state: failed }));
  }).pipe(Effect.scoped, Effect.runSync);
});

test("WorktreeGit tells the sidebar what git says of a worktree, once it is read", () => {
  const path = "/Users/me/hiramake";
  const shown = (state: { readonly changedFiles: number } & Partial<WorktreeGitState>) =>
    ShowWorktreeGit({ state: { path, ahead: 2, behind: 1, standing: null, pullRequest: null, ...state } });
  Effect.gen(function* () {
    const s = yield* HtmlScene.make(WorktreeGitNoDeps, { path, connected: true });
    const upstream = { upstream: "origin/main", ahead: 2, behind: 1 };
    s.loaded("status", makeGitStatus(path, upstream))
      .expectMount(shown({ changedFiles: 0 }))
      // The files listed may be fewer than there are
      .loaded(
        "status",
        makeGitStatus(path, {
          ...upstream,
          files: [modifiedFile("a.ts", 2, 0)],
          totalFiles: 750,
          filesTruncated: true,
        }),
      )
      .expectMount(shown({ changedFiles: 750 }));
    const pullRequest = makePullRequest({ branch: "main", checks: [makeCheck("test", "failed")] });
    s.loaded("pullRequest", { pullRequest, problem: null }).expectMount(
      shown({ changedFiles: 750, pullRequest: { number: 12, state: "open", checksFailed: true } }),
    );
    s.loaded("pullRequest", { pullRequest: { ...pullRequest, mergeState: "conflicts" }, problem: null }).expectMount(
      shown({
        changedFiles: 750,
        standing: "conflicts",
        pullRequest: { number: 12, state: "open", checksFailed: true },
      }),
    );
  }).pipe(Effect.scoped, Effect.runSync);
});

test("WorktreeRuns tells the sidebar which run commands run in a worktree, and nothing while none does", () => {
  const path = "/Users/me/hiramake";
  const dev = { runId: "r1", name: "dev" };
  Effect.gen(function* () {
    const s = yield* HtmlScene.make(WorktreeRunsNoDeps, { path, connected: true });
    expect(mountArgs(s.view, ShowWorktreeRuns)).toBeUndefined();
    // A shell is no run command.
    s.loaded("terminals", [makeTerminalInfo("terminal-1"), makeTerminalInfo("run-1", { run: dev })]);
    s.expectMount(ShowWorktreeRuns({ state: { path, names: ["dev"] } }));
    s.loaded("terminals", [makeTerminalInfo("run-1", { run: dev, status: "exited" })]);
    expect(mountArgs(s.view, ShowWorktreeRuns)).toBeUndefined();
  }).pipe(Effect.scoped, Effect.runSync);
});
