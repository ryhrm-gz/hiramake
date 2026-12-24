import { test } from "bun:test";
import { SidebarAction, type SidebarState } from "@hiramake/protocol/window";
import { Effect } from "effect";
import { HtmlScene } from "effect/ui/html/testing";
import { ShowSidebar, ShowWorktreeGit } from "../../src/components/app/lib/windowParts";
import { SidebarNoDeps } from "../../src/components/app/Sidebar";
import { WorktreeGitNoDeps } from "../../src/components/app/WorktreeGit";
import { modifiedFile } from "../../src/fixtures/git";
import { makeGitStatus } from "./lib/builders";

test("Sidebar has the app show the projects, and passes on what the user does with them", () => {
  const state: SidebarState = {
    connected: true,
    projects: [
      {
        cwd: "/code/app",
        name: "app",
        disambiguator: null,
        collapsed: false,
        creating: false,
        approvalCount: 0,
        worktrees: [
          {
            path: "/code/app",
            label: "main",
            branch: "main",
            unnamed: false,
            isRoot: true,
            runningCount: 0,
            approvalCount: 0,
            hasSetup: false,
            setupStatus: null,
            deleting: false,
          },
        ],
      },
    ],
    activePath: "/code/app",
    error: null,
    addingProject: false,
    removingProject: false,
    confirmingRemoval: false,
  };
  Effect.gen(function* () {
    const s = yield* HtmlScene.make(SidebarNoDeps, state);
    s.expectMount(ShowSidebar({ state }));
    for (const action of [
      SidebarAction.ClickedAddProject(),
      SidebarAction.DismissedError(),
      SidebarAction.ToggledProject({ cwd: "/code/app", open: false }),
      SidebarAction.ClickedCreateWorktree({ projectCwd: "/code/app" }),
      SidebarAction.ClickedRemoveProject({ cwd: "/code/app" }),
      SidebarAction.SelectedWorktree({ path: "/code/app" }),
      SidebarAction.ClickedRemoveWorktree({ path: "/code/app" }),
      SidebarAction.ClickedOpenInEditor({ path: "/code/app" }),
      SidebarAction.ClickedOpenInTerminal({ path: "/code/app" }),
      SidebarAction.ClickedCopyPath({ path: "/code/app" }),
      SidebarAction.ClickedRunSetup({ path: "/code/app" }),
    ]) {
      s.mounted(ShowSidebar, action).emitted(action);
    }
    const failed = { ...state, error: "Git リポジトリではありません" };
    s.props(failed).expectMount(ShowSidebar({ state: failed }));
  }).pipe(Effect.scoped, Effect.runSync);
});

test("WorktreeGit tells the sidebar what git says of a worktree, once it is read", () => {
  const path = "/Users/me/hiramake";
  const shown = (state: { readonly changedFiles: number; readonly isPrimary: boolean }) =>
    ShowWorktreeGit({ state: { path, ahead: 2, behind: 1, ...state } });
  Effect.gen(function* () {
    const s = yield* HtmlScene.make(WorktreeGitNoDeps, { path, branch: "main", connected: true });
    const upstream = { upstream: "origin/main", ahead: 2, behind: 1 };
    s.loaded("status", makeGitStatus(path, { ...upstream, primaryBranch: "main" }))
      .expectMount(shown({ changedFiles: 0, isPrimary: true }))
      // The files listed may be fewer than there are
      .loaded(
        "status",
        makeGitStatus(path, {
          ...upstream,
          files: [modifiedFile("a.ts", 2, 0)],
          totalFiles: 750,
          filesTruncated: true,
          primaryBranch: "main",
        }),
      )
      .expectMount(shown({ changedFiles: 750, isPrimary: true }))
      .props({ path, branch: "develop", connected: true })
      .expectMount(shown({ changedFiles: 750, isPrimary: false }))
      .props({ path, branch: null, connected: true })
      .expectMount(shown({ changedFiles: 750, isPrimary: false }));
  }).pipe(Effect.scoped, Effect.runSync);
});
