import { expect, test } from "bun:test";
import { activePlan, isUnfinished } from "../src/components/thread/lib/plan";
import { sessionRebuilt, toolCall } from "../src/fixtures/workspace";
import type { TimelineItem, ToolCallItem } from "../src/state/Timeline";

type Overrides = Partial<ToolCallItem>;

const todos = (statuses: ReadonlyArray<string>, overrides: Overrides = {}) =>
  toolCall("TodoWrite", { todos: statuses.map((status, i) => ({ content: `Step ${i + 1}`, status })) }, overrides);

const create = (id: string, subject: string, overrides: Overrides = {}) =>
  toolCall(
    "TaskCreate",
    { subject, description: "…" },
    { output: `Task #${id} created successfully: ${subject}`, ...overrides },
  );

const update = (input: Record<string, unknown>, overrides: Overrides = {}) => toolCall("TaskUpdate", input, overrides);

/** The plan of `turn-1`, which is the turn of all calls that name no other. */
const planOf = (...items: ReadonlyArray<TimelineItem>) =>
  activePlan(items, "turn-1")?.map(({ label, status }) => `${label}: ${status}`) ?? null;

test("a list that is given whole is the plan as it was last given, also once nothing is left to do", () => {
  expect(planOf()).toBeNull();
  const first = todos(["in_progress", "pending"]);
  const second = todos(["completed", "in_progress"]);
  expect(planOf(first)).toEqual(["Step 1: running", "Step 2: pending"]);
  expect(planOf(first, second)).toEqual(["Step 1: done", "Step 2: running"]);
  expect(planOf(first, todos(["pending"], { status: "error" }))).toEqual(["Step 1: running", "Step 2: pending"]);
  expect(planOf(first, second, todos(["completed", "completed"]))).toEqual(["Step 1: done", "Step 2: done"]);
  expect(
    isUnfinished([
      { label: "Read", status: "done" },
      { label: "Write", status: "pending" },
    ]),
  ).toBe(true);
  expect(
    isUnfinished([
      { label: "Read", status: "done" },
      { label: "Write", status: "skipped" },
    ]),
  ).toBe(false);
});

test("Antigravity's steps have ends of their own", () => {
  const steps = ["done", "skipped", "failed", "in_progress"].map((status) => ({ title: status, status }));
  expect(planOf(toolCall("update_steps", { steps }))).toEqual([
    "done: done",
    "skipped: skipped",
    "failed: failed",
    "in_progress: running",
  ]);
});

test("Claude's tasks are added and changed one by one, by its subagents too", () => {
  const tasks = [create("1", "Read"), create("2", "Write"), create("3", "Test")];
  expect(planOf(...tasks)).toEqual(["Read: pending", "Write: pending", "Test: pending"]);
  expect(
    planOf(
      ...tasks,
      update({ taskId: "1", status: "completed" }, { parentToolUseId: "tu-agent" }),
      update({ task_id: "2", status: "in_progress", subject: "Write it all" }),
      update({ taskId: "3", status: "deleted" }),
      update({ taskId: "9", status: "in_progress" }),
    ),
  ).toEqual(["Read: done", "Write it all: running"]);
  // It has no id yet, or never got one.
  expect(planOf(create("1", "Read", { status: "running", output: null }))).toBeNull();
  expect(planOf(create("1", "Read", { status: "error", output: "Task #1 created successfully" }))).toBeNull();
});

test("a subagent's own list is not the plan", () => {
  expect(planOf(todos(["in_progress"], { parentToolUseId: "tu-agent" }))).toBeNull();
});

test("a plan is shown only while the turn that works on it runs", () => {
  const earlier = { turnId: "turn-0" };
  const tasks = [create("1", "Read", earlier), create("2", "Write", earlier)];
  expect(activePlan([todos(["in_progress"])], null)).toBeNull();
  expect(planOf(...tasks)).toBeNull();
  // The next turn goes on with it.
  expect(planOf(...tasks, update({ taskId: "1", status: "in_progress" }))).toEqual(["Read: running", "Write: pending"]);
});

test("a new plan leaves out what an earlier turn has finished, but not what this one has", () => {
  const earlier = { turnId: "turn-0" };
  const finished = [create("1", "Read", earlier), update({ taskId: "1", status: "completed" }, earlier)];
  expect(planOf(...finished, create("2", "Write"))).toEqual(["Write: pending"]);
  expect(planOf(create("1", "Read"), update({ taskId: "1", status: "completed" }), create("2", "Write"))).toEqual([
    "Read: done",
    "Write: pending",
  ]);
});

test("a new session counts its tasks from 1 again", () => {
  const before = [create("1", "Read"), create("2", "Write")];
  expect(planOf(...before, sessionRebuilt(), create("1", "Test"))).toEqual(["Test: pending"]);
  expect(planOf(...before, create("1", "Test"))).toEqual(["Test: pending"]);
});
