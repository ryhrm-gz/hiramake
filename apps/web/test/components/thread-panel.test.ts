import { expect, test } from "bun:test";
import { Effect } from "effect";
import { HtmlLocator, HtmlScene } from "effect/ui/html/testing";
import { Locator } from "effect/ui/testing";
import { WorktreeBranchNoDeps } from "../../src/components/git/WorktreeBranch";
import { ApprovalCardNoDeps } from "../../src/components/thread/ApprovalCard";
import { ThreadComposerEvents, ThreadComposerNoDeps } from "../../src/components/thread/Composer";
import { ApprovalCardEvents } from "../../src/components/thread/lib/ApprovalCardModel";
import { ThreadPanelNoDeps } from "../../src/components/thread/ThreadPanel";
import { ThreadTimeline } from "../../src/components/thread/Timeline";
import { TimelineItemView } from "../../src/components/thread/TimelineItem";
import { approval, assistantMessage, claudeProps, makeThread } from "../../src/fixtures/workspace";
import { childProps, hasChild } from "./lib/scene";

test("ThreadPanel shows the branch of its folder", () => {
  const thread = makeThread();
  const props = { thread, branch: "feat", homeDir: "/Users/me", connected: true, ...claudeProps };
  Effect.gen(function* () {
    const s = yield* HtmlScene.make(ThreadPanelNoDeps, props);
    expect(childProps(s, WorktreeBranchNoDeps, "branch")).toEqual({
      path: thread.cwd,
      branch: "feat",
      homeDir: "/Users/me",
      connected: true,
    });
    // A deleted worktree has no branch
    s.props({ ...props, archived: true });
    expect(hasChild(s, WorktreeBranchNoDeps, "branch")).toBe(false);
  }).pipe(Effect.scoped, Effect.runSync);
});

test("ThreadPanel binds composer and approvals, routes failed/cleared error events, and renders ThreadTimeline", () => {
  const thread = makeThread({
    status: "running",
    activeTurnId: "turn-1",
    turnStartedAt: "2026-12-13T10:00:01.000Z",
    title: "Inspect workspace",
    pendingApprovals: [
      approval("Bash", { command: "rm -rf tmp" }, { requestId: "req-1" }),
      approval("Write", { path: "a.txt" }, { requestId: "req-2" }),
    ],
  });

  Effect.gen(function* () {
    const s = yield* HtmlScene.make(ThreadPanelNoDeps, {
      thread,
      connected: true,
      ...claudeProps,
    });

    s.expectBound({
      composer: { key: "composer" },
      queue: { key: "queue" },
      approvals: ["req-1", "req-2"],
    });
    expect(childProps(s, ThreadTimeline, "own")).toEqual({
      threadId: thread.threadId,
      provider: thread.provider,
      cwd: thread.cwd,
      activeTurnId: "turn-1",
      subagent: null,
      mentionable: claudeProps.mentionable,
      shown: true,
    });
    expect(childProps(s, ThreadComposerNoDeps, "composer")).toEqual({
      threadId: "t1",
      cwd: thread.cwd,
      provider: "claude",
      turnStartedAt: "2026-12-13T10:00:01.000Z",
      model: thread.model,
      effort: thread.effort,
      context: thread.context,
      connected: true,
      ...claudeProps,
    });

    s.childEmit(ThreadComposerNoDeps, "composer", ThreadComposerEvents.Failed({ message: "Turn failed" }))
      .expect(HtmlLocator.role("alert"))
      .toHaveText(/Turn failed/)
      .childEmit(ThreadComposerNoDeps, "composer", ThreadComposerEvents.ClearedError())
      .expect(HtmlLocator.role("alert"))
      .toBeAbsent();

    s.childEmit(ApprovalCardNoDeps, "req-1", ApprovalCardEvents.Failed({ message: "Approval failed" }))
      .expect(HtmlLocator.role("alert"))
      .toHaveText(/Approval failed/)
      .click(HtmlLocator.role("button", { name: "エラーを閉じる" }))
      .expect(HtmlLocator.role("alert"))
      .toBeAbsent();
  }).pipe(Effect.scoped, Effect.runSync);
});

test("TimelineItemView names Antigravity as the one who replies", () => {
  Effect.gen(function* () {
    const s = yield* HtmlScene.make(TimelineItemView, {
      item: assistantMessage("Hello from Antigravity"),
      provider: "antigravity",
      cwd: "/repo",
      mentionable: [],
    });
    s.expect(Locator.testId("msg-role")).toHaveText("Antigravity");
  }).pipe(Effect.scoped, Effect.runSync);
});

test("ThreadPanel for a thread kept from a deleted worktree is read-only", () => {
  const archivedThread = makeThread();
  Effect.gen(function* () {
    const s = yield* HtmlScene.make(ThreadPanelNoDeps, {
      thread: archivedThread,
      connected: true,
      archived: true,
      ...claudeProps,
    });
    s.expect(HtmlLocator.role("note")).toHaveText(/Worktree は削除されています/);
    expect(hasChild(s, ThreadComposerNoDeps, "composer")).toBe(false);
    expect(childProps(s, ThreadTimeline).threadId).toBe(archivedThread.threadId);
  }).pipe(Effect.scoped, Effect.runSync);
});
