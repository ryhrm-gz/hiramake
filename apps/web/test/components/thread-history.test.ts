import { expect, test } from "bun:test";
import { Effect } from "effect";
import { TestClock } from "effect/testing";
import { HtmlLocator, HtmlPlay, HtmlScene } from "effect/ui/html/testing";
import { Locator, TestHost } from "effect/ui/testing";
import {
  buildThreadHistoryProps,
  ThreadHistory,
  ThreadHistoryEvents,
  ThreadHistoryMessage,
} from "../../src/components/app/ThreadHistory";
import { worktreesForRepository } from "../../src/state/WorkspaceState";
import { dayGroupLabel } from "../../src/components/app/lib/dayGroups";
import { NameText } from "../../src/components/kit/NameText";
import { agoLabel } from "../../src/components/kit/lib/agoLabel";
import { at, makeRepository, makeThread, makeWorkspace, makeWorktree } from "../../src/fixtures/workspace";
import { childProps } from "./lib/scene";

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
    repositoryId: "/Users/me/hiramake",
    worktreeId: "/Users/me/wt/old",
    cwd: "/Users/me/wt/old",
    createdSeq: 3,
    title: "Kept task",
    unread: true,
  });
  const workspace = makeWorkspace({
    repositories: new Map([["/Users/me/hiramake", makeRepository("/Users/me/hiramake")]]),
    worktrees: new Map([
      ["/Users/me/wt/old", { ...makeWorktree("/Users/me/wt/old", "/Users/me/hiramake", "old"), removed: true }],
    ]),
    threads: new Map([
      [latest.threadId, latest],
      [kept.threadId, kept],
    ]),
    naming: { threadIds: ["t-recent"], worktreeIds: [] },
  });
  const entry = worktreesForRepository(workspace, makeRepository("/Users/me/hiramake"))[0]!;
  Effect.gen(function* () {
    const s = yield* HtmlScene.make(
      ThreadHistory,
      buildThreadHistoryProps(workspace, entry, { shownThreadId: "t-recent", canDelete: true, watchedThreads: [] }),
    );
    s.subscription("clock", ThreadHistoryMessage.Ticked({ now: at(12 * 60) }));
    s.expect(HtmlLocator.role("button", { name: /^Antigravity/ }))
      .toHaveAttribute("aria-current", "true")
      .expect(HtmlLocator.role("button", { name: /^Claude/ }))
      .toHaveText(/Deleted worktree old/)
      .expect(HtmlLocator.role("img", { name: "Unread" }))
      .toExist();
    const failed = { ...workspace, threads: new Map(workspace.threads).set(kept.threadId, { ...kept, failed: true }) };
    s.props(buildThreadHistoryProps(failed, entry, { shownThreadId: null, canDelete: true, watchedThreads: [] }))
      .expect(HtmlLocator.role("img", { name: "Failed" }))
      .toExist();
    // Not while the user has the thread before them.
    s.props(
      buildThreadHistoryProps(workspace, entry, {
        shownThreadId: "t-kept",
        canDelete: true,
        watchedThreads: ["t-kept"],
      }),
    )
      .expect(HtmlLocator.role("img", { name: "Unread" }))
      .toBeAbsent();
    expect(s.all(HtmlLocator.role("listitem")).map((item) => Locator.textOf(item))).toEqual([
      "Running",
      "Deleted worktree old12 min ago",
    ]);
    expect(childProps(s, NameText, "t-recent")).toEqual({ text: "Latest task", naming: true });
    expect(childProps(s, NameText, "t-kept")).toEqual({ text: "Kept task", naming: false });
    s.click(HtmlLocator.role("button", { name: /^Claude/ }))
      .emitted(ThreadHistoryEvents.OpenedThread({ threadId: "t-kept" }))
      .click(HtmlLocator.role("button", { name: "Delete thread Kept task" }))
      .emitted(ThreadHistoryEvents.ClickedDelete({ threadId: "t-kept" }))
      .props(buildThreadHistoryProps(workspace, entry, { shownThreadId: null, canDelete: false, watchedThreads: [] }))
      .expect(HtmlLocator.role("button", { name: "Delete thread Kept task" }))
      .toBeDisabled()
      .props(
        buildThreadHistoryProps(makeWorkspace(), entry, { shownThreadId: null, canDelete: true, watchedThreads: [] }),
      )
      .expect(Locator.text("No threads in this worktree yet"))
      .toExist();
  }).pipe(Effect.scoped, Effect.runSync);
});

const NOW = "2026-12-27T10:00:00.000Z";

test.each([
  ["2026-12-27T10:00:30.000Z", "Today", "Just now", "今日", "たった今"],
  ["2026-12-27T00:00:00.000Z", "Today", "10 hr ago", "今日", "10 時間前"],
  ["2026-12-26T23:59:00.000Z", "Yesterday", "10 hr ago", "昨日", "10 時間前"],
  ["2026-12-26T00:00:00.000Z", "Yesterday", "1 day ago", "昨日", "1 日前"],
  // Less than 48 hours, but two days of the calendar.
  ["2026-12-25T23:00:00.000Z", "Past 7 Days", "2 days ago", "過去 7 日間", "2 日前"],
  ["2026-12-21T00:00:00.000Z", "Past 7 Days", "6 days ago", "過去 7 日間", "6 日前"],
  ["2026-12-20T23:59:00.000Z", "Past 30 Days", "12/20", "過去 30 日間", "12/20"],
  ["2026-11-28T00:00:00.000Z", "Past 30 Days", "11/28", "過去 30 日間", "11/28"],
  ["2026-11-27T23:59:00.000Z", "November", "11/27", "11月", "11/27"],
  ["2025-12-27T10:00:00.000Z", "December 2025", "12/27", "2025年12月", "12/27"],
])("a thread of %s is under %s, as %s", (time, group, ago, jaGroup, jaAgo) => {
  expect([dayGroupLabel(time, NOW), agoLabel(time, NOW)]).toEqual([group, ago]);
  expect([dayGroupLabel(time, NOW, "ja"), agoLabel(time, NOW, "ja")]).toEqual([jaGroup, jaAgo]);
});

test("ThreadHistory groups the threads by day, those at work today, and goes on with the clock", () =>
  Effect.gen(function* () {
    const cwd = "/Users/me/hiramake";
    const thread = (threadId: string, lastActiveAt: string, overrides = {}) =>
      [
        threadId,
        makeThread({ threadId, title: threadId, repositoryId: cwd, cwd, lastActiveAt, ...overrides }),
      ] as const;
    const workspace = makeWorkspace({
      repositories: new Map([[cwd, makeRepository(cwd)]]),
      threads: new Map([
        // Started last, but not at work for the longest.
        thread("old", "2026-11-02T09:00:00.000Z", { createdSeq: 9 }),
        thread("yesterday", "2026-12-26T09:00:00.000Z"),
        thread("today", "2026-12-27T09:58:00.000Z"),
        thread("running", "2026-12-25T09:00:00.000Z", { status: "running" }),
      ]),
    });
    const entry = worktreesForRepository(workspace, makeRepository(cwd))[0]!;
    yield* TestClock.setTime(Date.parse(NOW));
    const p = yield* HtmlPlay.make(
      ThreadHistory,
      buildThreadHistoryProps(workspace, entry, { shownThreadId: null, canDelete: true, watchedThreads: [] }),
    );
    const group = (name: string) => HtmlLocator.role("region", { name });
    yield* p.expect(group("Today")).toHaveText("TodayrunningRunningtoday2 min ago");
    yield* p.expect(group("Yesterday")).toHaveText("Yesterdayyesterday1 day ago");
    yield* p.expect(group("November")).toHaveText("Novemberold11/2");
    yield* TestClock.adjust("3 minutes");
    yield* p.expect(group("Today")).toHaveText("TodayrunningRunningtoday5 min ago");
  }).pipe(Effect.scoped, Effect.provide(TestHost.layer()), Effect.provide(TestClock.layer()), Effect.runPromise));
