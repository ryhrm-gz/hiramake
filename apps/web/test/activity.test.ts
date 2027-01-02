import { expect, test } from "bun:test";
import type { AppEvent, StoredEvent } from "@hiramake/protocol";
import {
  activityDuration,
  currentStep,
  isActiveEntry,
  summarizeActivity,
  timelineEntries,
} from "../src/components/thread/lib/activity";
import {
  assistantMessage,
  at,
  thinking,
  toolCall,
  turnSummary,
  usageNote,
  userMessage,
} from "../src/fixtures/workspace";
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
  expect(timelineEntries([ask, ...steps, agent, ...meanwhile, reply, ...more, summary], null)).toEqual([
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
  expect(timelineEntries([first, last, summary], null)).toEqual([
    { _tag: "Single", id: first.id, item: first },
    { _tag: "Single", id: last.id, item: last, summary },
  ]);
  const interrupted = turnSummary({ status: "interrupted" });
  expect(timelineEntries([last, interrupted], null)).toEqual([
    { _tag: "Single", id: last.id, item: last },
    { _tag: "Single", id: interrupted.id, item: interrupted },
  ]);
  const other = turnSummary({ turnId: "turn-2" });
  expect(timelineEntries([last, other], null).map(({ id }) => id)).toEqual([last.id, other.id]);
});

/** The ids of each entry's items: those of an activity in a list of their own. */
const shape = (items: Parameters<typeof timelineEntries>[0], activeTurnId: string | null = null) =>
  timelineEntries(items, activeTurnId).map((entry) =>
    entry._tag === "Single" ? entry.item.id : entry.items.map(({ id }) => id),
  );

test("what the agent says in a line between its steps is a part of its activity", () => {
  const ask = userMessage("go", { id: "ask" });
  const [look, a, fix, b] = [
    assistantMessage("Let me look.", { id: "look" }),
    toolCall("Read", { file_path: "/repo/a.ts" }, { id: "a" }),
    assistantMessage("Found it. Now the fix.", { id: "fix" }),
    toolCall("Bash", { command: "bun test" }, { id: "b" }),
  ];
  const reply = assistantMessage("Done.", { id: "reply" });
  const steps = ["look", "a", "fix", "b"];
  expect(shape([ask, look, a, fix, b, reply, turnSummary()])).toEqual(["ask", steps, "reply"]);

  // Whatever is brief may still have a step after it while the turn runs
  expect(shape([ask, look], "turn-1")).toEqual(["ask", ["look"]]);
  expect(shape([ask, look, a, fix, b, reply], "turn-1")).toEqual(["ask", [...steps, "reply"]]);
  const other = assistantMessage("Done.", { id: "other", turnId: "turn-0" });
  expect(shape([other, ask, look, a], "turn-1")).toEqual(["other", "ask", ["look", "a"]]);
});

test("a message that says more than a note is a reply, also on the way", () => {
  const [before, after] = [read("/repo/a.ts"), read("/repo/b.ts")];
  const around = (text: string) => shape([before, assistantMessage(text, { id: "said" }), after], "turn-1");
  const apart = [[before.id], "said", [after.id]];
  expect(around("a".repeat(160))).toEqual([[before.id, "said", after.id]]);
  expect(around("a".repeat(161))).toEqual(apart);
  expect(around("Two things:\n\n- one")).toEqual(apart);
  expect(around('::artifact{id="a1"}')).toEqual(apart);
  expect(around("One line.\n")).toEqual([[before.id, "said", after.id]]);
});

test("a note stays to be seen where no tool call comes after it", () => {
  const [step, agent] = [read("/repo/a.ts"), toolCall("Task", { description: "Look" }, { id: "agent" })];
  const plan = assistantMessage("Two agents will look at it.", { id: "plan" });
  expect(shape([step, plan, agent], "turn-1")).toEqual([[step.id], "plan", "agent"]);
  const thought = thinking("Hm", { id: "thought" });
  expect(shape([plan, thought, agent], "turn-1")).toEqual(["plan", ["thought"], "agent"]);
});

test("the last words of a turn that is over are its reply, also with steps after them", () => {
  const [first, a, last, b] = [
    assistantMessage("First this.", { id: "first" }),
    toolCall("Read", { file_path: "/repo/a.ts" }, { id: "a" }),
    assistantMessage("Then that.", { id: "last" }),
    toolCall("Bash", { command: "bun test" }, { id: "b" }),
  ];
  expect(shape([first, a, last, b], "turn-1")).toEqual([["first", "a", "last", "b"]]);
  expect(shape([first, a, last, b])).toEqual([["first", "a"], "last", ["b"]]);
});

test("the first words after a message sent to the running turn answer it", () => {
  const steered = userMessage("How far are you?", { id: "steered", steered: true });
  const [a, answer, b, note, c] = [
    toolCall("Read", { file_path: "/repo/a.ts" }, { id: "a" }),
    assistantMessage("Half of it.", { id: "answer" }),
    toolCall("Read", { file_path: "/repo/b.ts" }, { id: "b" }),
    assistantMessage("Now the rest.", { id: "note" }),
    toolCall("Read", { file_path: "/repo/c.ts" }, { id: "c" }),
  ];
  expect(shape([a, steered, answer, b, note, c], "turn-1")).toEqual([["a"], "steered", "answer", ["b", "note", "c"]]);

  // Those of the next turn don't, if it was never answered
  const report = { ...usageNote({ _tag: "Continued" }), id: "report", turnId: "turn-2" };
  const later = [
    { ...note, turnId: "turn-2" },
    { ...c, turnId: "turn-2" },
  ];
  expect(shape([a, steered, report, ...later], "turn-2")).toEqual([["a"], "steered", "report", ["note", "c"]]);
});

test("a message of empty lines is not shown, and stands for no other", () => {
  const blank = assistantMessage("\n\n", { id: "blank" });
  const [ask, reply, a] = [
    userMessage("go", { id: "ask", steered: true }),
    assistantMessage("Done.", { id: "reply" }),
    toolCall("Read", { file_path: "/repo/a.ts" }, { id: "a" }),
  ];
  expect(shape([ask, blank, reply, a], "turn-1")).toEqual(["ask", "reply", ["a"]]);
  const summary = turnSummary();
  expect(timelineEntries([reply, a, blank, summary], null)).toEqual([
    { _tag: "Single", id: "reply", item: reply, summary },
    { _tag: "Activity", id: "a", items: [a, blank], startedAt: reply.at },
  ]);
  expect(shape([reply, blank])).toEqual(["reply"]);
});

test("a run's start is known only from a message of its own turn", () => {
  const starts = (...before: Parameters<typeof timelineEntries>[0]) =>
    timelineEntries([...before, thinking("Hm")], null).map((entry) =>
      entry._tag === "Activity" ? entry.startedAt : "-",
    );
  expect(starts()).toEqual([null]);
  expect(starts(turnSummary())).toEqual(["-", null]);
  expect(starts(userMessage("go", { turnId: "turn-0" }))).toEqual(["-", null]);
});

test("thoughts without text are no entry by themselves once they are over", () => {
  expect(timelineEntries([thinking("")], null)).toEqual([]);
  expect(timelineEntries([thinking("", { streaming: true })], "turn-1")).toHaveLength(1);
  const first = thinking("");
  expect(timelineEntries([first, read("/repo/a.ts")], null).map(({ id }) => id)).toEqual([first.id]);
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
  expect(summarizeActivity([assistantMessage("All")])).toEqual({ text: "Responded", failed: 0 });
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
  const [done] = timelineEntries([read("/repo/a.ts")], "turn-1");
  const [running] = timelineEntries([toolCall("Bash", { command: "ls" }, { status: "running" })], "turn-1");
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
    return timelineEntries([ask!, ran, ...rest], null).flatMap((entry) =>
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
