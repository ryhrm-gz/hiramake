/** Lines added and deleted in all of `parts`. Git has no number for a binary file. */
export const lineTotals = (
  parts: ReadonlyArray<{ readonly additions: number | null; readonly deletions: number | null }>,
) => ({
  additions: parts.reduce((sum, { additions }) => sum + (additions ?? 0), 0),
  deletions: parts.reduce((sum, { deletions }) => sum + (deletions ?? 0), 0),
});
