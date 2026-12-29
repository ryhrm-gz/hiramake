import type { StoredEvent, UsageNote } from "@hiramake/protocol";
import { projectMessageEntry } from "../projects/projectMessages";

/** About 15,000 tokens or more: plenty to go on with, and no strain on an agent's context. */
const MAX_HISTORY_CHARS = 60_000;
const MAX_TOOL_INPUT_CHARS = 300;

/** `toWellFormed` for a character cut in half, which would not be valid text for the agent. */
const cut = (text: string, max: number): string => (text.length > max ? `${text.slice(0, max).toWellFormed()}…` : text);

const usageEntry = ({ _tag }: UsageNote): string =>
  _tag === "Reached"
    ? "(hiramake asked you to stop, as little was left of the user's plan)"
    : "(hiramake had you go on after that stop)";

const historyEntry = ({ event }: StoredEvent): string | null => {
  switch (event._tag) {
    case "TurnStarted":
    case "TurnSteered": {
      if (event.report !== undefined) return `Report on "${event.report.title}": ${event.text}`;
      if (event.usage !== undefined) return usageEntry(event.usage);
      if (event.project !== undefined) return projectMessageEntry(event.project, event.text);
      const files = (event.attachments ?? []).map(({ name }) => name);
      return [`User: ${event.text}`, ...(files.length > 0 ? [`(attached: ${files.join(", ")})`] : [])].join("\n");
    }
    case "DelegateStarted":
      return `(handed over to another model: ${event.delegate.title})`;
    // What a subagent said or did is in the answer it gave.
    case "MessageCompleted":
      return event.parentToolUseId === undefined && event.text !== "" ? `Assistant: ${event.text}` : null;
    case "ToolStarted":
      return event.parentToolUseId === undefined
        ? `(used ${event.name}: ${cut(JSON.stringify(event.input) ?? "", MAX_TOOL_INPUT_CHARS)})`
        : null;
    default:
      return null;
  }
};

/**
 * What the log has of a thread's conversation, for an agent whose own session is gone: the messages of both
 * sides and the tools used, without their output. The oldest are left out when it gets long. Null before
 * anything was said.
 */
export const sessionHistory = (events: ReadonlyArray<StoredEvent>): string | null => {
  const entries = events.map(historyEntry).filter((entry) => entry !== null);
  const kept: Array<string> = [];
  let room = MAX_HISTORY_CHARS;
  for (let i = entries.length - 1; i >= 0 && room > 0; i--) {
    const entry = cut(entries[i]!, room);
    kept.unshift(entry);
    room -= entry.length;
  }
  if (kept.length === 0) return null;
  return [
    "<conversation_history>",
    "Your session of this conversation was lost, and this is what was recorded of it. Tool output is not included," +
      " and files may have changed since. The user sees the conversation as continuing: go on from it.",
    ...(kept.length < entries.length ? ["(earlier messages left out)"] : []),
    ...kept,
    "</conversation_history>",
  ].join("\n\n");
};
