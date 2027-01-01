import { expect, test } from "bun:test";
import {
  type AppEvent,
  applyStoredEvent,
  defaultSettings,
  emptyWorkspace,
  formatForwardedReply,
  formatQuote,
  formatTerminalPassage,
  type GitAction,
  isAtWork,
  orderedRepositories,
  parseFileMentions,
  parseForwardedReply,
  parseModelMentions,
  parseQuotes,
  parseTerminalMentions,
  parseTerminalPassage,
  parseThreadMentions,
  shortenMentions,
  splitThreadMentions,
  type StoredEvent,
  terminalNameOf,
  unquotedText,
  type WorkspaceState,
} from "@hiramake/protocol";
import { at, makeRepository, makeThread, sampleProviderCatalog } from "../src/fixtures/workspace";
import { applyToTimeline } from "../src/state/Timeline";
import {
  basenameOf,
  delegatesOf,
  failedThreadCount,
  findWorktree,
  historyForWorktree,
  isThreadArchived,
  isThreadVisible,
  isUnnamedWorktree,
  isWorktreeBeingNamed,
  modelDisplayName,
  orderedThreads,
  orderedVisibleThreads,
  pendingApprovalCount,
  repositoryCwdOf,
  repositoryDisambiguator,
  repositoryPendingApprovalCount,
  resolveEffortSelect,
  resolveNewThreadEffort,
  resolveNewThreadModel,
  resolveThreadModelSelect,
  runningGitAction,
  runningThreadCount,
  threadsForRepository,
  threadsForWorktree,
  threadTitle,
  tildePath,
  usageStopIn,
  visibleModelsForProvider,
  worktreeLabel,
  worktreesForRepository,
} from "../src/state/WorkspaceState";

const ev = (seq: number, event: AppEvent): StoredEvent => ({ seq, at: at(seq), event });

const reduceAll = (events: ReadonlyArray<StoredEvent>, initial: WorkspaceState = emptyWorkspace): WorkspaceState =>
  events.reduce(applyStoredEvent, initial);

test("repositories a full thread round trip including deltas, tool call, approval, and stop", () => {
  const events = [
    ev(1, { _tag: "ThreadStarted", threadId: "t1", repositoryId: "p1", provider: "claude", cwd: "/Users/me/repo" }),
    ev(2, { _tag: "TurnStarted", threadId: "t1", turnId: "turn-1", text: "list files" }),
    ev(3, { _tag: "SessionReady", threadId: "t1", model: "claude-sonnet-4-5", providerSessionId: "ps-1" }),
    ev(4, { _tag: "MessageDelta", threadId: "t1", turnId: "turn-1", text: "Let me " }),
    ev(5, { _tag: "MessageDelta", threadId: "t1", turnId: "turn-1", text: "check." }),
    ev(6, { _tag: "MessageCompleted", threadId: "t1", turnId: "turn-1", text: "Let me check." }),
    ev(7, {
      _tag: "ToolStarted",
      threadId: "t1",
      turnId: "turn-1",
      toolUseId: "tu-1",
      name: "Bash",
      input: { command: "ls" },
    }),
    ev(8, {
      _tag: "ApprovalRequested",
      threadId: "t1",
      requestId: "req-1",
      toolName: "Bash",
      input: { command: "ls" },
      reason: "Needs shell access",
    }),
    ev(9, { _tag: "ApprovalResolved", threadId: "t1", requestId: "req-1", decision: "allow" }),
    ev(10, {
      _tag: "ToolCompleted",
      threadId: "t1",
      turnId: "turn-1",
      toolUseId: "tu-1",
      isError: false,
      output: "a.txt\nb.txt",
    }),
    ev(11, {
      _tag: "TurnCompleted",
      threadId: "t1",
      turnId: "turn-1",
      status: "completed",
      costUsd: 0.01,
      durationMs: 1200,
    }),
    ev(12, { _tag: "ThreadStopped", threadId: "t1" }),
  ];
  const state = reduceAll(events);
  const items = applyToTimeline([], events);

  expect(state.lastSeq).toBe(12);
  const thread = state.threads.get("t1")!;

  expect(thread.status).toBe("idle");
  expect(thread.model).toBe("claude-sonnet-4-5");
  expect(thread.providerSessionId).toBe("ps-1");
  expect(thread.activeTurnId).toBeNull();
  expect(thread.pendingApprovals).toEqual([]);
  expect(items).toEqual([
    {
      _tag: "UserMessage",
      id: "seq-2",
      turnId: "turn-1",
      text: "list files",
      attachments: [],
      at: "2026-12-13T10:00:02.000Z",
    },
    {
      _tag: "AssistantMessage",
      id: "seq-4",
      turnId: "turn-1",
      text: "Let me check.",
      streaming: false,
      parentToolUseId: null,
      at: "2026-12-13T10:00:06.000Z",
    },
    {
      _tag: "ToolCall",
      id: "seq-7",
      turnId: "turn-1",
      toolUseId: "tu-1",
      name: "Bash",
      inputJson: '{\n  "command": "ls"\n}',
      status: "completed",
      output: "a.txt\nb.txt",
      parentToolUseId: null,
      startedAt: "2026-12-13T10:00:07.000Z",
      at: "2026-12-13T10:00:10.000Z",
    },
    {
      _tag: "TurnSummary",
      id: "seq-11",
      turnId: "turn-1",
      status: "completed",
      error: null,
      costUsd: 0.01,
      durationMs: 1200,
      changes: null,
      at: "2026-12-13T10:00:11.000Z",
    },
  ]);
});

test("splits assistant text blocks separated by a tool call within the same turn", () => {
  const events = [
    ev(1, { _tag: "ThreadStarted", threadId: "t1", repositoryId: "p1", provider: "claude", cwd: "/tmp" }),
    ev(2, { _tag: "TurnStarted", threadId: "t1", turnId: "turn-1", text: "go" }),
    ev(3, { _tag: "MessageDelta", threadId: "t1", turnId: "turn-1", text: "Running tool…" }),
    ev(4, { _tag: "ToolStarted", threadId: "t1", turnId: "turn-1", toolUseId: "tu-1", name: "Read", input: {} }),
    ev(5, {
      _tag: "ToolCompleted",
      threadId: "t1",
      turnId: "turn-1",
      toolUseId: "tu-1",
      isError: true,
      output: "ENOENT",
    }),
    ev(6, { _tag: "MessageDelta", threadId: "t1", turnId: "turn-1", text: "File was missing." }),
    ev(7, { _tag: "MessageCompleted", threadId: "t1", turnId: "turn-1", text: "File was missing." }),
  ];
  const items = applyToTimeline([], events);

  expect(items.map((item) => item._tag)).toEqual(["UserMessage", "AssistantMessage", "ToolCall", "AssistantMessage"]);
  const firstAssistant = items[1];
  const toolCall = items[2];
  const secondAssistant = items[3];
  expect(firstAssistant?._tag === "AssistantMessage" && firstAssistant.streaming).toBe(false);
  expect(toolCall?._tag === "ToolCall" && toolCall.status).toBe("error");
  expect(secondAssistant?._tag === "AssistantMessage" && secondAssistant.text).toBe("File was missing.");
});

test("closes streaming text and clears pending approvals on interrupted turn and provider error", () => {
  const events = [
    ev(1, { _tag: "ThreadStarted", threadId: "t1", repositoryId: "p1", provider: "claude", cwd: "/tmp" }),
    ev(2, { _tag: "TurnStarted", threadId: "t1", turnId: "turn-1", text: "run" }),
    ev(3, { _tag: "MessageDelta", threadId: "t1", turnId: "turn-1", text: "Partial" }),
    ev(4, {
      _tag: "ApprovalRequested",
      threadId: "t1",
      requestId: "req-1",
      toolName: "Bash",
      input: { command: "rm" },
    }),
    ev(5, { _tag: "ProviderError", threadId: "t1", message: "Stream crashed" }),
    ev(6, { _tag: "TurnCompleted", threadId: "t1", turnId: "turn-1", status: "interrupted", error: "Aborted" }),
  ];
  const state = reduceAll(events);
  const items = applyToTimeline([], events);

  const thread = state.threads.get("t1")!;
  expect(thread.status).toBe("idle");
  expect(thread.pendingApprovals).toEqual([]);
  expect(items[1]).toMatchObject({ _tag: "AssistantMessage", streaming: false, text: "Partial" });
  expect(items[2]).toMatchObject({ _tag: "ErrorNotice", message: "Stream crashed" });
  expect(items[3]).toMatchObject({ _tag: "TurnSummary", status: "interrupted", error: "Aborted" });
});

test("a turn's summary gets what changed in the folder meanwhile, once the server has told", () => {
  const completed = ev(1, { _tag: "TurnCompleted", threadId: "t1", turnId: "turn-1", status: "completed" });
  const changed = (seq: number, turnId: string) =>
    ev(seq, { _tag: "TurnFilesChanged", threadId: "t1", turnId, files: 2, additions: 7, deletions: 1 });

  const before = applyToTimeline([], [completed]);
  expect(before[0]).toMatchObject({ _tag: "TurnSummary", changes: null });
  const after = applyToTimeline(before, [changed(2, "turn-1")]);
  const counted = { files: 2, additions: 7, deletions: 1 };
  expect(after[0]).toMatchObject({ _tag: "TurnSummary", changes: { ...counted, list: null } });
  const list = [{ path: "a.ts", origPath: null, kind: "modified" as const, additions: 7, deletions: 1, binary: false }];
  const named = ev(2, { _tag: "TurnFilesChanged", threadId: "t1", turnId: "turn-1", ...counted, list });
  expect(applyToTimeline(before, [named])[0]).toMatchObject({ changes: { ...counted, list } });
  // Of a turn that is not there, as with events that are only partly loaded, nothing is made.
  expect(applyToTimeline(before, [changed(2, "turn-0")])).toEqual(before);
});

test("ignores duplicate or older seq numbers and preserves untouched thread references", () => {
  const s1 = reduceAll([
    ev(1, { _tag: "ThreadStarted", threadId: "t1", repositoryId: "p1", provider: "claude", cwd: "/repo-one" }),
    ev(2, { _tag: "ThreadStarted", threadId: "t2", repositoryId: "p1", provider: "claude", cwd: "/repo-two/" }),
  ]);

  const dup = applyStoredEvent(s1, ev(2, { _tag: "ProviderError", threadId: "t1", message: "ignored" }));
  expect(dup).toBe(s1);

  const s2 = applyStoredEvent(s1, ev(3, { _tag: "TurnStarted", threadId: "t2", turnId: "turn-1", text: "hi" }));
  expect(s2.threads.get("t1")).toBe(s1.threads.get("t1"));
  expect(s2.threads.get("t2")?.status).toBe("running");

  expect(orderedThreads(s2).map((t) => t.threadId)).toEqual(["t2", "t1"]);
  expect(basenameOf("/repo-two/")).toBe("repo-two");
  expect(basenameOf("/")).toBe("/");
});

test("what an agent says and does in a thread leaves the workspace as it was", () => {
  const before = reduceAll([
    ev(1, { _tag: "ThreadStarted", threadId: "t1", repositoryId: "p1", provider: "claude", cwd: "/repo" }),
    ev(2, { _tag: "TurnStarted", threadId: "t1", turnId: "turn-1", text: "go" }),
  ]);
  const turn = { threadId: "t1", turnId: "turn-1" };
  const after = reduceAll(
    [
      ev(3, { _tag: "ThinkingDelta", ...turn, text: "Hm" }),
      ev(4, { _tag: "MessageDelta", ...turn, text: "Hi" }),
      ev(5, { _tag: "ToolStarted", ...turn, toolUseId: "tu-1", name: "Read", input: {} }),
      ev(6, { _tag: "ToolCompleted", ...turn, toolUseId: "tu-1", isError: false, output: "" }),
      ev(7, { _tag: "ProviderError", threadId: "t1", message: "oops" }),
      ev(8, { _tag: "SessionRebuilt", threadId: "t1" }),
      ev(9, {
        _tag: "McpServersUnavailable",
        threadId: "t1",
        servers: [{ name: "db", needsSignIn: false, error: null }],
      }),
    ],
    before,
  );
  expect(after).toBe(before);
});

test("a thread was last active when it was started, written to, or ended a turn", () => {
  const turn = { threadId: "t1", turnId: "turn-1" };
  const started = reduceAll([
    ev(1, { _tag: "RepositoryAdded", repositoryId: "p1", cwd: "/repo" }),
    ev(2, { _tag: "ThreadStarted", threadId: "t1", repositoryId: "p1", provider: "claude", cwd: "/repo" }),
  ]);
  const last = (...events: Parameters<typeof reduceAll>[0]) =>
    reduceAll(events, started).threads.get("t1")!.lastActiveAt;
  const begun = ev(3, { _tag: "TurnStarted", ...turn, text: "go" });
  const steered = ev(4, { _tag: "TurnSteered", ...turn, text: "and" });
  const completed = ev(5, { _tag: "TurnCompleted", ...turn, status: "completed" });
  expect([last(), last(begun), last(begun, steered), last(begun, steered, completed)]).toEqual([2, 3, 4, 5].map(at));
  // The user only looked at it, and the server closed its session.
  expect(
    last(
      begun,
      completed,
      ev(6, { _tag: "ThreadRead", threadId: "t1" }),
      ev(7, { _tag: "ThreadRenamed", threadId: "t1", title: "New" }),
      ev(8, { _tag: "ThreadStopped", threadId: "t1" }),
    ),
  ).toBe(at(5));
});

test("a thread is unread from when a turn completes or fails until the user sees it or sends another", () => {
  const turn = { threadId: "t1", turnId: "turn-1" };
  const running = reduceAll([
    ev(1, { _tag: "ThreadStarted", threadId: "t1", repositoryId: "p1", provider: "claude", cwd: "/repo" }),
    ev(2, { _tag: "TurnStarted", ...turn, text: "go" }),
  ]);
  const unread = (...events: Parameters<typeof reduceAll>[0]) => reduceAll(events, running).threads.get("t1")!.unread;
  expect(unread()).toBe(false);
  expect(unread(ev(3, { _tag: "TurnCompleted", ...turn, status: "interrupted" }))).toBe(false);
  const failed = ev(3, { _tag: "TurnCompleted", ...turn, status: "error" });
  const completed = ev(3, { _tag: "TurnCompleted", ...turn, status: "completed" });
  expect(unread(failed)).toBe(true);
  expect(unread(completed)).toBe(true);
  // The server stops the session of an idle thread on its own.
  expect(unread(completed, ev(4, { _tag: "ThreadStopped", threadId: "t1" }))).toBe(true);
  expect(unread(completed, ev(4, { _tag: "ThreadRead", threadId: "t1" }))).toBe(false);
  expect(unread(completed, ev(4, { _tag: "TurnStarted", ...turn, text: "more" }))).toBe(false);
});

test("a thread has failed from when a turn does until the next one starts", () => {
  const turn = { threadId: "t1", turnId: "turn-1" };
  const state = reduceAll([
    ev(1, { _tag: "ThreadStarted", threadId: "t1", repositoryId: "p1", provider: "claude", cwd: "/repo" }),
    ev(2, { _tag: "TurnStarted", ...turn, text: "go" }),
  ]);
  const failed = ev(3, { _tag: "TurnCompleted", ...turn, status: "error" });
  const after = (...events: Parameters<typeof reduceAll>[0]) => {
    const thread = reduceAll(events, state).threads.get("t1")!;
    return [thread.failed, failedThreadCount([thread], []), failedThreadCount([thread], ["t1"])];
  };
  expect(after()).toEqual([false, 0, 0]);
  expect(after(ev(3, { _tag: "TurnCompleted", ...turn, status: "completed" }))).toEqual([false, 0, 0]);
  expect(after(failed)).toEqual([true, 1, 0]);
  // Only what the user has not seen is marked.
  expect(after(failed, ev(4, { _tag: "ThreadRead", threadId: "t1" }))).toEqual([true, 0, 0]);
  expect(after(failed, ev(4, { _tag: "TurnStarted", ...turn, text: "more" }))).toEqual([false, 0, 0]);
  expect(after(failed, ev(4, { _tag: "ThreadRewound", ...turn }))).toEqual([false, 0, 0]);
});

test("threads that were stopped before the plan is used up go on with the first of them", () => {
  const stopped = (resume: boolean, resetsAt: string | null, thread: Parameters<typeof makeThread>[0] = {}) =>
    makeThread({
      usageStop: {
        lines: [{ window: "fiveHour", remaining: 10 }],
        resume,
        reached: { window: "fiveHour", remaining: 10, resetsAt, at: "2026-12-24T09:00:00.000Z" },
      },
      ...thread,
    });
  const [early, late] = ["2026-12-24T12:00:00.000Z", "2026-12-24T15:00:00.000Z"];
  const watched = makeThread({
    usageStop: { lines: [{ window: "fiveHour", remaining: 10 }], resume: true, reached: null },
  });
  expect(usageStopIn([makeThread(), watched])).toBeNull();
  // It still leaves its work in order.
  expect(usageStopIn([stopped(true, early, { status: "running" })])).toBeNull();
  expect(usageStopIn([stopped(false, early)])).toEqual({ resumesAt: null });
  expect(usageStopIn([stopped(true, null)])).toEqual({ resumesAt: null });
  expect(usageStopIn([stopped(true, late), stopped(false, null), stopped(true, early)])).toEqual({ resumesAt: early });
});

test("a rewound thread has no session to go on with, and nothing unread", () => {
  const turn = { threadId: "t1", turnId: "turn-1" };
  const done = reduceAll([
    ev(1, { _tag: "ThreadStarted", threadId: "t1", repositoryId: "p1", provider: "claude", cwd: "/repo" }),
    ev(2, { _tag: "SessionReady", threadId: "t1", model: "opus", providerSessionId: "s1" }),
    ev(3, { _tag: "TurnStarted", ...turn, text: "go" }),
    ev(4, { _tag: "TurnCompleted", ...turn, status: "completed" }),
  ]);
  expect(done.threads.get("t1")).toMatchObject({ providerSessionId: "s1", unread: true });
  const rewound = reduceAll([ev(5, { _tag: "ThreadRewound", ...turn })], done);
  expect(rewound.threads.get("t1")).toMatchObject({ providerSessionId: null, context: null, unread: false });
});

test("a thread is titled by its first message that says something", () => {
  const started = reduceAll([
    ev(1, { _tag: "ThreadStarted", threadId: "t1", repositoryId: "p1", provider: "claude", cwd: "/repo" }),
    ev(2, { _tag: "TurnStarted", threadId: "t1", turnId: "turn-1", text: " \n" }),
    ev(3, { _tag: "TurnStarted", threadId: "t1", turnId: "turn-2", text: "First" }),
    ev(4, { _tag: "TurnStarted", threadId: "t1", turnId: "turn-3", text: "Second" }),
  ]);
  expect(threadTitle(started.threads.get("t1")!)).toBe("First");
  const renamed = reduceAll(
    [
      ev(5, { _tag: "ThreadRenamed", threadId: "t1", title: "Short" }),
      ev(6, { _tag: "TurnStarted", threadId: "t1", turnId: "turn-4", text: "Third" }),
    ],
    started,
  );
  expect(threadTitle(renamed.threads.get("t1")!)).toBe("Short");
});

test("repositories ThreadStarted.model and ThreadStopped -> ThreadResumed -> TurnStarted", () => {
  const events = [
    ev(1, {
      _tag: "ThreadStarted",
      threadId: "t1",
      repositoryId: "p1",
      provider: "claude",
      cwd: "/tmp/repo",
      model: "claude-opus-4-5",
    }),
    ev(2, { _tag: "ThreadStopped", threadId: "t1" }),
    ev(3, { _tag: "ThreadResumed", threadId: "t1" }),
    ev(4, { _tag: "TurnStarted", threadId: "t1", turnId: "turn-2", text: "continue" }),
  ];
  const state = reduceAll(events);
  const items = applyToTimeline([], events);

  const thread = state.threads.get("t1")!;
  expect(thread.model).toBe("claude-opus-4-5");
  expect(thread.status).toBe("running");
  expect(thread.activeTurnId).toBe("turn-2");
  expect(items).toHaveLength(1);
  expect(items[0]).toMatchObject({ _tag: "UserMessage", text: "continue" });
});

test("ThreadStopped mid-turn leaves the thread idle and usable", () => {
  const state = reduceAll([
    ev(1, { _tag: "ThreadStarted", threadId: "t1", repositoryId: "p1", provider: "claude", cwd: "/tmp/repo" }),
    ev(2, { _tag: "TurnStarted", threadId: "t1", turnId: "turn-1", text: "go" }),
    ev(3, {
      _tag: "ApprovalRequested",
      threadId: "t1",
      requestId: "req-1",
      toolName: "Bash",
      input: { command: "ls" },
    }),
    ev(4, { _tag: "ThreadStopped", threadId: "t1" }),
  ]);

  const thread = state.threads.get("t1")!;
  expect(thread.status).toBe("idle");
  expect(thread.activeTurnId).toBeNull();
  expect(thread.pendingApprovals).toEqual([]);
});

test("repositories thinking, subagent streams, and permissionMode transitions independently", () => {
  const events = [
    ev(1, {
      _tag: "ThreadStarted",
      threadId: "t1",
      repositoryId: "p1",
      provider: "claude",
      cwd: "/tmp/repo",
      permissionMode: "plan",
    }),
    ev(2, {
      _tag: "SessionReady",
      threadId: "t1",
      model: "claude-sonnet-4-5",
      providerSessionId: "ps-1",
      permissionMode: "plan",
    }),
    ev(3, { _tag: "TurnStarted", threadId: "t1", turnId: "turn-1", text: "go" }),
    ev(4, { _tag: "ThinkingDelta", threadId: "t1", turnId: "turn-1", text: "Hmm " }),
    ev(5, { _tag: "ThinkingDelta", threadId: "t1", turnId: "turn-1", text: "ok" }),
    ev(6, { _tag: "ThinkingCompleted", threadId: "t1", turnId: "turn-1", text: "Hmm ok" }),
    ev(7, { _tag: "MessageDelta", threadId: "t1", turnId: "turn-1", text: "Main " }),
    ev(8, {
      _tag: "MessageDelta",
      threadId: "t1",
      turnId: "turn-1",
      text: "Sub ",
      parentToolUseId: "tu-agent",
    }),
    ev(9, {
      _tag: "ThinkingDelta",
      threadId: "t1",
      turnId: "turn-1",
      text: "Sub thinking",
      parentToolUseId: "tu-agent",
    }),
    ev(10, { _tag: "PermissionModeChanged", threadId: "t1", permissionMode: "acceptEdits" }),
    ev(11, { _tag: "TurnCompleted", threadId: "t1", turnId: "turn-1", status: "interrupted" }),
  ];
  const state = reduceAll(events);
  const items = applyToTimeline([], events);

  const thread = state.threads.get("t1")!;
  expect(thread.permissionMode).toBe("acceptEdits");
  expect(items.map((i) => i._tag)).toEqual([
    "UserMessage",
    "Thinking",
    "AssistantMessage",
    "AssistantMessage",
    "Thinking",
    "TurnSummary",
  ]);
  expect(items[1]).toMatchObject({
    _tag: "Thinking",
    text: "Hmm ok",
    streaming: false,
    parentToolUseId: null,
  });
  expect(items[2]).toMatchObject({
    _tag: "AssistantMessage",
    text: "Main ",
    streaming: false,
    parentToolUseId: null,
  });
  expect(items[3]).toMatchObject({
    _tag: "AssistantMessage",
    text: "Sub ",
    streaming: false,
    parentToolUseId: "tu-agent",
  });
  expect(items[4]).toMatchObject({
    _tag: "Thinking",
    text: "Sub thinking",
    streaming: false,
    parentToolUseId: "tu-agent",
  });
});

test("repositories antigravity thread and closes streaming assistant message on ThinkingDelta", () => {
  const events = [
    ev(1, {
      _tag: "ThreadStarted",
      threadId: "t-agy",
      repositoryId: "p1",
      provider: "antigravity",
      cwd: "/tmp/agy",
      permissionMode: "acceptEdits",
    }),
    ev(2, {
      _tag: "SessionReady",
      threadId: "t-agy",
      model: "gemini-4-neon-high",
      providerSessionId: "acp-1",
      permissionMode: "acceptEdits",
    }),
    ev(3, { _tag: "TurnStarted", threadId: "t-agy", turnId: "turn-1", text: "hello" }),
    ev(4, { _tag: "MessageDelta", threadId: "t-agy", turnId: "turn-1", text: "Part 1" }),
    ev(5, { _tag: "ThinkingDelta", threadId: "t-agy", turnId: "turn-1", text: "Re-evaluating" }),
  ];
  const state = reduceAll(events);
  const items = applyToTimeline([], events);

  const thread = state.threads.get("t-agy")!;
  expect(thread.provider).toBe("antigravity");
  expect(thread.model).toBe("gemini-4-neon-high");
  expect(thread.permissionMode).toBe("acceptEdits");
  expect(items.map((i) => i._tag)).toEqual(["UserMessage", "AssistantMessage", "Thinking"]);
  expect(items[1]).toMatchObject({
    _tag: "AssistantMessage",
    text: "Part 1",
    streaming: false,
  });
  expect(items[2]).toMatchObject({
    _tag: "Thinking",
    text: "Re-evaluating",
    streaming: true,
  });
});

test("a removed repository takes its threads out of sight, and brings them back when it is added again", () => {
  const s1 = reduceAll([
    ev(1, { _tag: "RepositoryAdded", repositoryId: "p1", cwd: "/Users/me/alpha" }),
    ev(2, { _tag: "RepositoryAdded", repositoryId: "p1", cwd: "/Users/me/alpha" }),
    ev(3, { _tag: "RepositoryAdded", repositoryId: "p2", cwd: "/Users/me/beta" }),
    ev(4, { _tag: "ThreadStarted", threadId: "t1", repositoryId: "p1", provider: "claude", cwd: "/Users/me/alpha" }),
    ev(5, { _tag: "TurnStarted", threadId: "t1", turnId: "turn-1", text: "Fix   build\n\nerror" }),
    ev(6, { _tag: "ThreadStarted", threadId: "t2", repositoryId: "p2", provider: "claude", cwd: "/Users/me/beta" }),
    ev(7, {
      _tag: "ApprovalRequested",
      threadId: "t1",
      requestId: "req-1",
      toolName: "Bash",
      input: { command: "bun test" },
    }),
  ]);

  expect(orderedRepositories(s1).map((p) => [p.cwd, p.addedSeq])).toEqual([
    ["/Users/me/alpha", 1],
    ["/Users/me/beta", 3],
  ]);
  const alpha = s1.repositories.get("p1")!;
  expect(threadsForRepository(s1, alpha).map((t) => t.threadId)).toEqual(["t1"]);
  expect(orderedVisibleThreads(s1).map((t) => t.threadId)).toEqual(["t2", "t1"]);
  expect(threadTitle(s1.threads.get("t1")!)).toBe("Fix build error");
  expect(threadTitle(s1.threads.get("t2")!)).toBe("New Thread");
  expect(repositoryPendingApprovalCount(threadsForRepository(s1, alpha))).toBe(1);

  const s2 = applyStoredEvent(s1, ev(8, { _tag: "RepositoryRemoved", repositoryId: "p1" }));
  expect(orderedRepositories(s2).map((p) => p.cwd)).toEqual(["/Users/me/beta"]);
  expect(findWorktree(s2, "/Users/me/alpha")).toBeUndefined();
  expect(s2.threads.has("t1")).toBe(true);
  expect(orderedVisibleThreads(s2).map((t) => t.threadId)).toEqual(["t2"]);

  const s3 = applyStoredEvent(s2, ev(9, { _tag: "RepositoryAdded", repositoryId: "p1", cwd: "/Users/me/alpha" }));
  expect(orderedRepositories(s3).map((p) => [p.cwd, p.addedSeq])).toEqual([
    ["/Users/me/beta", 3],
    ["/Users/me/alpha", 9],
  ]);
  expect(orderedVisibleThreads(s3).map((t) => t.threadId)).toEqual(["t2", "t1"]);
});

test("a message keeps its attachments, whose names title a thread that starts without text", () => {
  const image = { id: "a1", name: "shot.png", mimeType: "image/png", size: 3 };
  const log = { id: "a2", name: "server.log", mimeType: "text/plain", size: 5 };
  const events = [
    ev(1, { _tag: "ThreadStarted", threadId: "t1", repositoryId: "p1", provider: "claude", cwd: "/repo" }),
    ev(2, { _tag: "TurnStarted", threadId: "t1", turnId: "turn-1", text: "", attachments: [image, log] }),
  ];
  const thread = reduceAll(events).threads.get("t1")!;
  expect(applyToTimeline([], events)).toMatchObject([{ _tag: "UserMessage", text: "", attachments: [image, log] }]);
  expect(threadTitle(thread)).toBe("shot.png, server.log");
});

test("a message says which git action it is, whether it starts a turn or steers one", () => {
  const sent = { threadId: "t1", turnId: "turn-1", text: "# コミット", gitAction: "commit" } as const;
  const items = applyToTimeline([], [ev(1, { _tag: "TurnStarted", ...sent }), ev(2, { _tag: "TurnSteered", ...sent })]);
  expect(items).toMatchObject([
    { _tag: "UserMessage", gitAction: "commit" },
    { _tag: "UserMessage", gitAction: "commit" },
  ]);
});

test("a message that another agent sent keeps the thread it came from", () => {
  const sent = { threadId: "t1", turnId: "turn-1", text: "Review it" };
  const events = [
    ev(1, { _tag: "TurnStarted", ...sent, fromThread: "t0" }),
    ev(2, { _tag: "TurnSteered", ...sent, fromThread: "t0" }),
    ev(3, { _tag: "TurnSteered", ...sent }),
  ];
  const senders = applyToTimeline([], events).map((item) => (item._tag === "UserMessage" ? item.fromThread : null));
  expect(senders).toEqual(["t0", "t0", undefined]);
});

test("repositoryDisambiguator returns full cwd only when multiple repositories share basename", () => {
  const state = reduceAll([
    ev(1, { _tag: "RepositoryAdded", repositoryId: "p1", cwd: "/Users/me/work/api" }),
    ev(2, { _tag: "RepositoryAdded", repositoryId: "p2", cwd: "/Users/me/personal/api" }),
    ev(3, { _tag: "RepositoryAdded", repositoryId: "p3", cwd: "/Users/me/work/web" }),
  ]);
  const all = orderedRepositories(state);
  expect(repositoryDisambiguator(all[0]!, all)).toBe("/Users/me/work/api");
  expect(repositoryDisambiguator(all[1]!, all)).toBe("/Users/me/personal/api");
  expect(repositoryDisambiguator(all[2]!, all)).toBeNull();
});

test("the repository folder is named after the branch that is checked out in it, or itself without one", () => {
  const added = ev(1, { _tag: "RepositoryAdded", repositoryId: "p1", cwd: "/Users/me/hiramake", branch: "main" });
  const labelAfter = (branch: string | null) => {
    const workspace = reduceAll([added, ev(2, { _tag: "RepositoryBranchChanged", repositoryId: "p1", branch })]);
    return worktreeLabel(findWorktree(workspace, "/Users/me/hiramake")!);
  };
  expect(labelAfter("develop")).toBe("develop");
  expect(labelAfter(null)).toBe("hiramake");
});

test("repositories worktrees under their repository, assigns threads to them, and tracks settings", () => {
  const path = "/Users/me/hiramake/hiramake/k3j9x2";
  const s1 = reduceAll([
    ev(1, { _tag: "RepositoryAdded", repositoryId: "p1", cwd: "/Users/me/hiramake", branch: "main" }),
    ev(2, { _tag: "WorktreeCreated", worktreeId: "w1", repositoryId: "p1", path, branch: "k3j9x2" }),
    ev(3, {
      _tag: "WorktreeCreated",
      worktreeId: "w2",
      repositoryId: "p1",
      path: "/Users/me/hiramake/hiramake/p0q1r2",
      branch: "p0q1r2",
    }),
    ev(4, {
      _tag: "ThreadStarted",
      threadId: "t-root",
      repositoryId: "p1",
      provider: "claude",
      cwd: "/Users/me/hiramake",
    }),
    ev(5, {
      _tag: "ThreadStarted",
      threadId: "t-wt",
      repositoryId: "p1",
      worktreeId: "w1",
      provider: "claude",
      cwd: path,
    }),
    ev(6, { _tag: "SettingsUpdated", worktreeRoot: "/Volumes/dev/worktrees" }),
  ]);

  expect(orderedRepositories(s1).map((p) => [p.cwd, p.branch])).toEqual([["/Users/me/hiramake", "main"]]);
  expect(s1.settings).toEqual({
    ...defaultSettings,
    worktreeRoot: "/Volumes/dev/worktrees",
  });

  const repository = s1.repositories.get("p1")!;
  const entries = worktreesForRepository(s1, repository);
  expect(entries.map((e) => [worktreeLabel(e), e.worktreeId])).toEqual([
    ["main", null],
    ["New Worktree", "w2"],
    ["New Worktree", "w1"],
  ]);
  expect(threadsForWorktree(s1, entries[0]!).map((t) => t.threadId)).toEqual(["t-root"]);
  expect(threadsForWorktree(s1, entries[2]!).map((t) => t.threadId)).toEqual(["t-wt"]);
  expect(threadsForRepository(s1, repository).map((t) => t.threadId)).toEqual(["t-wt", "t-root"]);
  expect(findWorktree(s1, `${path}/`)).toEqual({
    repositoryId: "p1",
    worktreeId: "w1",
    path,
    repositoryCwd: "/Users/me/hiramake",
    branch: "k3j9x2",
    title: null,
    setup: null,
  });
  expect([path, "/Users/me/hiramake", "/elsewhere"].map((folder) => repositoryCwdOf(s1, folder))).toEqual([
    "/Users/me/hiramake",
    "/Users/me/hiramake",
    null,
  ]);

  // Removing the repository hides its worktrees and their threads; re-adding brings them back
  const s2 = applyStoredEvent(s1, ev(7, { _tag: "RepositoryRemoved", repositoryId: "p1" }));
  expect(findWorktree(s2, path)).toBeUndefined();
  expect(isThreadVisible(s2, s2.threads.get("t-wt")!)).toBe(false);
  expect(orderedVisibleThreads(s2)).toEqual([]);
  const s3 = applyStoredEvent(s2, ev(8, { _tag: "RepositoryAdded", repositoryId: "p1", cwd: "/Users/me/hiramake" }));
  expect(orderedVisibleThreads(s3).map((t) => t.threadId)).toEqual(["t-wt", "t-root"]);
  // Added by a thread, so without a branch: it falls back to the folder name
  expect(worktreeLabel(findWorktree(s3, "/Users/me/hiramake")!)).toBe("hiramake");

  const s4 = applyStoredEvent(s3, ev(9, { _tag: "SettingsUpdated", worktreeRoot: null }));
  expect(s4.settings.worktreeRoot).toBeNull();
});

test("a worktree has no name until its branch is renamed", () => {
  const path = "/wt/hiramake/brave-otter-x3k9q2";
  const s1 = reduceAll([
    ev(1, { _tag: "RepositoryAdded", repositoryId: "p1", cwd: "/Users/me/hiramake", branch: "main" }),
    ev(2, { _tag: "WorktreeCreated", worktreeId: "w1", repositoryId: "p1", path, branch: "brave-otter-x3k9q2" }),
  ]);
  const created = findWorktree(s1, path)!;
  expect([worktreeLabel(created), isUnnamedWorktree(created)]).toEqual(["New Worktree", true]);

  const s2 = applyStoredEvent(
    s1,
    ev(3, { _tag: "WorktreeBranchRenamed", worktreeId: "w1", branch: "feat/export-csv" }),
  );
  const renamed = findWorktree(s2, path)!;
  expect(renamed.path).toBe(path);
  expect([worktreeLabel(renamed), isUnnamedWorktree(renamed)]).toEqual(["feat/export-csv", false]);

  // A repository folder named like its branch is not a new worktree
  const s3 = applyStoredEvent(
    s2,
    ev(4, { _tag: "RepositoryAdded", repositoryId: "p2", cwd: "/Users/me/main", branch: "main" }),
  );
  expect(worktreeLabel(findWorktree(s3, "/Users/me/main")!)).toBe("main");
});

test("a worktree goes by the first title of a thread in it, which outlives the thread", () => {
  const path = "/wt/hiramake/brave-otter-x3k9q2";
  const branch = "brave-otter-x3k9q2";
  const start = (threadId: string, delegatedBy?: string) =>
    ({
      _tag: "ThreadStarted",
      threadId,
      repositoryId: "p1",
      worktreeId: "w1",
      provider: "claude",
      cwd: path,
      ...(delegatedBy === undefined ? {} : { delegatedBy }),
    }) as const;
  const s1 = reduceAll([
    ev(1, { _tag: "RepositoryAdded", repositoryId: "p1", cwd: "/Users/me/hiramake", branch: "main" }),
    ev(2, { _tag: "WorktreeCreated", worktreeId: "w1", repositoryId: "p1", path, branch }),
    ev(3, start("t1")),
    ev(4, { _tag: "TurnStarted", threadId: "t1", turnId: "r1", text: "一覧を CSV で書き出せるようにして" }),
    ev(5, start("t2", "t1")),
    // It has only a part of the first thread's work.
    ev(6, { _tag: "ThreadRenamed", threadId: "t2", title: "テストの追加" }),
  ]);
  const named = (workspace: typeof s1) => {
    const entry = findWorktree(workspace, path)!;
    return [worktreeLabel(entry), isUnnamedWorktree(entry)];
  };
  expect(named(s1)).toEqual(["New Worktree", true]);

  const s2 = applyStoredEvent(s1, ev(7, { _tag: "ThreadRenamed", threadId: "t1", title: "CSV 書き出し" }));
  expect(named(s2)).toEqual(["CSV 書き出し", false]);

  const s3 = [
    ev(8, { _tag: "WorktreeBranchRenamed", worktreeId: "w1", branch: "feat/export-csv" }),
    ev(9, start("t3")),
    ev(10, { _tag: "ThreadRenamed", threadId: "t3", title: "README の更新" }),
    ev(11, { _tag: "ThreadDeleted", threadId: "t1" }),
  ].reduce(applyStoredEvent, s2);
  expect(named(s3)).toEqual(["CSV 書き出し", false]);
  expect(findWorktree(s3, path)?.branch).toBe("feat/export-csv");

  // A delegate with a worktree of its own names that one.
  const s4 = [
    ev(12, { _tag: "WorktreeCreated", worktreeId: "w2", repositoryId: "p1", path: "/wt/hiramake/b", branch: "b" }),
    ev(13, { ...start("t4", "t3"), worktreeId: "w2", cwd: "/wt/hiramake/b" }),
    ev(14, { _tag: "ThreadRenamed", threadId: "t4", title: "リンク切れの修正" }),
  ].reduce(applyStoredEvent, s3);
  expect(worktreeLabel(findWorktree(s4, "/wt/hiramake/b")!)).toBe("リンク切れの修正");
});

test("a worktree is being named while it has no title and its branch or a thread in it gets a name", () => {
  const path = "/wt/hiramake/brave-otter-x3k9q2";
  const s1 = reduceAll([
    ev(1, { _tag: "RepositoryAdded", repositoryId: "p1", cwd: "/Users/me/hiramake", branch: "main" }),
    ev(2, { _tag: "WorktreeCreated", worktreeId: "w1", repositoryId: "p1", path, branch: "brave-otter-x3k9q2" }),
    ev(3, {
      _tag: "ThreadStarted",
      threadId: "t1",
      repositoryId: "p1",
      worktreeId: "w1",
      provider: "claude",
      cwd: path,
    }),
  ]);
  const isNamed = (workspace: typeof s1, naming: (typeof s1)["naming"], at = path) =>
    isWorktreeBeingNamed({ ...workspace, naming }, findWorktree(workspace, at)!);
  const thread = { threadIds: ["t1"], worktreeIds: [] };
  expect(isNamed(s1, { threadIds: [], worktreeIds: [] })).toBe(false);
  expect(isNamed(s1, thread)).toBe(true);
  expect(isNamed(s1, { threadIds: [], worktreeIds: ["w1"] })).toBe(true);
  expect(isNamed(s1, thread, "/Users/me/hiramake")).toBe(false);
  const titled = applyStoredEvent(s1, ev(4, { _tag: "ThreadRenamed", threadId: "t1", title: "CSV 書き出し" }));
  expect(isNamed(titled, { threadIds: ["t1"], worktreeIds: ["w1"] })).toBe(false);
});

test("repositories worktree removal: deleted threads vanish, kept threads are archived into the repository folder's history", () => {
  const s1 = reduceAll([
    ev(1, { _tag: "RepositoryAdded", repositoryId: "p1", cwd: "/Users/me/hiramake", branch: "main" }),
    ev(2, { _tag: "WorktreeCreated", worktreeId: "wa", repositoryId: "p1", path: "/wt/hiramake/a", branch: "a" }),
    ev(3, { _tag: "WorktreeCreated", worktreeId: "wb", repositoryId: "p1", path: "/wt/hiramake/b", branch: "b" }),
    ev(4, {
      _tag: "ThreadStarted",
      threadId: "t-a",
      repositoryId: "p1",
      worktreeId: "wa",
      provider: "claude",
      cwd: "/wt/hiramake/a",
    }),
    ev(5, {
      _tag: "ThreadStarted",
      threadId: "t-b",
      repositoryId: "p1",
      worktreeId: "wb",
      provider: "claude",
      cwd: "/wt/hiramake/b",
    }),
    ev(6, {
      _tag: "ThreadStarted",
      threadId: "t-root",
      repositoryId: "p1",
      provider: "claude",
      cwd: "/Users/me/hiramake",
    }),
    // Worktree a: threads kept (the default)
    ev(7, { _tag: "WorktreeRemoved", worktreeId: "wa" }),
    // Worktree b: threads deleted
    ev(8, { _tag: "SettingsUpdated", deleteThreadsWithWorktree: true }),
    ev(9, { _tag: "ThreadDeleted", threadId: "t-b" }),
    ev(10, { _tag: "WorktreeRemoved", worktreeId: "wb" }),
  ]);

  expect(s1.threads.has("t-b")).toBe(false);
  expect(s1.settings).toEqual({
    ...defaultSettings,
    deleteThreadsWithWorktree: true,
  });
  const repository = s1.repositories.get("p1")!;
  expect(worktreesForRepository(s1, repository).map((e) => worktreeLabel(e))).toEqual(["main"]);
  expect(findWorktree(s1, "/wt/hiramake/a")).toBeUndefined();

  const kept = s1.threads.get("t-a")!;
  expect(isThreadArchived(s1, kept)).toBe(true);
  expect(isThreadVisible(s1, kept)).toBe(true);
  const root = worktreesForRepository(s1, repository)[0]!;
  expect(historyForWorktree(s1, root).map((t) => t.threadId)).toEqual(["t-root", "t-a"]);
  expect(threadsForWorktree(s1, root).map((t) => t.threadId)).toEqual(["t-root"]);
  expect(threadsForRepository(s1, repository).map((t) => t.threadId)).toEqual(["t-root"]);

  // Another worktree made at the same path starts without them
  const s2 = applyStoredEvent(
    s1,
    ev(11, { _tag: "WorktreeCreated", worktreeId: "wc", repositoryId: "p1", path: "/wt/hiramake/a", branch: "a" }),
  );
  const again = findWorktree(s2, "/wt/hiramake/a")!;
  expect(again.worktreeId).toBe("wc");
  expect(historyForWorktree(s2, again)).toEqual([]);
  expect(isThreadArchived(s2, kept)).toBe(true);
  expect(historyForWorktree(s2, root).map((t) => t.threadId)).toEqual(["t-root", "t-a"]);
});

test("repositories ApprovalRequested.options onto pendingApprovals", () => {
  const options = [
    { id: "allow_once", label: "Allow once", kind: "allow_once" as const },
    { id: "allow_always", label: "Allow for session", kind: "allow_always" as const, description: "Bash(ls:*)" },
    { id: "deny", label: "Deny", kind: "reject_once" as const },
  ];
  const state = reduceAll([
    ev(1, { _tag: "ThreadStarted", threadId: "t1", repositoryId: "p1", provider: "claude", cwd: "/tmp/repo" }),
    ev(2, { _tag: "TurnStarted", threadId: "t1", turnId: "turn-1", text: "ls" }),
    ev(3, {
      _tag: "ApprovalRequested",
      threadId: "t1",
      requestId: "req-1",
      toolName: "Bash",
      input: { command: "ls" },
      options,
    }),
  ]);

  const pending = state.threads.get("t1")?.pendingApprovals;
  expect(pending).toEqual([
    {
      requestId: "req-1",
      toolName: "Bash",
      inputJson: '{\n  "command": "ls"\n}',
      reason: null,
      options,
      at: "2026-12-13T10:00:03.000Z",
    },
  ]);
});

test("repositories ModelChanged, EffortChanged, and SettingsUpdated.agents onto workspace state", () => {
  const s1 = reduceAll([
    ev(1, {
      _tag: "ThreadStarted",
      threadId: "t1",
      repositoryId: "p1",
      provider: "claude",
      cwd: "/tmp/repo",
      model: "default",
      effort: "medium",
    }),
    ev(2, { _tag: "ModelChanged", threadId: "t1", model: "sonnet" }),
    ev(3, { _tag: "EffortChanged", threadId: "t1", effort: "high" }),
    ev(4, {
      _tag: "SettingsUpdated",
      agents: {
        claude: {
          permissionMode: "acceptEdits",
          defaultModel: "sonnet",
          defaultEffort: "high",
          visibleModels: ["sonnet"],
        },
      },
    }),
  ]);

  expect(s1.threads.get("t1")?.model).toBe("sonnet");
  expect(s1.threads.get("t1")?.effort).toBe("high");
  expect(s1.settings.agents).toEqual({
    claude: { permissionMode: "acceptEdits", defaultModel: "sonnet", defaultEffort: "high", visibleModels: ["sonnet"] },
    antigravity: defaultSettings.agents.antigravity,
    grok: defaultSettings.agents.grok,
  });
});

test("pure model and effort helpers handle filtering, defaults, clamping, alias preference, and display names", () => {
  const claudeEntry = sampleProviderCatalog.find(({ provider }) => provider === "claude")!;
  const visible = (visibleModels: ReadonlyArray<string> | null) =>
    visibleModelsForProvider(claudeEntry, { ...defaultSettings.agents.claude, visibleModels });

  expect(visible(null)).toEqual(claudeEntry.models);
  expect(visible([])).toEqual([]);
  expect(visibleModelsForProvider(undefined, { ...defaultSettings.agents.claude, visibleModels: ["opus"] })).toEqual([
    { id: "opus", name: "opus" },
  ]);

  const filtered = visible(["sonnet"]);
  expect(filtered.map(({ id }) => id)).toEqual(["sonnet"]);
  expect(resolveNewThreadModel("", claudeEntry.models, claudeEntry)).toBe("default");
  expect(resolveNewThreadModel("", claudeEntry.models, claudeEntry, "opus")).toBe("opus");
  expect(resolveNewThreadModel("", filtered, claudeEntry, "opus")).toBe("sonnet");
  expect(resolveNewThreadModel("opus", filtered, claudeEntry)).toBe("sonnet");

  // Prefers non-"default" alias when matching resolvedModel
  expect(resolveThreadModelSelect("claude-opus-5-5", claudeEntry.models, claudeEntry)).toMatchObject({
    value: "opus",
  });
  // Exact match on "default" stays "default"
  expect(resolveThreadModelSelect("default", claudeEntry.models, claudeEntry)).toMatchObject({
    value: "default",
  });
  // Hidden current model is prepended with known display name
  expect(resolveThreadModelSelect("claude-opus-5-5", filtered, claudeEntry)).toEqual({
    value: "claude-opus-5-5",
    options: [{ id: "claude-opus-5-5", name: "Opus 5.5" }, ...filtered],
  });
  // Null model falls back to Default option
  expect(resolveThreadModelSelect(null, filtered, claudeEntry)).toEqual({
    value: "",
    options: [{ id: "", name: "Default" }, ...filtered],
  });

  expect(modelDisplayName("claude-opus-5-5", claudeEntry)).toBe("Opus 5.5");
  expect(modelDisplayName("custom-id", claudeEntry)).toBe("custom-id");
  expect(modelDisplayName(null, claudeEntry)).toBeNull();

  // Effort resolution and clamping
  expect(resolveNewThreadEffort("", "opus", claudeEntry, null)).toEqual({
    value: "",
    options: ["low", "medium", "high", "xhigh", "max"],
  });
  expect(resolveNewThreadEffort("", "sonnet", claudeEntry, "xhigh")).toEqual({
    value: "high",
    options: ["low", "medium", "high"],
  });
  expect(resolveNewThreadEffort("", "haiku", claudeEntry, "high")).toEqual({
    value: "",
    options: [],
  });
  expect(resolveEffortSelect(null, ["low", "medium", "high"])).toEqual({
    value: "",
    options: ["low", "medium", "high"],
  });
  expect(resolveEffortSelect("xhigh", ["low", "medium", "high"])).toEqual({
    value: "xhigh",
    options: ["low", "medium", "high", "xhigh"],
  });
  expect(resolveEffortSelect("high", [])).toEqual({
    value: "high",
    options: ["high"],
  });
});

test("a worktree is at a git action until the turn that carries it out is over", () => {
  const cwd = "/tmp/repo";
  const turn = (seq: number, turnId: string, gitAction?: GitAction) =>
    ev(seq, {
      _tag: "TurnStarted",
      threadId: "t1",
      turnId,
      text: "hi",
      ...(gitAction !== undefined ? { gitAction } : {}),
    });
  const started = ev(1, { _tag: "ThreadStarted", threadId: "t1", repositoryId: "p1", provider: "claude", cwd });
  const completed = (seq: number, turnId: string) =>
    ev(seq, { _tag: "TurnCompleted", threadId: "t1", turnId, status: "completed" });
  const before = { ...emptyWorkspace, repositories: new Map([["p1", makeRepository(cwd, { repositoryId: "p1" })]]) };
  const actionAfter = (...events: ReadonlyArray<StoredEvent>) => runningGitAction(reduceAll(events, before), cwd);
  expect(actionAfter(started, turn(2, "a"))).toBeNull();
  expect(actionAfter(started, turn(2, "a"), completed(3, "a"), turn(4, "b", "commit"))).toBe("commit");
  expect(runningGitAction(reduceAll([started, turn(2, "a", "commit")], before), "/tmp/other")).toBeNull();
  expect(actionAfter(started, turn(2, "a", "commit"), completed(3, "a"))).toBeNull();
  // What the user asks for next in the thread is no git action.
  expect(actionAfter(started, turn(2, "a", "commit"), completed(3, "a"), turn(4, "b"))).toBeNull();
  expect(actionAfter(started, turn(2, "a", "commit"), ev(3, { _tag: "ThreadStopped", threadId: "t1" }))).toBeNull();
  // Sent from the queue into the running turn, which other messages leave as it is.
  const steered = { _tag: "TurnSteered", threadId: "t1", turnId: "a", text: "hi" } as const;
  const sentNow = ev(3, { ...steered, gitAction: "commit" });
  expect(actionAfter(started, turn(2, "a"), sentNow, ev(4, steered))).toBe("commit");
});

test("a thread that begins with a git action is called what its prompt's heading says", () => {
  const started = ev(1, {
    _tag: "ThreadStarted",
    threadId: "t1",
    repositoryId: "p1",
    provider: "claude",
    cwd: "/tmp/repo",
  });
  const text = "# コミット\n\n## 目的\nコミットする。";
  const turn = { _tag: "TurnStarted", threadId: "t1", turnId: "a", text } as const;
  const titleAfter = (event: AppEvent) => threadTitle(reduceAll([started, ev(2, event)]).threads.get("t1")!);
  expect(titleAfter({ ...turn, gitAction: "commit" })).toBe("コミット");
  expect(titleAfter(turn)).toBe("# コミット ## 目的 コミットする。");
});

test("a path in the home folder is shown from ~", () => {
  expect(tildePath("/Users/me/src/hiramake", "/Users/me")).toBe("~/src/hiramake");
  expect(tildePath("/Users/me", "/Users/me/")).toBe("~");
  expect(tildePath("/Users/me2/hiramake", "/Users/me")).toBe("/Users/me2/hiramake");
  expect(tildePath("/tmp/hiramake", "/")).toBe("/tmp/hiramake");
  expect(tildePath("/tmp/hiramake", null)).toBe("/tmp/hiramake");
});

test("an output the log has only a preview of is in the timeline with what the whole of it is asked for with", () => {
  const cut = { tail: "the end", omittedChars: 5000 };
  const items = applyToTimeline(
    [],
    [
      ev(1, { _tag: "ToolStarted", threadId: "t1", turnId: "turn-1", toolUseId: "tu-1", name: "Bash", input: {} }),
      ev(2, {
        _tag: "ToolCompleted",
        threadId: "t1",
        turnId: "turn-1",
        toolUseId: "tu-1",
        isError: false,
        output: "the start",
        cut,
      }),
    ],
  );
  expect(items).toMatchObject([{ _tag: "ToolCall", id: "seq-1", output: "the start", cut: { seq: 2, ...cut } }]);
});

test("repositories a repository's commands and worktree setup lifecycle events", () => {
  const runs = [{ runId: "r1", name: "Dev", command: "bun dev" }];
  const commands = { setup: "bun install", runs, teardown: "docker compose down" };
  const s1 = reduceAll([
    ev(1, { _tag: "RepositoryAdded", repositoryId: "p1", cwd: "/Users/me/app", branch: "main" }),
    ev(2, {
      _tag: "RepositoryCommandsUpdated",
      repositoryId: "p1",
      commands,
    }),
    ev(3, {
      _tag: "WorktreeCreated",
      worktreeId: "w1",
      repositoryId: "p1",
      path: "/Users/me/hiramake/app/wt-1",
      branch: "wt-1",
    }),
    ev(4, { _tag: "WorktreeSetupStarted", worktreeId: "w1", command: "bun install" }),
  ]);

  expect(s1.repositories.get("p1")?.commands).toEqual(commands);
  expect(s1.worktrees.get("w1")?.setup).toEqual({
    status: "running",
    command: "bun install",
    output: "",
    error: null,
  });
  expect(findWorktree(s1, "/Users/me/hiramake/app/wt-1")?.setup?.status).toBe("running");

  const s2 = applyStoredEvent(
    s1,
    ev(5, {
      _tag: "WorktreeSetupCompleted",
      worktreeId: "w1",
      status: "completed",
      command: "bun install",
      output: "Done",
      error: null,
    }),
  );
  expect(s2.worktrees.get("w1")?.setup).toEqual({
    status: "completed",
    command: "bun install",
    output: "Done",
    error: null,
  });

  // Removing and re-adding the repository preserves its commands
  const s3 = reduceAll(
    [
      ev(6, { _tag: "RepositoryRemoved", repositoryId: "p1" }),
      ev(7, { _tag: "RepositoryAdded", repositoryId: "p1", cwd: "/Users/me/app", branch: "main" }),
    ],
    s2,
  );
  expect(s3.repositories.get("p1")?.commands).toEqual(commands);
});

test("a delegate is in the thread it works for, which is at work until its delegates are done", () => {
  const delegate = { threadId: "d1", title: "Check", provider: "claude", model: "opus" } as const;
  const thread = { repositoryId: "p1", provider: "claude", cwd: "/repo" } as const;
  const base = reduceAll([
    ev(1, { _tag: "RepositoryAdded", repositoryId: "p1", cwd: "/repo", branch: "main" }),
    ev(2, { _tag: "ThreadStarted", threadId: "t1", ...thread }),
    ev(3, { _tag: "TurnStarted", threadId: "t1", turnId: "a", text: "Fix it, @model:claude/opus checks" }),
    ev(4, { _tag: "ThreadStarted", threadId: "d1", ...thread, delegatedBy: "t1" }),
    ev(5, { _tag: "DelegateStarted", threadId: "t1", delegate }),
    ev(6, { _tag: "TurnStarted", threadId: "d1", turnId: "b", text: "Check it" }),
    ev(7, { _tag: "ApprovalRequested", threadId: "d1", requestId: "r", toolName: "Bash", input: {} }),
    ev(8, { _tag: "TurnCompleted", threadId: "t1", turnId: "a", status: "completed" }),
  ]);
  const own = (state: WorkspaceState) => state.threads.get("t1")!;
  expect(threadTitle(own(base))).toBe("Fix it, @opus checks");
  expect(historyForWorktree(base, findWorktree(base, "/repo")!).map(({ threadId }) => threadId)).toEqual(["t1"]);
  expect(delegatesOf(base, own(base)).map(({ threadId }) => threadId)).toEqual(["d1"]);
  expect(pendingApprovalCount(base, own(base))).toBe(1);
  expect([isAtWork(own(base)), own(base).unread]).toEqual([true, false]);
  expect(runningThreadCount([own(base)])).toBe(1);

  const done = reduceAll(
    [
      ev(9, { _tag: "TurnCompleted", threadId: "d1", turnId: "b", status: "completed" }),
      ev(10, { _tag: "DelegateEnded", threadId: "t1", delegateId: "d1", status: "completed" }),
    ],
    base,
  );
  expect([isAtWork(own(done)), done.threads.get("d1")!.unread]).toEqual([false, false]);
  const deleted = reduceAll([ev(9, { _tag: "ThreadDeleted", threadId: "d1" })], base);
  expect(own(deleted).delegates).toEqual([]);
});

test("a model is named by a whole word, and is no file", () => {
  const text = "@model:claude/opus and @model:antigravity/gemini-4-neon, @model:codex/x @src/a.ts @model:claude/opus";
  expect(parseModelMentions(text)).toEqual([
    { provider: "claude", model: "opus" },
    { provider: "antigravity", model: "gemini-4-neon" },
  ]);
  expect(parseModelMentions("@model:claude/opus[1m]、次に x@model:claude/opus")).toEqual([
    { provider: "claude", model: "opus[1m]" },
  ]);
  expect(parseFileMentions("a @model:claude/opus @src/a.ts")).toEqual(["src/a.ts"]);
});

test("a thread is named by its id, and is no file", () => {
  const text = "@thread:t-1、次に @thread:t-2, x@thread:t-3 @src/a.ts @thread:t-1";
  expect(parseThreadMentions(text)).toEqual(["t-1", "t-2"]);
  expect(splitThreadMentions("see @thread:t-1.")).toEqual(["see ", { threadId: "t-1" }, "."]);
  expect(parseFileMentions("@thread:t-1 @src/a.ts")).toEqual(["src/a.ts"]);
  expect(shortenMentions("@thread:t-1 と @model:claude/opus")).toBe("Thread と @opus");
});

test("a terminal is named by its id or its run command's, and is no file", () => {
  const text = "@terminal:terminal-1、次に @terminal:run-7f-2, x@terminal:terminal-3 @src/a.ts @terminal:terminal-1";
  expect(parseTerminalMentions(text)).toEqual(["terminal-1", "run-7f-2"]);
  expect(parseFileMentions("@terminal:terminal-1 @src/a.ts")).toEqual(["src/a.ts"]);
  expect(shortenMentions("@terminal:terminal-1 と @thread:t-1")).toBe("Terminal と Thread");
  expect(terminalNameOf({ terminalId: "terminal-1", run: null })).toBe("terminal-1");
  expect(terminalNameOf({ terminalId: "run-ab12", run: { runId: "7f-2" } })).toBe("run-7f-2");
});

test("what was selected in a terminal is a quote that says which one, whatever is in it", () => {
  // The last two are line ends to a regular expression, but not to a terminal
  const selected =
    "\n   \n  1 fail\n\n> old\r\n@terminal:terminal-2\u2028@terminal:terminal-3\u2029@model:claude/opus\n\n";
  const message = `${formatQuote(formatTerminalPassage("terminal-1", selected))}\n\nWhy?`;
  const [quote, ...rest] = parseQuotes(message);
  expect(parseTerminalPassage(quote!.text)).toEqual({
    terminal: "terminal-1",
    text: "  1 fail\n\n> old\n@terminal:terminal-2\n@terminal:terminal-3\n@model:claude/opus",
  });
  expect(rest).toEqual([{ quoted: false, text: "Why?" }]);
  expect(unquotedText(message)).toBe("Why?");
  expect(shortenMentions(message)).toStartWith(">   1 fail\n");
});

test("a forwarded reply is a quote that says which thread it is from", () => {
  const reply = "# Done\n\n> as asked\n\n@model:claude/opus did it";
  const message = `${formatQuote(formatForwardedReply("t-1", `${reply}\n`))}\n\nCheck it`;
  const [quote, text] = parseQuotes(message);
  expect(parseForwardedReply(quote!.text)).toEqual({ threadId: "t-1", reply });
  expect(text).toEqual({ quoted: false, text: "Check it" });
  expect(parseForwardedReply("src/a.ts:1\n+a")).toBeNull();
  expect(parseForwardedReply("@thread:t-1 said so\nand more")).toBeNull();
  expect(shortenMentions(message)).toStartWith("> # Done\n");
});
