import { expect, test } from "bun:test";
import type { AppEvent, StoredEvent } from "@hiramake/protocol";
import { formatTokens } from "../src/components/thread/lib/tokens";
import { at } from "../src/fixtures/workspace";
import { applyToTimeline, type TimelineItem } from "../src/state/Timeline";

const log = (...events: ReadonlyArray<AppEvent>): ReadonlyArray<StoredEvent> =>
  events.map((event, i) => ({ seq: i + 1, at: at(i + 1), event }));

const turn = { threadId: "t1", turnId: "turn-1" };
const events = log(
  { _tag: "ThreadStarted", threadId: "t1", repositoryId: "p1", provider: "claude", cwd: "/repo" },
  { _tag: "TurnStarted", ...turn, text: "go" },
  { _tag: "SessionRebuilt", threadId: "t1" },
  { _tag: "ThinkingDelta", ...turn, text: "Hm" },
  { _tag: "MessageDelta", ...turn, text: "Main" },
  { _tag: "MessageDelta", ...turn, text: "Sub", parentToolUseId: "tu-agent" },
  { _tag: "MessageCompleted", ...turn, text: "Main, done" },
  { _tag: "ToolStarted", ...turn, toolUseId: "tu-1", name: "Read", input: {} },
  { _tag: "ToolCompleted", ...turn, toolUseId: "tu-1", isError: false, output: "ok" },
  { _tag: "TurnCompleted", ...turn, status: "completed" },
  { _tag: "TurnStarted", ...turn, turnId: "turn-2", text: "again" },
  { _tag: "MessageDelta", ...turn, turnId: "turn-2", text: "Par" },
  { _tag: "ThreadStopped", threadId: "t1" },
);

test("a timeline is the same whether its events come at once or one by one", () => {
  const once = applyToTimeline([], events);
  const oneByOne = events.reduce<ReadonlyArray<TimelineItem>>((items, stored) => applyToTimeline(items, [stored]), []);
  expect(once).toEqual(oneByOne);
  expect(once.map((item) => ("text" in item ? item.text : item._tag))).toEqual([
    "go",
    "SessionRebuilt",
    "Hm",
    "Main, done",
    "Sub",
    "ToolCall",
    "TurnSummary",
    "again",
    "Par",
  ]);
  expect(once.filter((item) => "streaming" in item && item.streaming)).toEqual([]);
});

test("a message the turn is steered with does not cut off what the agent is writing", () => {
  const items = applyToTimeline(
    [],
    log(
      { _tag: "TurnStarted", ...turn, text: "go" },
      { _tag: "MessageDelta", ...turn, text: "One " },
      { _tag: "TurnSteered", ...turn, text: "also this" },
      { _tag: "MessageDelta", ...turn, text: "answer" },
      { _tag: "MessageCompleted", ...turn, text: "One answer." },
      { _tag: "MessageDelta", ...turn, text: "And this" },
    ),
  );
  expect(items.map((item) => "text" in item && item.text)).toEqual(["go", "One answer.", "also this", "And this"]);
});

test("items an event doesn't touch stay the same objects, and one that shows nothing changes nothing", () => {
  const before = applyToTimeline([], events.slice(0, 5));
  const after = applyToTimeline(before, log({ _tag: "MessageDelta", ...turn, text: " more" }));
  expect(after.slice(0, 3).every((item, i) => item === before[i])).toBe(true);
  expect(after[3]).toMatchObject({ text: "Main more", streaming: true });
  expect(before[3]).toMatchObject({ text: "Main" });
  expect(applyToTimeline(before, log({ _tag: "ModelChanged", threadId: "t1", model: "opus" }))).toBe(before);
});

test("a tool that ends without a start still shows its output, and a failed turn its error", () => {
  const items = applyToTimeline(
    [],
    log(
      { _tag: "ToolCompleted", ...turn, toolUseId: "tu-lost", isError: true, output: "boom" },
      { _tag: "ProviderError", threadId: "t1", message: "agent crashed" },
      { _tag: "McpServersUnavailable", threadId: "t1", servers: [{ name: "db", needsSignIn: false, error: "gone" }] },
      { _tag: "TurnCompleted", ...turn, status: "error", error: "exit 1", durationMs: 1200 },
    ),
  );
  expect(items).toMatchObject([
    { _tag: "ToolCall", toolUseId: "tu-lost", name: "Tool", inputJson: "{}", status: "error", output: "boom" },
    { _tag: "ErrorNotice", message: "agent crashed" },
    { _tag: "McpServersUnavailable", servers: [{ name: "db", needsSignIn: false, error: "gone" }] },
    { _tag: "TurnSummary", status: "error", error: "exit 1", costUsd: null, durationMs: 1200 },
  ]);
});

test("a tool's output goes to its own call when several run at once", () => {
  const items = applyToTimeline(
    [],
    log(
      { _tag: "ToolStarted", ...turn, toolUseId: "tu-1", name: "Read", input: {} },
      { _tag: "ToolStarted", ...turn, toolUseId: "tu-2", name: "Bash", input: {} },
      { _tag: "ToolCompleted", ...turn, toolUseId: "tu-1", isError: false, output: "first" },
    ),
  );
  expect(items).toMatchObject([
    { toolUseId: "tu-1", name: "Read", status: "completed", output: "first" },
    { toolUseId: "tu-2", name: "Bash", status: "running" },
  ]);
});

test("what several subagents write at once stays with each of them", () => {
  const [a, b] = [
    { ...turn, parentToolUseId: "tu-a" },
    { ...turn, parentToolUseId: "tu-b" },
  ];
  const items = applyToTimeline(
    [],
    log(
      { _tag: "MessageDelta", ...a, text: "a1 " },
      { _tag: "MessageDelta", ...b, text: "b1 " },
      { _tag: "MessageDelta", ...a, text: "a2" },
      { _tag: "MessageCompleted", ...a, text: "a1 a2" },
      { _tag: "MessageDelta", ...b, text: "b2" },
    ),
  );
  expect(items).toMatchObject([
    { text: "a1 a2", streaming: false, parentToolUseId: "tu-a" },
    { text: "b1 b2", streaming: true, parentToolUseId: "tu-b" },
  ]);
});

test("a subagent that goes on after it was done runs again, and is done again", () => {
  const call = { ...turn, toolUseId: "tu-1" };
  const events = [
    { _tag: "ToolStarted", ...call, name: "Agent", input: {} },
    { _tag: "ToolCompleted", ...call, isError: false, output: "One", cut: { tail: "e", omittedChars: 1 } },
    { _tag: "SubagentResumed", ...call },
  ] as const;
  const [resumed] = applyToTimeline([], log(...events));
  expect(resumed).toMatchObject({ id: "seq-1", status: "running", output: null });
  expect(resumed).not.toHaveProperty("cut");
  const done = { _tag: "ToolCompleted", ...call, isError: false, output: "Two" } as const;
  expect(applyToTimeline([], log(...events, done))).toMatchObject([{ status: "completed", output: "Two" }]);
  expect(applyToTimeline([], log({ _tag: "SubagentResumed", ...call }))).toEqual([]);
});

test("a tool that never told its end is over with its turn, or with the thread", () => {
  const started = { _tag: "ToolStarted", ...turn, toolUseId: "tu-1", name: "Bash", input: {} } as const;
  const summary = { _tag: "TurnCompleted", ...turn, status: "error" } as const;
  for (const end of [summary, { _tag: "ThreadStopped", threadId: "t1" } as const]) {
    expect(applyToTimeline([], log(started, end))[0]).toMatchObject({ status: "interrupted" });
  }
  // One that goes on in the background has its output all the same
  const late = { _tag: "ToolCompleted", ...turn, toolUseId: "tu-1", isError: false, output: "ok" } as const;
  expect(applyToTimeline([], log(started, summary, late))[0]).toMatchObject({ status: "completed", output: "ok" });
});

test("a delegate's work is a line in the thread it works for, and its report a mark where the agent goes on", () => {
  const delegate = { threadId: "d1", title: "Check", provider: "antigravity", model: "gemini-4-neon" } as const;
  const ended = { _tag: "DelegateEnded", threadId: "t1", delegateId: "d1", status: "completed" } as const;
  const report = { ...delegate, status: "completed" } as const;
  const items = applyToTimeline(
    [],
    log(
      { _tag: "DelegateStarted", threadId: "t1", delegate },
      { _tag: "TurnCompleted", ...turn, status: "completed" },
      ended,
      { _tag: "TurnStarted", ...turn, turnId: "turn-2", text: "All good", report },
      { _tag: "DelegateStarted", threadId: "t1", delegate },
    ),
  );
  expect(items).toMatchObject([
    { _tag: "Delegate", status: "completed", startedAt: at(1), at: at(3) },
    { _tag: "TurnSummary" },
    { _tag: "DelegateReport", report },
    // The second time it is another line, and leaves the first as it was.
    { _tag: "Delegate", status: "running" },
  ]);
});

test("a compacted conversation is told in the timeline, and what the context has is not", () => {
  const context = { usedTokens: 24_000, maxTokens: 167_000, autoCompact: true, parts: null };
  const items = applyToTimeline(
    [],
    log(
      { _tag: "TurnStarted", ...turn, text: "go" },
      { _tag: "ContextCompacted", threadId: "t1", beforeTokens: 167_000, afterTokens: 24_000 },
      { _tag: "ContextUpdated", threadId: "t1", context },
    ),
  );
  expect(items.map(({ _tag }) => _tag)).toEqual(["UserMessage", "ContextCompacted"]);
  expect(items[1]).toMatchObject({ beforeTokens: 167_000, afterTokens: 24_000 });
});

test("what the server says of the user's plan is a line of its own, not a message of the user's", () => {
  const usage = { _tag: "Reached", window: "fiveHour", remaining: 10, resetsAt: null } as const;
  const items = applyToTimeline(
    [],
    log(
      { _tag: "TurnStarted", ...turn, text: "go" },
      { _tag: "TurnSteered", ...turn, text: "", usage },
      { _tag: "TurnCompleted", ...turn, status: "completed" },
      { _tag: "TurnStarted", ...turn, turnId: "turn-2", text: "", usage: { _tag: "Continued" } },
    ),
  );
  expect(items.map(({ _tag }) => _tag)).toEqual(["UserMessage", "UsageNote", "TurnSummary", "UsageNote"]);
  expect(items[1]).toMatchObject({ note: usage });
});

test("tokens are told in thousands and millions", () => {
  expect([0, 950, 1000, 23_600, 999_600, 1_048_576, 1_260_000].map(formatTokens)).toEqual([
    "0",
    "950",
    "1k",
    "24k",
    "1M",
    "1M",
    "1.3M",
  ]);
});

test("a rewound thread has nothing left of the turn it went back to, nor of those after it", () => {
  const items = applyToTimeline(
    [],
    log(
      { _tag: "TurnStarted", ...turn, text: "go" },
      { _tag: "MessageCompleted", ...turn, text: "Done." },
      { _tag: "TurnCompleted", ...turn, status: "completed" },
      { _tag: "TurnStarted", ...turn, turnId: "turn-2", text: "again" },
      { _tag: "TurnSteered", ...turn, turnId: "turn-2", text: "and this" },
      { _tag: "TurnCompleted", ...turn, turnId: "turn-2", status: "completed" },
      { _tag: "TurnStarted", ...turn, turnId: "turn-3", text: "more" },
    ),
  );
  expect(items.flatMap((item) => (item._tag === "UserMessage" ? [[item.text, item.steered === true]] : []))).toEqual([
    ["go", false],
    ["again", false],
    ["and this", true],
    ["more", false],
  ]);
  const rewound = (turnId: string) =>
    applyToTimeline(items, [{ seq: 20, at: at(20), event: { _tag: "ThreadRewound", threadId: "t1", turnId } }]);
  expect(rewound("turn-2").map((item) => ("text" in item ? item.text : item._tag))).toEqual([
    "go",
    "Done.",
    "TurnSummary",
  ]);
  expect(rewound("turn-1")).toEqual([]);
  // One that this timeline never had, as when the thread was loaded after it went back.
  expect(rewound("turn-9")).toBe(items);
});

test("what a project has its agents do is no message of the user's, but for what the lead asks for", () => {
  const ofProject = { projectId: "p1", threadId: "t1", turnId: "turn-1" };
  const items = [{ itemId: "i1", repositoryId: "/repo", title: "一般", text: "直して", doneWhen: "テストが通る" }];
  const results = {
    _tag: "Results",
    items: [{ itemId: "i1", title: "一般", outcome: "review" }],
    overdue: false,
  } as const;
  const proposedActions = [
    {
      actionId: "a1",
      summary: "指示に追記する",
      reason: "統一するため",
      action: { _tag: "UpdateProject" as const, patch: {}, appendInstructions: "小さく分ける" },
    },
  ];
  const lead = applyToTimeline(
    [],
    log(
      { _tag: "TurnStarted", ...turn, text: "", project: { _tag: "Welcome" } },
      { _tag: "ProjectThreadsProposed", ...ofProject, note: "次へ", items },
      { _tag: "ProjectActionsProposed", ...ofProject, note: "承認後", actions: proposedActions },
      { _tag: "TurnStarted", ...turn, turnId: "turn-2", text: "", project: results },
      { _tag: "ProjectPatrolled", projectId: "p1", threadId: "t1", seen: "", report: null },
      { _tag: "ProjectPatrolled", projectId: "p1", threadId: "t1", seen: "", report: "変化がありました" },
    ),
  );
  expect(lead).toMatchObject([
    { _tag: "ThreadsProposed", note: "次へ", threads: items },
    { _tag: "ActionsProposed", note: "承認後", actions: proposedActions },
    { _tag: "ProjectNote", message: results },
    { _tag: "PatrolReport", text: "変化がありました" },
  ]);
  const request = { _tag: "Request", doneWhen: "テストが通る" } as const;
  expect(
    applyToTimeline([], log({ _tag: "TurnStarted", ...turn, text: "直して", fromThread: "lead", project: request })),
  ).toMatchObject([{ _tag: "UserMessage", text: "直して", fromThread: "lead", request: { doneWhen: "テストが通る" } }]);
});
