import { test } from "bun:test"
import { Effect } from "effect"
import { HtmlLocator, HtmlScene } from "effect/ui/html/testing"
import { Locator } from "effect/ui/testing"
import {
  WorktreeSetupBannerEvents,
  WorktreeSetupBannerNoDeps,
} from "../../src/renderer/components/app/WorktreeSetupBanner"

test("WorktreeSetupBanner shows running and failed setups, stays quiet when completed, and emits rerun/dismiss", () => {
  Effect.gen(function*() {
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
    })
    running
      .expect(HtmlLocator.role("status")).toHaveText(/Worktree をセットアップ中…/)
      .expect(HtmlLocator.role("status")).toHaveText(/bun install/)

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
    })
    completed
      .expect(HtmlLocator.role("status")).toBeAbsent()
      .expect(HtmlLocator.role("alert")).toBeAbsent()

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
    })
    failed
      .expect(HtmlLocator.role("alert")).toHaveText(/コマンドが終了コード 1 で失敗しました/)
      .expect(Locator.text("error: missing package")).toExist()
      .click(HtmlLocator.role("button", { name: "再実行" }))
      .emitted(WorktreeSetupBannerEvents.ClickedRerun())
      .click(HtmlLocator.role("button", { name: "セットアップのエラーを閉じる" }))
      .emitted(WorktreeSetupBannerEvents.ClickedDismiss())
  }).pipe(Effect.scoped, Effect.runSync)
})
