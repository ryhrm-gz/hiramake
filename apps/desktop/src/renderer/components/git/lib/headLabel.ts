import type { GitStatus } from "@ade/protocol"

/** What a worktree has checked out: its branch, or the commit of a detached HEAD. */
export const headLabel = ({ branch, detached, headOid }: GitStatus): string =>
  detached ? `HEAD ${headOid !== null ? headOid.slice(0, 7) : "(detached)"}` : (branch ?? "HEAD")
