import { expect, test } from "bun:test";
import { claudeContextUsage } from "../src/providers/claudeContext";

type Answer = Parameters<typeof claudeContextUsage>[0];

/** As Claude Code answers, without what is not read. */
const answer = (given: Partial<Answer> = {}) =>
  ({
    categories: [
      { id: "system_prompt", name: "System prompt", tokens: 400, color: "", kind: "used" },
      { id: "system_tools", name: "System tools", tokens: 1600, color: "", kind: "used" },
      { id: "system_tools_deferred", name: "System tools", tokens: 9000, color: "", kind: "deferred" },
      { id: "memory_files", name: "Memory files", tokens: 300, color: "", kind: "used" },
      { id: "skills", name: "Skills", tokens: 700, color: "", kind: "used" },
      { id: "messages", name: "Messages", tokens: 8000, color: "", kind: "used" },
      { id: "autocompact_buffer", name: "Buffer", tokens: 33_000, color: "", kind: "buffer" },
      { id: "free_space", name: "Free space", tokens: 156_000, color: "", kind: "free" },
    ],
    totalTokens: 11_000,
    rawMaxTokens: 200_000,
    autoCompactThreshold: 167_000,
    isAutoCompactEnabled: true,
    messageBreakdown: {
      toolCallTokens: 1000,
      toolResultTokens: 2000,
      attachmentTokens: 0,
      assistantMessageTokens: 500,
      userMessageTokens: 400,
      redirectedContextTokens: 0,
      unattributedTokens: 100,
      toolCallsByType: [],
      attachmentsByType: [],
    },
    ...given,
  }) as Answer;

test("what is used is told in parts, which add up to all of it", () => {
  const { parts, ...usage } = claudeContextUsage(answer());
  expect(usage).toEqual({ usedTokens: 11_000, maxTokens: 167_000, autoCompact: true });
  // Three quarters of the messages are of tools.
  expect(parts).toEqual({ tools: 6000, conversation: 2000, system: 2000, memory: 1000 });
});

test("without a compaction to come, the limit is what the model takes", () => {
  expect(claudeContextUsage(answer({ isAutoCompactEnabled: false }))).toMatchObject({
    maxTokens: 200_000,
    autoCompact: false,
  });
});

test("without a breakdown, the messages are all conversation", () => {
  const { messageBreakdown: _, ...rest } = answer();
  expect(claudeContextUsage(rest as Answer).parts).toMatchObject({ tools: 0, conversation: 8000 });
});
