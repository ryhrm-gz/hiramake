import { basenameOf, type WorktreeEntry, worktreeLabel } from "../../../state/WorkspaceState";

export const approvalsLabel = (count: number) => `承認待ち ${count}`;

/** `project · branch`, the heading a worktree's panels show. */
export const worktreeTitle = (entry: WorktreeEntry): string =>
  `${basenameOf(entry.projectCwd)} · ${worktreeLabel(entry)}`;
