import { expect, test } from "bun:test";
import type { AppEvent, StoredEvent } from "@hiramake/protocol";
import {
  activityDuration,
  currentStep,
  isActiveEntry,
  summarizeActivity,
  timelineEntries,
} from "../src/components/thread/lib/activity";
import { assistantMessage, at, thinking, toolCall, turnSummary, userMessage } from "../src/fixtures/workspace";
import { applyToTimeline } from "../src/state/Timeline";

const read = (path: string) => toolCall("Read", { file_path: path });

test("what the agent does between two messages is one entry, and each subagent one of its own", () => {
  const ask = userMessage("go", { at: at(3) });
  const steps = [thinking("Hm"), read("/repo/b.ts")];
  const agent = toolCall("Task", { description: "Look" }, { startedAt: at(8), at: at(15) });
  const meanwhile = [read("/repo/c.ts")];
  const reply = assistantMessage("Halfway", { at: at(20) });
  const more = [read("/repo/a.ts")];
  const summary = turnSummary();
  expect(timelineEntries([ask, ...steps, agent, ...meanwhile, reply, ...more, summary])).toEqual([
    { _tag: "Single", id: ask.id, item: ask },
    { _tag: "Activity", id: steps[0]!.id, items: steps, startedAt: at(3) },
    { _tag: "Single", id: agent.id, item: agent },
    { _tag: "Activity", id: meanwhile[0]!.id, items: meanwhile, startedAt: at(8) },
    { _tag: "Single", id: reply.id, item: reply, summary },
    { _tag: "Activity", id: more[0]!.id, items: more, startedAt: at(20) },
  ]);
});

test("a turn's summary goes with its last reply, unless there is none or the turn did not complete", () => {
  const [first, last] = [assistantMessage("First"), assistantMessage("Last")];
  const summary = turnSummary();
  expect(timelineEntries([first, last, summary])).toEqual([
    { _tag: "Single", id: first.id, item: first },
    { _tag: "Single", id: last.id, item: last, summary },
  ]);
  const interrupted = turnSummary({ status: "interrupted" });
  expect(timelineEntries([last, interrupted])).toEqual([
    { _tag: "Single", id: last.id, item: last },
    { _tag: "Single", id: interrupted.id, item: interrupted },
  ]);
  const other = turnSummary({ turnId: "turn-2" });
  expect(timelineEntries([last, other]).map(({ id }) => id)).toEqual([last.id, other.id]);
});

test("a run's start is known only from a message of its own turn", () => {
  const starts = (...before: Parameters<typeof timelineEntries>[0]) =>
    timelineEntries([...before, thinking("Hm")]).map((entry) => (entry._tag === "Activity" ? entry.startedAt : "-"));
  expect(starts()).toEqual([null]);
  expect(starts(turnSummary())).toEqual(["-", null]);
  expect(starts(userMessage("go", { turnId: "turn-0" }))).toEqual(["-", null]);
});

test("thoughts without text are no entry by themselves once they are over", () => {
  expect(timelineEntries([thinking("")])).toEqual([]);
  expect(timelineEntries([thinking("", { streaming: true })])).toHaveLength(1);
  const first = thinking("");
  expect(timelineEntries([first, read("/repo/a.ts")]).map(({ id }) => id)).toEqual([first.id]);
});

test("the totals count files once and name every kind of work", () => {
  expect(
    summarizeActivity([
      thinking("Hm"),
      toolCall("Bash", { command: "ls" }),
      toolCall("Bash", { command: "false" }, { status: "error" }),
      read("/repo/a.ts"),
      read("/repo/a.ts"),
      read("/repo/b.ts"),
      toolCall("Edit", { file_path: "/repo/a.ts", old_string: "a", new_string: "b" }),
      toolCall("Write", { file_path: "/repo/a.ts", content: "c" }),
      toolCall("Grep", { pattern: "x" }),
      toolCall("WebSearch", { query: "x" }),
      toolCall("WebFetch", { url: "https://effect.website" }),
      toolCall("mcp__linear__get_issue", { id: "1" }),
    ]),
  ).toEqual({
    text: "Ran 2 commands, Edited 1 file, Read 2 files, 2 searches, Fetched 1 page, Used 1 tool",
    failed: 1,
  });
  expect(summarizeActivity([thinking("Hm")])).toEqual({ text: "Thought", failed: 0 });
});

test("the current step is the last one that still runs, or else the last one", () => {
  const command = toolCall("Bash", { command: "bun test" }, { status: "running" });
  const done = read("/repo/a.ts");
  expect(currentStep([command, done], "/repo")).toEqual({ label: "Running", subject: "$ bun test" });
  expect(currentStep([thinking("Hm"), done], "/repo")).toEqual({ label: "Read", subject: "a.ts" });
  expect(currentStep([done, thinking("", { streaming: true })], "/repo")).toEqual({ label: "Thinking", subject: null });
  expect(currentStep([toolCall("mcp__x__ping", {}, { status: "running" })], "/repo")).toEqual({
    label: "Running tool",
    subject: "mcp__x__ping",
  });
});

test("an entry is active while its turn runs and is at work in it", () => {
  const [done] = timelineEntries([read("/repo/a.ts")]);
  const [running] = timelineEntries([toolCall("Bash", { command: "ls" }, { status: "running" })]);
  expect(isActiveEntry(done!, true, "turn-1")).toBe(true);
  expect(isActiveEntry(done!, false, "turn-1")).toBe(false);
  expect(isActiveEntry(running!, false, "turn-1")).toBe(true);
  expect(isActiveEntry(running!, true, "turn-2")).toBe(false);
  expect(isActiveEntry(running!, true, null)).toBe(false);
});

test("a run lasts from the message before it to the last of its steps to end", () => {
  const lasting = (...ends: ReadonlyArray<string>) =>
    activityDuration(
      ends.map((end) => thinking("Hm", { at: end })),
      "2026-12-13T10:00:00.000Z",
    );
  expect(lasting("2026-12-13T10:03:52.400Z", "2026-12-13T10:01:00.000Z")).toBe("3m 52s");
  expect(lasting("2026-12-13T10:00:12.000Z")).toBe("12s");
  expect(lasting("2026-12-13T11:02:12.000Z")).toBe("1h 2m");
  expect(lasting("2026-12-13T10:00:00.900Z")).toBeNull();
  expect(activityDuration([thinking("Hm")], null)).toBeNull();
});

test("a thought that was cut off lasted until its turn was over, if that was told when it was", () => {
  const turn = { threadId: "t1", turnId: "turn-1" };
  const lasting = (
    end: Omit<Extract<AppEvent, { readonly _tag: "TurnCompleted" }>, "_tag" | "threadId" | "turnId">,
  ) => {
    const events: ReadonlyArray<StoredEvent> = [
      { seq: 1, at: at(0), event: { _tag: "TurnStarted", ...turn, text: "go" } },
      // Nothing more comes of a thought whose text is withheld
      { seq: 2, at: at(3), event: { _tag: "ThinkingDelta", ...turn, text: "" } },
      { seq: 3, at: at(50), event: { _tag: "TurnCompleted", ...turn, ...end } },
    ];
    // A thought alone would be no entry, as there is nothing of it to show
    const ran = toolCall("Bash", { command: "ls" }, { startedAt: at(1), at: at(2) });
    const [ask, ...rest] = applyToTimeline([], events);
    return timelineEntries([ask!, ran, ...rest]).flatMap((entry) =>
      entry._tag === "Activity" ? [activityDuration(entry.items, entry.startedAt)] : [],
    );
  };
  expect(lasting({ status: "interrupted", durationMs: 50_000 })).toEqual(["50s"]);
  expect(lasting({ status: "interrupted", error: "Request was aborted", durationMs: 50_000 })).toEqual(["50s"]);
  // The thread was stopped, or its agent has crashed
  expect(lasting({ status: "interrupted" })).toEqual(["50s"]);
  expect(lasting({ status: "error", error: "exit 1" })).toEqual(["50s"]);
  // The server was gone, and has only told it once it ran again
  expect(lasting({ status: "interrupted", error: "Server was restarted" })).toEqual(["3s"]);
});
