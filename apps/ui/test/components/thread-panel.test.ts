import { expect, test } from "bun:test";
import { Effect } from "effect";
import { HtmlLocator, HtmlScene } from "effect/ui/html/testing";
import { Locator } from "effect/ui/testing";
import { WorktreeBranchNoDeps } from "../../src/components/git/WorktreeBranch";
import { ApprovalCardEvents, ApprovalCardNoDeps } from "../../src/components/thread/ApprovalCard";
import { ThreadComposerEvents, ThreadComposerNoDeps } from "../../src/components/thread/Composer";
import { ThreadPanelNoDeps } from "../../src/components/thread/ThreadPanel";
import { ThreadTimeline } from "../../src/components/thread/Timeline";
import { TimelineItemView } from "../../src/components/thread/TimelineItem";
import { makeThread } from "./lib/builders";
import { childProps, hasChild } from "./lib/scene";

test("ThreadPanel shows the branch of its folder", () => {
  const thread = makeThread();
  const props = { thread, branch: "feat", homeDir: "/Users/me", connected: true };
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
      {
        requestId: "req-1",
        toolName: "Bash",
        inputJson: '{\n  "command": "rm -rf tmp"\n}',
        reason: "Needs shell permission",
        at: "2026-12-13T10:00:02.000Z",
      },
      {
        requestId: "req-2",
        toolName: "Write",
        inputJson: '{\n  "path": "a.txt"\n}',
        reason: null,
        at: "2026-12-13T10:00:03.000Z",
      },
    ],
  });

  Effect.gen(function* () {
    const s = yield* HtmlScene.make(ThreadPanelNoDeps, {
      thread,
      connected: true,
    });

    s.expectBound({
      composer: { key: "composer" },
      queue: { key: "queue" },
      approvals: ["req-1", "req-2"],
    });
    expect(childProps(s, ThreadTimeline)).toEqual({
      threadId: thread.threadId,
      provider: thread.provider,
      cwd: thread.cwd,
      activeTurnId: "turn-1",
    });
    expect(childProps(s, ThreadComposerNoDeps, "composer")).toEqual({
      threadId: "t1",
      cwd: thread.cwd,
      provider: "claude",
      turnStartedAt: "2026-12-13T10:00:01.000Z",
      model: thread.model,
      effort: thread.effort,
      connected: true,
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
      item: {
        _tag: "AssistantMessage",
        id: "seq-2",
        turnId: "turn-1",
        text: "Hello from Antigravity",
        streaming: false,
        parentToolUseId: null,
        at: "2026-12-13T10:00:02.000Z",
      },
      provider: "antigravity",
      cwd: "/repo",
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
    });
    s.expect(HtmlLocator.role("note")).toHaveText(/Worktree は削除されています/);
    expect(hasChild(s, ThreadComposerNoDeps, "composer")).toBe(false);
    expect(childProps(s, ThreadTimeline).threadId).toBe(archivedThread.threadId);
  }).pipe(Effect.scoped, Effect.runSync);
});
