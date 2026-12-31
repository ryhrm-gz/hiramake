import { expect, test } from "bun:test";
import { Effect } from "effect";
import { Component } from "effect/ui";
import { HtmlLocator, HtmlScene } from "effect/ui/html/testing";
import { Locator } from "effect/ui/testing";
import { WorktreeBranchNoDeps } from "../../src/components/git/WorktreeBranch";
import { ApprovalCardNoDeps } from "../../src/components/thread/ApprovalCard";
import { ThreadComposerEvents, ThreadComposerNoDeps } from "../../src/components/thread/Composer";
import { ApprovalCardEvents } from "../../src/components/thread/lib/ApprovalCardModel";
import { threadProjectOf } from "../../src/components/project/lib/threadProject";
import { ThreadPanelEvents } from "../../src/components/thread/ThreadPanel";
import { ThreadTimeline, TimelineEvents } from "../../src/components/thread/Timeline";
import { TimelineItemView } from "../../src/components/thread/TimelineItem";
import { sampleProject, sampleProjectWorkspace } from "../../src/fixtures/projects";
import { approval, assistantMessage, claudeProps, makeThread } from "../../src/fixtures/workspace";
import { CommandError, ConfirmRewindThread, RewindThread } from "../../src/services/Commands";
import { AddPassageComment } from "../../src/services/PassageComments";
import { childProps, hasChild, threadPanelScene } from "./lib/scene";

test("ThreadPanel shows the branch of its folder", () => {
  const thread = makeThread();
  const props = { thread, branch: "feat", homeDir: "/Users/me", connected: true, ...claudeProps };
  Effect.gen(function* () {
    const s = yield* threadPanelScene(props);
    expect(childProps(s, WorktreeBranchNoDeps, "branch")).toEqual({
      path: thread.cwd,
      branch: "feat",
      naming: false,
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
    const s = yield* threadPanelScene({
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
      rewindable: true,
    });
    expect(childProps(s, ThreadComposerNoDeps, "composer")).toEqual({
      threadId: "t1",
      cwd: thread.cwd,
      provider: "claude",
      turnStartedAt: "2026-12-13T10:00:01.000Z",
      model: thread.model,
      effort: thread.effort,
      context: thread.context,
      usageLines: [],
      connected: true,
      role: null,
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
      .click(HtmlLocator.role("button", { name: "Dismiss error" }))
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
    const s = yield* threadPanelScene({
      thread: archivedThread,
      connected: true,
      archived: true,
      ...claudeProps,
    });
    s.expect(HtmlLocator.role("note")).toHaveText(/worktree was deleted/);
    expect(hasChild(s, ThreadComposerNoDeps, "composer")).toBe(false);
    expect(childProps(s, ThreadTimeline).threadId).toBe(archivedThread.threadId);
  }).pipe(Effect.scoped, Effect.runSync);
});

test("ThreadPanel takes its thread back to before a message once the user agrees, and gives them its text again", () => {
  const thread = makeThread();
  const props = { thread, connected: true, ...claudeProps };
  const turn = { turnId: "turn-2", text: "Fix the bug" };
  const rewindable = (s: Parameters<typeof childProps>[0]) => childProps(s, ThreadTimeline, "own").rewindable;
  Effect.gen(function* () {
    const s = yield* threadPanelScene(props);
    expect(rewindable(s)).toBe(true);

    // Declined: nothing happens.
    s.childEmit(ThreadTimeline, "own", TimelineEvents.RequestedRewind(turn)).expectExact(ConfirmRewindThread);
    expect(s.pending[0]?.command.args).toEqual({ threadId: thread.threadId, turnId: "turn-2" });
    expect(rewindable(s)).toBe(false);
    s.resolve(ConfirmRewindThread, false).expectExact();
    expect(rewindable(s)).toBe(true);

    // Agreed: the server takes it back, and the message's text is the draft's.
    s.childEmit(ThreadTimeline, "own", TimelineEvents.RequestedRewind(turn))
      .resolve(ConfirmRewindThread, true)
      .expectExact(RewindThread);
    expect(s.pending[0]?.command.args).toEqual({ threadId: thread.threadId, turnId: "turn-2" });
    expect(rewindable(s)).toBe(false);
    s.resolve(RewindThread, Component.noop).expectExact(AddPassageComment);
    expect(s.pending[0]?.command.args).toEqual({
      tabId: thread.threadId,
      comment: { passage: "", comment: "Fix the bug", send: false },
    });
    s.resolve(AddPassageComment, Component.noop);

    // Refused by the server: it says why, and the thread is as it was.
    s.childEmit(ThreadTimeline, "own", TimelineEvents.RequestedRewind(turn))
      .resolve(ConfirmRewindThread, true)
      .fail(RewindThread, new CommandError({ message: "ターンの実行中です" }))
      .expect(HtmlLocator.role("alert"))
      .toHaveText(/ターンの実行中です/);

    // Not where nothing can be sent either.
    s.props({ ...props, connected: false });
    expect(rewindable(s)).toBe(false);
    s.props({ ...props, archived: true });
    expect(rewindable(s)).toBe(false);
  }).pipe(Effect.scoped, Effect.runSync);
});

test("ThreadPanel for a project lead aggregates pending member approvals and opens the member thread", () => {
  const baseWorkspace = sampleProjectWorkspace(sampleProject());
  const member = baseWorkspace.threads.get("t-agents")!;
  const memberApproval = approval("Bash", { command: "bun test" }, { requestId: "req-member-1" });
  const workspace = {
    ...baseWorkspace,
    threads: new Map(baseWorkspace.threads).set(member.threadId, {
      ...member,
      pendingApprovals: [memberApproval],
    }),
  };
  const lead = workspace.threads.get("lead")!;
  const project = threadProjectOf(workspace, lead, true);
  Effect.gen(function* () {
    const s = yield* threadPanelScene({
      thread: lead,
      connected: true,
      ...claudeProps,
      project,
    });
    s.expectBound({
      composer: { key: "composer" },
      queue: { key: "queue" },
      approvals: ["req-member-1"],
    });
    expect(childProps(s, ApprovalCardNoDeps, "req-member-1")).toEqual({
      threadId: "t-agents",
      cwd: member.cwd,
      approval: memberApproval,
      connected: true,
    });
    s.click(HtmlLocator.role("button", { name: 'Open "エージェントのページ"' })).emitted(
      ThreadPanelEvents.OpenedThread({ threadId: "t-agents" }),
    );
  }).pipe(Effect.scoped, Effect.runSync);
});
