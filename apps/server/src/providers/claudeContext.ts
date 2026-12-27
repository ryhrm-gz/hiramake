import type { SDKControlGetContextUsageResponse } from "@anthropic-ai/claude-agent-sdk";
import type { ContextUsage } from "@hiramake/protocol";

type Category = SDKControlGetContextUsageResponse["categories"][number];

const memoryCategories: ReadonlySet<Category["id"]> = new Set(["memory_files", "skills"]);

/** What Claude Code's `/context` tells, in as few parts as say something to the user. */
export const claudeContextUsage = (answer: SDKControlGetContextUsageResponse): ContextUsage => {
  const { autoCompactThreshold, isAutoCompactEnabled, messageBreakdown, totalTokens } = answer;
  // The rest is what is still free, what is kept free, and tools that are only loaded when they are needed.
  const used = answer.categories.filter(({ kind }) => kind === "used");
  const sum = (categories: ReadonlyArray<Category>) => categories.reduce((total, { tokens }) => total + tokens, 0);
  const messages = sum(used.filter(({ id }) => id === "messages"));
  const memory = sum(used.filter(({ id }) => memoryCategories.has(id)));
  const tools = Math.round(messages * toolShare(messageBreakdown));
  return {
    usedTokens: totalTokens,
    maxTokens: isAutoCompactEnabled && autoCompactThreshold !== undefined ? autoCompactThreshold : answer.rawMaxTokens,
    autoCompact: isAutoCompactEnabled,
    parts: { tools, conversation: messages - tools, system: sum(used) - messages - memory, memory },
  };
};

/** How much of the messages is of tools. The breakdown is an estimate of its own, so only its proportions count. */
const toolShare = (breakdown: SDKControlGetContextUsageResponse["messageBreakdown"]): number => {
  if (breakdown === undefined) return 0;
  const tools = breakdown.toolCallTokens + breakdown.toolResultTokens;
  const all =
    tools +
    breakdown.attachmentTokens +
    breakdown.assistantMessageTokens +
    breakdown.userMessageTokens +
    breakdown.redirectedContextTokens +
    breakdown.unattributedTokens;
  return all === 0 ? 0 : tools / all;
};
