import { expect, test } from "bun:test";
import { Effect, Stream } from "effect";
import {
  type AppEvent,
  emptyWorkspace,
  type EventMessage,
  type NotificationMessage,
  type ProjectThreadChange,
  toSnapshot,
} from "@hiramake/protocol";
import { notifications } from "../src/providers/notifications";

/** What the app hears of `events`, after the first message, which is about an empty workspace. */
const heard = (...events: ReadonlyArray<AppEvent>): ReadonlyArray<NotificationMessage> => {
  const messages = events.map((event, i): EventMessage => ({ seq: i + 1, at: `2026-12-24T00:00:0${i}Z`, event }));
  const [first, ...rest] = Stream.make<ReadonlyArray<EventMessage>>(toSnapshot(emptyWorkspace), ...messages).pipe(
    notifications,
    Stream.runCollect,
    Effect.runSync,
  );
  expect(first).toEqual({ _tag: "WaitingThreads", threads: [] });
  return rest;
};

const repository: AppEvent = { _tag: "RepositoryAdded", repositoryId: "p", cwd: "/code/app", branch: "main" };
const worktree: AppEvent = {
  _tag: "WorktreeCreated",
  worktreeId: "w",
  repositoryId: "p",
  path: "/wt/app/calm-fox",
  branch: "calm-fox",
};
const started = (threadId: string, worktreeId?: string): AppEvent => ({
  _tag: "ThreadStarted",
  threadId,
  repositoryId: "p",
  provider: "claude",
  cwd: "/code/app",
  ...(worktreeId !== undefined ? { worktreeId } : {}),
});
const turn = { threadId: "t", turnId: "turn" };
const prompt: AppEvent = { _tag: "TurnStarted", ...turn, text: "Fix it" };
const says = (text: string, parentToolUseId?: string): AppEvent => ({
  _tag: "MessageCompleted",
  ...turn,
  text,
  ...(parentToolUseId !== undefined ? { parentToolUseId } : {}),
});
const ends = (status: "completed" | "interrupted" | "error", error?: string): AppEvent => ({
  _tag: "TurnCompleted",
  ...turn,
  status,
  ...(error !== undefined ? { error } : {}),
});
const asks = (toolName: string, input: unknown, reason?: string) => ({
  _tag: "ApprovalRequested" as const,
  threadId: "t",
  requestId: `${toolName}-${JSON.stringify(input)}`,
  toolName,
  input,
  reason,
});
const inRepository = { threadId: "t", title: "Fix it", place: "app · main" };

test("a thread waits from its first request until none is left", () => {
  const bash = asks("Bash", { command: "ls" });
  const edit = asks("Edit", { file_path: "/a.ts" });
  const allowed = ({ requestId }: ReturnType<typeof asks>): AppEvent => ({
    _tag: "ApprovalResolved",
    threadId: "t",
    requestId,
    decision: "allow",
  });
  expect(heard(repository, started("t"), prompt, bash, edit, allowed(bash), allowed(edit))).toEqual([
    { _tag: "WaitingThreads", threads: [inRepository] },
    { _tag: "ThreadNotice", ...inRepository, kind: "approval", text: "Bash: ls" },
    { _tag: "ThreadNotice", ...inRepository, kind: "approval", text: "Edit: /a.ts" },
    { _tag: "WaitingThreads", threads: [] },
  ]);
  // Nor does it once its turn is over or its repository is gone.
  const last = (event: AppEvent) => heard(repository, started("t"), prompt, bash, event).at(-1);
  expect(last({ _tag: "ThreadStopped", threadId: "t" })).toEqual({ _tag: "WaitingThreads", threads: [] });
  expect(last({ _tag: "RepositoryRemoved", repositoryId: "p" })).toEqual({ _tag: "WaitingThreads", threads: [] });
});

test("a request says what it is for", () => {
  const text = (event: AppEvent) => {
    const notice = heard(repository, started("t"), prompt, event).at(-1);
    return notice?._tag === "ThreadNotice" ? [notice.kind, notice.text] : null;
  };
  const question = { question: "Which one?", options: ["a", "b"] };
  expect(text(asks("AskUserQuestion", { questions: [question] }))).toEqual(["question", "Which one?"]);
  expect(text(asks("Shell", {}, "Run ls"))).toEqual(["approval", "Shell: Run ls"]);
  expect(text(asks("Mystery", null))).toEqual(["approval", "Mystery"]);
  expect(text(asks("ExitPlanMode", { plan: "# Plan" }))).toEqual(["approval", "Review plan"]);
  const elicitation = { server: "linear", message: "Which team?", fields: [], url: null };
  expect(text({ ...asks("linear", {}), elicitation })).toEqual(["question", "linear: Which team?"]);
});

test("the end of a turn comes with the agent's last words, unless the user ended it", () => {
  const notices = (...events: ReadonlyArray<AppEvent>) => heard(repository, started("t"), prompt, ...events);
  expect(
    notices(says("Looking"), says("## Done\n\n**All** of `it`\nworks."), says("sub", "tool"), ends("completed")),
  ).toEqual([{ _tag: "ThreadNotice", ...inRepository, kind: "completed", text: "Done All of it works." }]);
  expect(notices(ends("error", "offline"))).toMatchObject([{ kind: "failed", text: "offline" }]);
  expect(notices(ends("interrupted"))).toEqual([]);
  // Those of an earlier turn are not this one's.
  expect(notices(says("Done"), ends("completed"), prompt, ends("completed")).at(-1)).toMatchObject({ text: "" });
});

test("a thread that stopped before the plan was used up says so, also if its turn had to be ended", () => {
  const reached = { window: "weekly", remaining: 20, resetsAt: null } as const;
  const stop: AppEvent = {
    _tag: "UsageStopChanged",
    threadId: "t",
    stop: { lines: [{ window: "weekly", remaining: 20 }], resume: false, reached: null },
  };
  const told: AppEvent = { _tag: "TurnSteered", ...turn, text: "", usage: { _tag: "Reached", ...reached } };
  for (const status of ["completed", "interrupted"] as const) {
    expect(heard(repository, started("t"), prompt, stop, told, says("Half done"), ends(status))).toEqual([
      { _tag: "ThreadNotice", ...inRepository, kind: "completed", text: "Paused at 20% left on weekly limit" },
    ]);
  }
});

test("a turn that hits a hard usage limit reports a usage-limit pause instead of a failure", () => {
  expect(
    heard(repository, started("t"), prompt, {
      _tag: "TurnCompleted",
      ...turn,
      status: "error",
      error: "You've hit your limit",
      usageLimit: { window: "fiveHour", resetsAt: "2026-12-24T11:00:00.000Z" },
    }),
  ).toEqual([{ _tag: "ThreadNotice", ...inRepository, kind: "completed", text: "Paused at 5-hour usage limit" }]);
  expect(
    heard(repository, started("t"), prompt, {
      _tag: "TurnCompleted",
      ...turn,
      status: "error",
      error: "Quota exceeded",
      usageLimit: { window: null, resetsAt: null },
    }),
  ).toEqual([{ _tag: "ThreadNotice", ...inRepository, kind: "completed", text: "Paused at usage limit" }]);
});

test("a project paused by usage notifies once on its lead without duplicating a lead usage notice", () => {
  const project: AppEvent = {
    _tag: "ProjectCreated",
    projectId: "proj",
    name: "Release",
    goal: "",
    repositoryIds: ["p"],
    folder: "/proj",
    leadId: "lead",
    settings: {
      newThreads: "propose",
      maxRunning: 2,
      autoFix: true,
      patrol: "off",
      threadModel: { provider: "claude", model: null, effort: null },
      usageLine: null,
      memberApprovals: "user",
    },
  };
  const lead: AppEvent = {
    _tag: "ThreadStarted",
    threadId: "lead",
    repositoryId: null,
    provider: "claude",
    cwd: "/proj",
    project: { projectId: "proj", role: "lead", brief: 1 },
  };
  // Member hit limit -> lead itself is not stopped -> ProjectPaused(by: "usage") emits one notice.
  expect(heard(repository, project, lead, { _tag: "ProjectPaused", projectId: "proj", by: "usage" })).toEqual([
    {
      _tag: "ThreadNotice",
      threadId: "lead",
      title: "New Thread",
      place: "Lead",
      kind: "completed",
      text: "Paused because the usage limit was reached",
    },
  ]);
  // Lead itself hit limit -> TurnCompleted already notified, so ProjectPaused does not duplicate.
  expect(
    heard(
      repository,
      project,
      lead,
      { _tag: "TurnStarted", threadId: "lead", turnId: "t1", text: "Go" },
      {
        _tag: "TurnCompleted",
        threadId: "lead",
        turnId: "t1",
        status: "error",
        error: "You've hit your limit",
        usageLimit: { window: "fiveHour", resetsAt: null },
      },
      { _tag: "ProjectPaused", projectId: "proj", by: "usage" },
    ),
  ).toEqual([
    {
      _tag: "ThreadNotice",
      threadId: "lead",
      title: "Go",
      place: "Lead",
      kind: "completed",
      text: "Paused at 5-hour usage limit",
    },
  ]);
});

test("a long text is cut without half a character at its end", () => {
  const [notice] = heard(repository, started("t"), prompt, says(`a${"😀".repeat(300)}`), ends("completed"));
  const text = notice?._tag === "ThreadNotice" ? notice.text : "";
  expect(text.length).toBe(300);
  expect(text.isWellFormed()).toBe(true);
});

test("a thread is named with its branch, also once that has a name of its own", () => {
  const messages = heard(repository, worktree, started("t", "w"), prompt, asks("Bash", { command: "ls" }), {
    _tag: "WorktreeBranchRenamed",
    worktreeId: "w",
    branch: "fix-it",
  });
  expect(messages.at(0)).toMatchObject({ threads: [{ place: "app · New Worktree" }] });
  expect(messages.at(-1)).toMatchObject({ threads: [{ place: "app · fix-it" }] });
});

test("a delegate is heard of in its thread, which has news only once nothing is under way for it", () => {
  const delegate = { threadId: "d", title: "Check", provider: "claude" as const, model: "opus" };
  const of = (event: AppEvent) => ({ ...event, threadId: "d" }) as AppEvent;
  const begun = [repository, started("t"), prompt, { ...started("d"), delegatedBy: "t" } as AppEvent];
  const handsOver: AppEvent = { _tag: "DelegateStarted", threadId: "t", delegate };
  const over: AppEvent = { _tag: "DelegateEnded", threadId: "t", delegateId: "d", status: "completed" };
  expect(
    heard(...begun, handsOver, of(prompt), ends("completed"), of(ends("completed")), of(ends("error", "x"))),
  ).toEqual([]);
  expect(heard(...begun, handsOver, over, says("Done"), ends("completed"))).toMatchObject([{ kind: "completed" }]);

  const bash = asks("Bash", { command: "ls" });
  expect(heard(...begun, handsOver, bash, of(bash))).toEqual([
    { _tag: "WaitingThreads", threads: [inRepository] },
    { _tag: "ThreadNotice", ...inRepository, kind: "approval", text: "Bash: ls" },
    { _tag: "ThreadNotice", ...inRepository, kind: "approval", text: "Bash: ls" },
  ]);
});

test("in a project the lead tells of the threads, but for what only the user can do", () => {
  const settings = {
    newThreads: "propose",
    maxRunning: 3,
    autoFix: true,
    patrol: "off",
    threadModel: { provider: "claude", model: null, effort: null },
    usageLine: null,
    memberApprovals: "user",
  } as const;
  const project = { projectId: "site", name: "Site" };
  const item = { itemId: "i", repositoryId: "p", title: "Header", text: "Do it", doneWhen: "It works" };
  const changed = (change: ProjectThreadChange): AppEvent => ({
    _tag: "ProjectThreadChanged",
    projectId: "site",
    itemId: "i",
    change,
  });
  const lead = { threadId: "lead", turnId: "turn" };
  const setup: ReadonlyArray<AppEvent> = [
    repository,
    { _tag: "ProjectCreated", ...project, goal: "", repositoryIds: ["p"], folder: "/site", leadId: "lead", settings },
    {
      _tag: "ThreadStarted",
      threadId: "lead",
      provider: "claude",
      repositoryId: null,
      cwd: "/site",
      project: { projectId: "site", role: "lead", brief: 1 },
    },
    { _tag: "ThreadRenamed", threadId: "lead", title: "Site" },
    { _tag: "ProjectThreadsProposed", projectId: "site", ...lead, note: "", items: [item] },
    {
      _tag: "ThreadStarted",
      threadId: "t",
      provider: "claude",
      repositoryId: "p",
      cwd: "/code/app",
      project: { projectId: "site", role: "member", brief: 1 },
    },
    { _tag: "ThreadRenamed", threadId: "t", title: "Header" },
    changed({ stage: "started", threadId: "t", awaitedUntil: "2026-12-24T02:00:00Z" }),
    prompt,
  ];
  const place = { threadId: "t", title: "Header", place: "Site · app" };
  expect(heard(...setup, says("Done"), ends("completed"))).toEqual([]);
  expect(heard(...setup, asks("Bash", { command: "ls" }))).toContainEqual({
    _tag: "ThreadNotice",
    ...place,
    kind: "approval",
    text: "Bash: ls",
  });
  // Proposed actions notify the user on the lead thread.
  expect(
    heard(...setup, {
      _tag: "ProjectActionsProposed",
      projectId: "site",
      ...lead,
      note: "",
      actions: [
        {
          actionId: "a1",
          summary: "Merge Header into main",
          reason: "Ready",
          action: { _tag: "MergeIntoBase", itemId: "i" },
        },
      ],
    }),
  ).toContainEqual({
    _tag: "ThreadNotice",
    threadId: "lead",
    title: "Site",
    place: "Lead",
    kind: "approval",
    text: "Merge Header into main",
  });
  // When member approvals are delegated to the lead, immediate desktop approval notices are suppressed.
  const delegated = [
    ...setup,
    { _tag: "ProjectUpdated" as const, projectId: "site", settings: { memberApprovals: "lead" as const } },
  ];
  expect(heard(...delegated, asks("Bash", { command: "ls" }))).toEqual([]);
  // Nobody else tells of it.
  expect(heard(...setup, changed({ awaitedUntil: null }), says("Done"), ends("completed"))).toEqual([
    { _tag: "ThreadNotice", ...place, kind: "completed", text: "Done" },
  ]);
  const report = "The header can be merged.";
  expect(
    heard(...setup, { _tag: "ProjectPatrolled", projectId: "site", threadId: "lead", seen: "x", report }),
  ).toMatchObject([{ _tag: "ThreadNotice", threadId: "lead", title: "Site", kind: "completed", text: report }]);
});
