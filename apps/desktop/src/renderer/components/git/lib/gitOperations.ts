import { Schema } from "effect"
import { canRunGitAction, GitActions, type GitStatus, hasConflicts } from "@hiramake/protocol"

/** What the branch menu does with git: what an agent carries out, and a push and a merge, which need none. */
export const GitOperation = Schema.Literals([...GitActions, "push", "mergeIntoBase"])
export type GitOperation = typeof GitOperation.Type

export const GIT_OPERATION_LABELS = {
  commit: "コミット",
  commitAndPush: "コミットしてプッシュ",
  push: "プッシュ",
  createPullRequest: "PR を作成",
  mergeIntoBase: "マージ",
  resolveConflicts: "競合を解決",
} as const satisfies Record<GitOperation, string>

export const conflictedFiles = (status: GitStatus): number =>
  status.files.filter((file) => file.unstaged === "conflicted").length

/** Whether there is something to do for `operation` in a worktree with this status. */
export const canRunGitOperation = (status: GitStatus, operation: GitOperation): boolean => {
  const { branch, baseBranch, commitsAheadOfBase, push } = status
  switch (operation) {
    case "push":
      // The remote would refuse it while it has commits to take in first.
      return branch !== null && push !== null && push.ahead > 0 && push.behind === 0
    case "mergeIntoBase":
      return branch !== null && baseBranch !== null && commitsAheadOfBase > 0 && !hasConflicts(status)
    default:
      return canRunGitAction(status, operation)
  }
}

/**
 * The operations a worktree's menu has, whether or not there is anything to do for them. Only a branch with a base
 * branch can be merged or become a pull request, or conflict with that one before either. Conflicts that are there come
 * first.
 */
export const gitOperationsFor = (status: GitStatus | null): ReadonlyArray<GitOperation> => {
  const conflicted = status !== null && hasConflicts(status)
  return [
    ...(conflicted ? ["resolveConflicts" as const] : []),
    "commit",
    "commitAndPush",
    "push",
    ...(status !== null && status.branch !== null && status.baseBranch !== null
      ? ["createPullRequest" as const, "mergeIntoBase" as const, ...(conflicted ? [] : ["resolveConflicts" as const])]
      : []),
  ]
}
