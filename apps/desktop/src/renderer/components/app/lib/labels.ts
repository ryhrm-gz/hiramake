import { basenameOf, type WorktreeEntry, worktreeLabel } from "../../../state/WorkspaceState"

export const approvalsLabel = (count: number) => `${count} approval${count > 1 ? "s" : ""}`

/** `project · branch`, the heading a worktree's panels show. */
export const worktreeTitle = (entry: WorktreeEntry): string =>
  `${basenameOf(entry.projectCwd)} · ${worktreeLabel(entry)}`
