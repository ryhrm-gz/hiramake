import { expect, test } from "bun:test";
import { defaultSettings } from "@hiramake/protocol";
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
import { worktreesForProject } from "../../src/state/WorkspaceState";
import { dayGroupLabel } from "../../src/components/app/lib/dayGroups";
import { NameText } from "../../src/components/kit/NameText";
import { agoLabel } from "../../src/components/kit/lib/agoLabel";
import { at, makeProject, makeThread, makeWorkspace, makeWorktree } from "../../src/fixtures/workspace";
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
    naming: { threadIds: ["t-recent"], worktreeIds: [] },
  });
  const entry = worktreesForProject(workspace, makeProject("/Users/me/hiramake"))[0]!;
  Effect.gen(function* () {
    const s = yield* HtmlScene.make(
      ThreadHistory,
      buildThreadHistoryProps(workspace, entry, { shownThreadId: "t-recent", canDelete: true, watchedThread: null }),
    );
    s.subscription("clock", ThreadHistoryMessage.Ticked({ now: at(12 * 60) }));
    s.expect(HtmlLocator.role("button", { name: /^Antigravity/ }))
      .toHaveAttribute("aria-current", "true")
      .expect(HtmlLocator.role("button", { name: /^Claude/ }))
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
      "実行中",
      "削除済み Worktree old12 分前",
    ]);
    expect(childProps(s, NameText, "t-recent")).toEqual({ text: "Latest task", naming: true });
    expect(childProps(s, NameText, "t-kept")).toEqual({ text: "Kept task", naming: false });
    s.click(HtmlLocator.role("button", { name: /^Claude/ }))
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

const NOW = "2026-12-27T10:00:00.000Z";

test.each([
  ["2026-12-27T10:00:30.000Z", "今日", "たった今"],
  ["2026-12-27T00:00:00.000Z", "今日", "10 時間前"],
  ["2026-12-26T23:59:00.000Z", "昨日", "10 時間前"],
  ["2026-12-26T00:00:00.000Z", "昨日", "1 日前"],
  // Less than 48 hours, but two days of the calendar.
  ["2026-12-25T23:00:00.000Z", "過去 7 日間", "2 日前"],
  ["2026-12-21T00:00:00.000Z", "過去 7 日間", "6 日前"],
  ["2026-12-20T23:59:00.000Z", "過去 30 日間", "12/20"],
  ["2026-11-28T00:00:00.000Z", "過去 30 日間", "11/28"],
  ["2026-11-27T23:59:00.000Z", "11月", "11/27"],
  ["2025-12-27T10:00:00.000Z", "2025年12月", "12/27"],
])("a thread of %s is under %s, as %s", (time, group, ago) => {
  expect([dayGroupLabel(time, NOW), agoLabel(time, NOW)]).toEqual([group, ago]);
});

test("ThreadHistory groups the threads by day, those at work today, and goes on with the clock", () =>
  Effect.gen(function* () {
    const cwd = "/Users/me/hiramake";
    const thread = (threadId: string, lastActiveAt: string, overrides = {}) =>
      [threadId, makeThread({ threadId, title: threadId, projectId: cwd, cwd, lastActiveAt, ...overrides })] as const;
    const workspace = makeWorkspace({
      projects: new Map([[cwd, makeProject(cwd)]]),
      threads: new Map([
        // Started last, but not at work for the longest.
        thread("old", "2026-11-02T09:00:00.000Z", { createdSeq: 9 }),
        thread("yesterday", "2026-12-26T09:00:00.000Z"),
        thread("today", "2026-12-27T09:58:00.000Z"),
        thread("running", "2026-12-25T09:00:00.000Z", { status: "running" }),
      ]),
    });
    const entry = worktreesForProject(workspace, makeProject(cwd))[0]!;
    yield* TestClock.setTime(Date.parse(NOW));
    const p = yield* HtmlPlay.make(
      ThreadHistory,
      buildThreadHistoryProps(workspace, entry, { shownThreadId: null, canDelete: true, watchedThread: null }),
    );
    const group = (name: string) => HtmlLocator.role("region", { name });
    yield* p.expect(group("今日")).toHaveText("今日running実行中today2 分前");
    yield* p.expect(group("昨日")).toHaveText("昨日yesterday1 日前");
    yield* p.expect(group("11月")).toHaveText("11月old11/2");
    yield* TestClock.adjust("3 minutes");
    yield* p.expect(group("今日")).toHaveText("今日running実行中today5 分前");
  }).pipe(Effect.scoped, Effect.provide(TestHost.layer()), Effect.provide(TestClock.layer()), Effect.runPromise));
