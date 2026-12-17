import type { GitStatus } from "@ade/protocol"

/** What a commit would take: only the staged files when there are any, otherwise every changed one. */
export interface CommitScope {
  readonly staged: boolean
  readonly files: number
}

export const hasConflicts = (status: GitStatus): boolean => status.files.some((file) => file.unstaged === "conflicted")

/** What can be committed, or null when there is nothing or a conflict has to be resolved first. */
export const commitScope = (status: GitStatus): CommitScope | null => {
  if (status.totalFiles === 0 || hasConflicts(status)) return null
  const staged = status.files.filter((file) => file.staged !== null).length
  return staged > 0 ? { staged: true, files: staged } : { staged: false, files: status.totalFiles }
}

/** How many commits a push would send. None while the remote has commits to take in first, as it would refuse. */
export const commitsToPush = ({ push }: GitStatus): number => push === null || push.behind > 0 ? 0 : push.ahead

/** The base branch and how many commits a merge would bring it; null where the branch has no base to merge into. */
export const mergeTarget = (
  { branch, baseBranch, commitsAheadOfBase }: GitStatus,
): { readonly baseBranch: string; readonly commits: number } | null =>
  branch === null || baseBranch === null ? null : { baseBranch, commits: commitsAheadOfBase }
