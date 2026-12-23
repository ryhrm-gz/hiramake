import { expect, test } from "bun:test";
import { defaultSettings } from "@hiramake/protocol";
import { Effect } from "effect";
import { HtmlLocator, HtmlScene } from "effect/ui/html/testing";
import { Locator } from "effect/ui/testing";
import { sampleProviderCatalog } from "../../src/fixtures/workspace";
import { WorktreeBranchNoDeps } from "../../src/components/git/WorktreeBranch";
import { ApprovalCardEvents, ApprovalCardNoDeps } from "../../src/components/thread/ApprovalCard";
import { PromptInput } from "../../src/components/thread/PromptInput";
import { ThreadComposerEvents, ThreadComposerNoDeps } from "../../src/components/thread/Composer";
import { ThreadPanelNoDeps } from "../../src/components/thread/ThreadPanel";
import { ThreadTimeline } from "../../src/components/thread/Timeline";
import { TimelineItemView } from "../../src/components/thread/TimelineItem";
import { makeThread } from "./lib/builders";
import { childProps, hasChild, selectValues, selectedValue } from "./lib/scene";

test("ThreadPanel shows its folder from the home folder, next to its branch", () => {
  const thread = makeThread();
  const props = { thread, branch: "feat", homeDir: "/Users/me", connected: true };
  Effect.gen(function* () {
    const s = yield* HtmlScene.make(ThreadPanelNoDeps, props);
    s.expect(Locator.text("~/hiramake")).toExist();
    expect(childProps(s, WorktreeBranchNoDeps, "branch")).toEqual({
      path: thread.cwd,
      branch: "feat",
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
      approvals: ["req-1", "req-2"],
    });
    expect(childProps(s, ThreadTimeline)).toEqual({
      threadId: thread.threadId,
      provider: thread.provider,
      cwd: thread.cwd,
      pendingApprovalsCount: 2,
      activeTurnId: "turn-1",
    });
    expect(childProps(s, ThreadComposerNoDeps, "composer")).toEqual({
      threadId: "t1",
      cwd: thread.cwd,
      provider: "claude",
      status: "running",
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

test("ThreadComposer, TimelineItemView, and ThreadPanel render Antigravity role label, placeholder, model, and effort options", () => {
  const antigravityCatalog = sampleProviderCatalog.find((p) => p.provider === "antigravity")!;
  const thread = makeThread({
    provider: "antigravity",
    model: "gemini-4-neon",
    effort: "high",
  });
  const reply = {
    _tag: "AssistantMessage",
    id: "seq-2",
    turnId: "turn-1",
    text: "Hello from Antigravity",
    streaming: false,
    parentToolUseId: null,
    at: "2026-12-13T10:00:02.000Z",
  } as const;

  Effect.gen(function* () {
    const composerScene = yield* HtmlScene.make(ThreadComposerNoDeps, {
      threadId: thread.threadId,
      cwd: thread.cwd,
      provider: "antigravity",
      status: "idle",
      model: "gemini-4-neon",
      effort: "high",
      connected: true,
      agentSettings: defaultSettings.agents.antigravity,
      providerCatalog: antigravityCatalog,
    });
    const modelSelect = HtmlLocator.role("combobox", { name: "Model" });

    composerScene.expect(modelSelect).toExist();
    expect(selectValues(composerScene, "model", "Model")).toEqual([
      "gemini-4-neon",
      "gemini-4-carbon",
      "gemini-pro-orchestrator-neon",
      "claude-opus-5-5",
    ]);
    expect(selectValues(composerScene, "effort", "Effort")).toEqual(["low", "medium", "high", "xhigh"]);
    expect(selectedValue(composerScene, "effort", "Effort")).toBe("high");
    composerScene
      .expect(HtmlLocator.role("combobox", { name: "権限モード" }))
      .toBeAbsent()
      .expect(Locator.testId("thread-provider"))
      .toHaveText("Antigravity");
    expect(childProps(composerScene, PromptInput).placeholder).toBe(
      "Antigravity に調査・編集・コマンド実行を依頼… (Cmd/Ctrl+Enter で送信、Enter で改行)",
    );
    composerScene.props({
      threadId: thread.threadId,
      cwd: thread.cwd,
      provider: "antigravity",
      status: "idle",
      model: "gemini-4-neon",
      effort: "high",
      connected: true,
      sendKey: "enter",
    });
    expect(childProps(composerScene, PromptInput)).toMatchObject({
      sendKey: "enter",
      placeholder: "Antigravity に調査・編集・コマンド実行を依頼… (Enter で送信、Shift+Enter で改行)",
    });

    const panelScene = yield* HtmlScene.make(ThreadPanelNoDeps, {
      thread,
      connected: true,
      agentSettings: defaultSettings.agents.antigravity,
      providerCatalog: antigravityCatalog,
    });
    panelScene.expect(Locator.text(thread.cwd)).toExist();

    const itemScene = yield* HtmlScene.make(TimelineItemView, {
      item: reply,
      provider: "antigravity",
      cwd: thread.cwd,
    });
    itemScene.expect(Locator.testId("msg-role")).toHaveText("Antigravity");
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
