/** A number of tokens as `950`, `24k` or `1.2M`. The app has the same (`ContextUsage.tokenText`). */
export const formatTokens = (tokens: number): string => {
  if (tokens < 1000) return `${tokens}`;
  const thousands = Math.round(tokens / 1000);
  return thousands < 1000 ? `${thousands}k` : `${(tokens / 1_000_000).toFixed(1).replace(/\.0$/, "")}M`;
};
