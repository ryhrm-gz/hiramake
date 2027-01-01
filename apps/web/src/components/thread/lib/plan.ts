import type { TodoStatus } from "../../../parsers/ToolCallParser";
import type { TimelineItem } from "../../../state/Timeline";
import { parsedToolCall } from "./activity";

export interface PlanStep {
  readonly label: string;
  readonly status: TodoStatus;
}

const isOpen = ({ status }: PlanStep): boolean => status === "pending" || status === "running";

/** Whether a step of the plan is left to do. */
export const isUnfinished = (plan: ReadonlyArray<PlanStep>): boolean => plan.some(isOpen);

/** What Claude Code answers to a `TaskCreate`. Only this has the id that the task is updated by. */
const CREATED_TASK = /^Task #(\S+) created successfully/;

/**
 * The plan that the running turn works on, in the agent's own steps, also once none of them is left to do; null without
 * one. A plan from an earlier turn is only that of this one if the agent goes on with it.
 *
 * `TodoWrite`, Antigravity's `update_steps` and Grok's `todo_write` give the whole list each time. Claude's tasks are
 * added and changed one by one, in a list that its subagents share.
 */
export const activePlan = (
  items: ReadonlyArray<TimelineItem>,
  activeTurnId: string | null,
): ReadonlyArray<PlanStep> | null => {
  if (activeTurnId === null) return null;
  const steps = new Map<string, PlanStep>();
  /** The turn that last changed the plan. */
  let turnId: string | null = null;
  for (const item of items) {
    // The agent's new session has no tasks, and counts them from 1 again.
    if (item._tag === "SessionRebuilt") steps.clear();
    if (item._tag !== "ToolCall" || item.status === "error") continue;
    const parsed = parsedToolCall(item);
    switch (parsed._tag) {
      case "Todo":
        // A subagent's list is its own.
        if (item.parentToolUseId !== null) continue;
        steps.clear();
        parsed.items.forEach((step, index) => steps.set(String(index), step));
        break;
      case "TaskCreate": {
        const taskId = CREATED_TASK.exec(item.output ?? "")?.[1];
        if (taskId === undefined) continue;
        // What an earlier turn has finished is no part of a new plan.
        const finished = turnId !== item.turnId && !isUnfinished([...steps.values()]);
        if (finished || steps.has(taskId)) steps.clear();
        steps.set(taskId, { label: parsed.subject, status: "pending" });
        break;
      }
      case "TaskUpdate": {
        const step = steps.get(parsed.taskId);
        if (step === undefined) continue;
        if (parsed.status === "deleted") steps.delete(parsed.taskId);
        else {
          steps.set(parsed.taskId, { label: parsed.subject ?? step.label, status: parsed.status ?? step.status });
        }
        break;
      }
      default:
        continue;
    }
    turnId = item.turnId;
  }
  const plan = [...steps.values()];
  return turnId === activeTurnId && plan.length > 0 ? plan : null;
};
