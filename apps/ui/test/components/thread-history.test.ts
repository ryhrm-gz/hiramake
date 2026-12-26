import { expect, test } from "bun:test";
import { defaultSettings } from "@hiramake/protocol";
import { Effect } from "effect";
import { HtmlLocator, HtmlScene } from "effect/ui/html/testing";
import { Locator } from "effect/ui/testing";
import { buildThreadHistoryProps, ThreadHistory, ThreadHistoryEvents } from "../../src/components/app/ThreadHistory";
import { worktreesForProject } from "../../src/state/WorkspaceState";
import { makeProject, makeThread, makeWorkspace, makeWorktree } from "../../src/fixtures/workspace";

test("ThreadHistory lists the worktree's threads, marks the one shown, and reports the one clicked", () => {
  const latest = makeThread({
    threadId: "t-recent",
    provider: "antigravity",
    cwd: "/Users/me/hiramake",
    createdSeq: 5,
    title: "Latest task",
    status: "running",
  });
  const kept = makeThread({
    threadId: "t-kept",
    projectId: "/Users/me/hiramake",
    worktreeId: "/Users/me/wt/old",
    cwd: "/Users/me/wt/old",
    createdSeq: 3,
    title: "Kept task",
    unread: true,
  });
  const workspace = makeWorkspace({
    projects: new Map([["/Users/me/hiramake", makeProject("/Users/me/hiramake")]]),
    worktrees: new Map([
      ["/Users/me/wt/old", { ...makeWorktree("/Users/me/wt/old", "/Users/me/hiramake", "old"), removed: true }],
    ]),
    threads: new Map([
      [latest.threadId, latest],
      [kept.threadId, kept],
    ]),
    settings: { ...defaultSettings, deleteThreadsWithWorktree: false },
  });
  const entry = worktreesForProject(workspace, makeProject("/Users/me/hiramake"))[0]!;
  Effect.gen(function* () {
    const s = yield* HtmlScene.make(
      ThreadHistory,
      buildThreadHistoryProps(workspace, entry, { shownThreadId: "t-recent", canDelete: true, watchedThread: null }),
    );
    s.expect(HtmlLocator.role("button", { name: /^Antigravity.*Latest task/ }))
      .toHaveAttribute("aria-current", "true")
      .expect(HtmlLocator.role("button", { name: /^Claude.*Kept task/ }))
      .toHaveText(/削除済み Worktree old/)
      .expect(HtmlLocator.role("img", { name: "未読" }))
      .toExist();
    // Not while the user has the thread before them.
    s.props(
      buildThreadHistoryProps(workspace, entry, { shownThreadId: "t-kept", canDelete: true, watchedThread: "t-kept" }),
    )
      .expect(HtmlLocator.role("img", { name: "未読" }))
      .toBeAbsent();
    expect(s.all(HtmlLocator.role("listitem")).map((item) => Locator.textOf(item))).toEqual([
      "Latest task実行中",
      "Kept task削除済み Worktree old",
    ]);
    s.click(HtmlLocator.role("button", { name: /^Claude.*Kept task/ }))
      .emitted(ThreadHistoryEvents.OpenedThread({ threadId: "t-kept" }))
      .click(HtmlLocator.role("button", { name: "スレッド Kept task を削除" }))
      .emitted(ThreadHistoryEvents.ClickedDelete({ threadId: "t-kept" }))
      .props(buildThreadHistoryProps(workspace, entry, { shownThreadId: null, canDelete: false, watchedThread: null }))
      .expect(HtmlLocator.role("button", { name: "スレッド Kept task を削除" }))
      .toBeDisabled()
      .props(buildThreadHistoryProps(makeWorkspace(), entry, { shownThreadId: null, canDelete: true, watchedThread: null }))
      .expect(Locator.text("この Worktree にはまだスレッドがありません"))
      .toExist();
  }).pipe(Effect.scoped, Effect.runSync);
});
