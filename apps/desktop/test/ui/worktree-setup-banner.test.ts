import { expect, test } from "bun:test";
import { Effect } from "effect";
import { Component } from "effect/ui";
import { HtmlLocator, HtmlScene } from "effect/ui/html/testing";
import { Locator } from "effect/ui/testing";
import {
  WorktreeSetupBannerEvents,
  WorktreeSetupBannerNoDeps,
} from "../../src/renderer/components/app/WorktreeSetupBanner";
import { AppNoDeps } from "../../src/renderer/components/app/App";
import { BranchMenuEvents, BranchMenuNoDeps } from "../../src/renderer/components/app/BranchMenu";
import { SidebarEvents, SidebarNoDeps } from "../../src/renderer/components/app/Sidebar";
import { CommandError, RunWorktreeSetup } from "../../src/renderer/services/Commands";
import { sampleProviderCatalog } from "../../src/renderer/fixtures/workspace";
import { makeProject, makeWorkspace, makeWorktree } from "./lib/builders";
import { childProps } from "./lib/scene";

test("WorktreeSetupBanner shows running and failed setups, stays quiet when completed, and emits rerun/dismiss", () => {
  Effect.gen(function* () {
    const running = yield* HtmlScene.make(WorktreeSetupBannerNoDeps, {
      setup: {
        status: "running",
        copiedFiles: [],
        skippedFiles: [],
        command: "bun install\necho done",
        output: "",
        error: null,
      },
      connected: true,
      rerunning: false,
      dismissed: false,
    });
    running
      .expect(HtmlLocator.role("status"))
      .toHaveText(/Worktree をセットアップ中…/)
      .expect(HtmlLocator.role("status"))
      .toHaveText(/bun install/);

    const completed = yield* HtmlScene.make(WorktreeSetupBannerNoDeps, {
      setup: {
        status: "completed",
        copiedFiles: [".env"],
        skippedFiles: [],
        command: "bun install",
        output: "ok",
        error: null,
      },
      connected: true,
      rerunning: false,
      dismissed: false,
    });
    completed.expect(HtmlLocator.role("status")).toBeAbsent().expect(HtmlLocator.role("alert")).toBeAbsent();

    const failed = yield* HtmlScene.make(WorktreeSetupBannerNoDeps, {
      setup: {
        status: "failed",
        copiedFiles: [],
        skippedFiles: [],
        command: "bun install",
        output: "error: missing package",
        error: "コマンドが終了コード 1 で失敗しました",
      },
      connected: true,
      rerunning: false,
      dismissed: false,
    });
    failed
      .expect(HtmlLocator.role("alert"))
      .toHaveText(/コマンドが終了コード 1 で失敗しました/)
      .expect(Locator.text("error: missing package"))
      .toExist()
      .click(HtmlLocator.role("button", { name: "再実行" }))
      .emitted(WorktreeSetupBannerEvents.ClickedRerun())
      .click(HtmlLocator.role("button", { name: "セットアップのエラーを閉じる" }))
      .emitted(WorktreeSetupBannerEvents.ClickedDismiss());
  }).pipe(Effect.scoped, Effect.runSync);
});

test("App runs a worktree's setup again, and hides its failure until it is run once more", () => {
  const path = "/Users/me/wt/feat";
  const failedSetup = {
    status: "failed",
    copiedFiles: [],
    skippedFiles: [],
    command: "bun install",
    output: "",
    error: "exit 1",
  } as const;
  const workspace = makeWorkspace({
    lastSeq: 2,
    projects: new Map([["/Users/me/hiramake", makeProject("/Users/me/hiramake")]]),
    worktrees: new Map([[path, { ...makeWorktree(path, "/Users/me/hiramake", "feat"), setup: failedSetup }]]),
  });
  Effect.gen(function* () {
    const s = yield* HtmlScene.make(AppNoDeps, {});
    s.loaded("workspace", workspace)
      .loaded("providerModels", { providers: sampleProviderCatalog })
      .childEmit(SidebarNoDeps, SidebarEvents.SelectedWorktree({ path }));
    const key = `setup-banner:${path}`;
    const banner = () => childProps(s, WorktreeSetupBannerNoDeps, key);
    expect(banner()).toMatchObject({ setup: failedSetup, rerunning: false, dismissed: false });

    s.childEmit(WorktreeSetupBannerNoDeps, key, WorktreeSetupBannerEvents.ClickedDismiss());
    expect(banner().dismissed).toBe(true);

    s.childEmit(BranchMenuNoDeps, `branch:${path}`, BranchMenuEvents.ClickedRunSetup()).expectExact(RunWorktreeSetup);
    expect(s.pending[0]?.command.args).toEqual({ path });
    expect(banner()).toMatchObject({ rerunning: true, dismissed: false });
    // It is not started twice
    s.keepPending(RunWorktreeSetup)
      .childEmit(WorktreeSetupBannerNoDeps, key, WorktreeSetupBannerEvents.ClickedRerun())
      .expectExact(RunWorktreeSetup)
      .fail(RunWorktreeSetup, new CommandError({ message: "Worktree が見つかりません" }));
    expect(banner().rerunning).toBe(false);
    expect(childProps(s, SidebarNoDeps).error).toBe("Worktree が見つかりません");

    s.childEmit(WorktreeSetupBannerNoDeps, key, WorktreeSetupBannerEvents.ClickedRerun());
    expect(childProps(s, SidebarNoDeps).error).toBeNull();
    s.resolve(RunWorktreeSetup, Component.noop).expectNone();
    expect(banner().rerunning).toBe(false);
  }).pipe(Effect.scoped, Effect.runSync);
});
