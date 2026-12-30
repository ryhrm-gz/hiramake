import { expect, test } from "bun:test";
import { ownItems, subagentItems, subagentSteps } from "../src/components/thread/lib/subagents";
import {
  assistantMessage,
  at,
  FIXTURE_CWD,
  subagentTurn,
  thinking,
  toolCall,
  userMessage,
} from "../src/fixtures/workspace";

const agent = (toolUseId: string, overrides: Parameters<typeof toolCall>[2] = {}) =>
  toolCall("Agent", { description: toolUseId, prompt: `Do ${toolUseId}` }, { toolUseId, ...overrides });

test("what a subagent does right now is told while it is at work", () => {
  expect(subagentSteps(subagentTurn(), FIXTURE_CWD)).toEqual({
    "agent-draws": "Reading apps/web/src/state/WorkspaceState.ts",
    "agent-state": "Thinking",
  });
  expect(subagentSteps([agent("a", { status: "running" })], FIXTURE_CWD)).toEqual({});
});

test("what a subagent does is in its own thread, after what the agent asked of it", () => {
  const nested = agent("nested", { parentToolUseId: "a" });
  const steps = [thinking("Hm", { parentToolUseId: "a" }), nested, assistantMessage("Found", { parentToolUseId: "a" })];
  const call = agent("a", { output: "Found", startedAt: at(4) });
  const other = thinking("Other", { parentToolUseId: "nested" });
  const items = [userMessage("go"), call, ...steps, other];
  expect(ownItems(items)).toEqual([items[0]!, call]);
  expect(subagentItems(items, "a")).toEqual([
    expect.objectContaining({ _tag: "UserMessage", text: "Do a", delegated: true, at: at(4) }),
    ...steps,
  ]);
  expect(subagentItems(items, "gone")).toBeNull();
});

test("a subagent's answer stands in for what its agent does not tell of it, and says why it failed", () => {
  const ending = (overrides: Parameters<typeof toolCall>[2]) => subagentItems([agent("a", overrides)], "a")!.slice(1);
  expect(ending({ output: "Found" })).toMatchObject([{ _tag: "AssistantMessage", text: "Found" }]);
  expect(ending({ output: "Start", cut: { seq: 1, tail: "End", omittedChars: 9 } })).toMatchObject([
    { text: "Start\n\n… (9 chars omitted) …\n\nEnd" },
  ]);
  expect(ending({ output: "No access", status: "error" })).toMatchObject([
    { _tag: "ErrorNotice", message: "No access" },
  ]);
  expect(ending({ status: "running" })).toEqual([]);
});
