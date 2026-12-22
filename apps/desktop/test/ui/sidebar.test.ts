import { test } from "bun:test";
import { Effect } from "effect";
import { Component } from "effect/ui";
import { Collapsible } from "effect/ui/kit";
import { HtmlLocator, HtmlScene } from "effect/ui/html/testing";
import { Locator } from "effect/ui/testing";
import { SidebarEvents, SidebarNoDeps } from "../../src/renderer/components/app/Sidebar";
import { toggleOpen } from "./lib/scene";

test("SidebarNoDeps renders project tree, badges, errors, and emits actions", () => {
  const baseProps: Component.Props<typeof SidebarNoDeps> = {
    connected: true,
    projects: [
      {
        cwd: "/Users/me/hiramake",
        name: "hiramake",
        disambiguator: null,
        collapsed: false,
        creating: false,
        approvalCount: 1,
        worktrees: [
          {
            path: "/Users/me/hiramake",
            label: "main",
            branch: "main",
            unnamed: false,
            isRoot: true,
            runningCount: 0,
            approvalCount: 0,
            deleting: false,
          },
          {
            path: "/Users/me/hiramake/hiramake/k3j9x2",
            label: "fix/sidebar",
            branch: "fix/sidebar",
            unnamed: false,
            isRoot: false,
            runningCount: 1,
            approvalCount: 1,
            deleting: false,
          },
        ],
      },
      {
        cwd: "/Users/me/other",
        name: "other",
        disambiguator: null,
        collapsed: false,
        creating: false,
        approvalCount: 0,
        worktrees: [
          {
            path: "/Users/me/other",
            label: "develop",
            branch: "develop",
            unnamed: false,
            isRoot: true,
            runningCount: 0,
            approvalCount: 0,
            deleting: false,
          },
        ],
      },
    ],
    activePath: "/Users/me/hiramake/hiramake/k3j9x2",
    error: null,
    addingProject: false,
    removingProject: false,
    confirmingRemoval: false,
  };

  Effect.gen(function* () {
    const s = yield* HtmlScene.make(SidebarNoDeps, {
      ...baseProps,
      connected: false,
      projects: [],
    });
    s.expect(HtmlLocator.role("button", { name: "プロジェクトを追加" })).toBeDisabled();

    const hiramakeToggle = HtmlLocator.role("button", { name: /^hiramake(?:$|承認)/ });
    const worktreeRow = HtmlLocator.role("button", { name: /^fix\/sidebar/ });

    s.props(baseProps)
      .expect(HtmlLocator.role("button", { name: "プロジェクトを追加" }))
      .toBeDisabled(false)
      .expect(hiramakeToggle)
      .toHaveAttribute("aria-expanded", "true")
      .expect(worktreeRow)
      .toHaveAttribute("aria-current", "true")
      .expect(HtmlLocator.role("button", { name: /^develop/ }))
      .toExist()
      .expect(HtmlLocator.role("button", { name: /^Worktree main を削除/ }))
      .toBeAbsent()
      .expect(Locator.text("承認待ち 1"))
      .toExist()
      .expect(Locator.text("実行中"))
      .toExist()
      .click(HtmlLocator.role("button", { name: "プロジェクトを追加" }))
      .emitted(SidebarEvents.ClickedAddProject())
      .childEmit(Collapsible, "/Users/me/hiramake", toggleOpen(false))
      .emitted(SidebarEvents.ToggledProject({ cwd: "/Users/me/hiramake", open: false }));

    // Collapsed project hides worktree rows and keeps the project-level approval badge
    s.props({
      ...baseProps,
      projects: [{ ...baseProps.projects[0]!, collapsed: true, creating: true }, baseProps.projects[1]!],
      error: "Git リポジトリではありません — 先に `git init` を実行してください (/Users/me/plain)",
      activePath: null,
    })
      .expect(hiramakeToggle)
      .toHaveAttribute("aria-expanded", "false")
      .expect(worktreeRow)
      .toBeAbsent()
      .expect(Locator.text("承認待ち 1"))
      .toExist()
      .expect(HtmlLocator.role("button", { name: "hiramake に新しい Worktree を作成" }))
      .toBeDisabled()
      .expect(HtmlLocator.role("alert"))
      .toHaveText(/Git リポジトリではありません/)
      .click(HtmlLocator.role("button", { name: "サイドバーのエラーを閉じる" }))
      .emitted(SidebarEvents.DismissedError())
      .click(HtmlLocator.role("button", { name: /設定/ }))
      .emitted(SidebarEvents.ClickedSettings())
      .click(HtmlLocator.role("button", { name: "プロジェクト hiramake を削除" }))
      .emitted(SidebarEvents.ClickedRemoveProject({ cwd: "/Users/me/hiramake" }));

    // A worktree whose branch has no name yet is dimmed
    const named = baseProps.projects[0]!.worktrees[1]!;
    s.props({
      ...baseProps,
      projects: [
        {
          ...baseProps.projects[0]!,
          worktrees: [named, { ...named, path: "/wt/new", label: "新しいワークツリー", unnamed: true }],
        },
      ],
    })
      .expect(Locator.text("新しいワークツリー"))
      .toHaveAttribute("class", "min-w-0 truncate text-tx-2")
      .expect(Locator.text("fix/sidebar"))
      .toHaveAttribute("class", "min-w-0 truncate");

    // Deleting worktree disables delete button and displays deleting badge
    s.props({
      ...baseProps,
      projects: [
        {
          ...baseProps.projects[0]!,
          worktrees: [
            baseProps.projects[0]!.worktrees[0]!,
            { ...baseProps.projects[0]!.worktrees[1]!, deleting: true },
          ],
        },
        baseProps.projects[1]!,
      ],
    })
      .expect(HtmlLocator.role("button", { name: "Worktree fix/sidebar を削除" }))
      .toBeDisabled()
      .expect(Locator.text("削除中…"))
      .toExist();
  }).pipe(Effect.scoped, Effect.runSync);
});
