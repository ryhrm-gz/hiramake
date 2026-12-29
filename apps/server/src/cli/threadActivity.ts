import { Predicate } from "effect";
import type { AppEvent } from "@hiramake/protocol";
import type { CliActivity, CliStep } from "@hiramake/protocol/cli";

/** The most steps to tell of. What was done before them is only counted. */
const MAX_STEPS = 50;
const MAX_TARGET_CHARS = 200;

/** What the agents call that which a tool works on, what says the most of it first. */
const TARGETS = [
  ...["command", "CommandLine"],
  ...["file_path", "notebook_path", "path", "Path", "AbsolutePath", "TargetFile"],
  ...["pattern", "query", "Query", "url", "Url", "skill", "description"],
];

const targetOf = (input: unknown): string | null => {
  if (!Predicate.isObject(input)) return null;
  const found = TARGETS.map((name) => input[name]).find((value) => Predicate.isString(value) && value.trim() !== "");
  if (!Predicate.isString(found)) return null;
  const line = found.trim().replace(/\s+/g, " ");
  return line.length <= MAX_TARGET_CHARS ? line : `${line.slice(0, MAX_TARGET_CHARS).toWellFormed()}…`;
};

/**
 * The tools that a thread's agent used in its last turn, without those of its subagents. A turn that only goes on with
 * what a delegate reports, or that the server says of the user's plan, is still part of the one before.
 */
export const activityOf = (events: ReadonlyArray<{ readonly at: string; readonly event: AppEvent }>): CliActivity => {
  const start = events.findLastIndex(
    ({ event }) => event._tag === "TurnStarted" && event.report === undefined && event.usage === undefined,
  );
  const steps = new Map<string, CliStep>();
  const become = (toolUseId: string, status: CliStep["status"]) => {
    const step = steps.get(toolUseId);
    if (step !== undefined) steps.set(toolUseId, { ...step, status });
  };
  for (const { at, event } of events.slice(Math.max(start, 0))) {
    switch (event._tag) {
      case "ToolStarted":
        if (event.parentToolUseId !== undefined) break;
        steps.set(event.toolUseId, { tool: event.name, target: targetOf(event.input), status: "running", at });
        break;
      case "SubagentResumed":
        become(event.toolUseId, "running");
        break;
      case "ToolCompleted":
        become(event.toolUseId, event.isError ? "failed" : "completed");
        break;
      case "TurnCompleted":
      case "ThreadStopped":
        for (const [toolUseId, { status }] of steps) if (status === "running") become(toolUseId, "interrupted");
        break;
    }
  }
  const all = [...steps.values()];
  return { steps: all.slice(-MAX_STEPS), omitted: Math.max(0, all.length - MAX_STEPS) };
};
