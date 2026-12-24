import { Schema } from "effect";
import {
  canRunGitAction,
  GitAction,
  GitActions,
  type GitStatus,
  hasConflicts,
  type MergedPullRequest,
} from "@hiramake/protocol";

/**
 * What the toolbar's button does with git: what an agent carries out, and a push, the merges and the removal of a
 * worktree that is done with, which need none.
 */
export const GitOperation = Schema.Literals([
  ...GitActions,
  "push",
  "mergeFromBase",
  "mergeIntoBase",
  "removeWorktree",
]);
export type GitOperation = typeof GitOperation.Type;

/** Whether an agent carries it out. */
export const isGitAction: (operation: GitOperation) => operation is GitAction = Schema.is(GitAction);

export const GIT_OPERATION_LABELS = {
  commit: "コミット",
  commitAndPush: "コミットしてプッシュ",
  push: "プッシュ",
  createPullRequest: "PR を作成",
  mergeFromBase: "取り込む",
  mergeIntoBase: "マージ",
  resolveConflicts: "競合を解決",
  removeWorktree: "削除",
} as const satisfies Record<GitOperation, string>;

export const conflictedFiles = (status: GitStatus): number =>
  status.files.filter((file) => file.unstaged === "conflicted").length;

/** Whether the merged pull request has all there is in a worktree with this status, so that nothing is lost with it. */
const isMerged = (status: GitStatus, pullRequest: MergedPullRequest | null): boolean =>
  pullRequest !== null && pullRequest.headOid === status.headOid && status.totalFiles === 0;

/** Whether there is something to do for `operation` in a worktree with this status and merged pull request. */
export const canRunGitOperation = (
  status: GitStatus,
  pullRequest: MergedPullRequest | null,
  operation: GitOperation,
): boolean => {
  const { branch, baseBranch, commitsAheadOfBase, commitsBehindBase, push } = status;
  const merged = isMerged(status, pullRequest);
  // After a squash the commits still look as if they were to be pushed and merged. The worktree can only go, or go on
  // from what is new in the base branch.
  if (merged && operation !== "removeWorktree" && operation !== "mergeFromBase") return false;
  switch (operation) {
    case "removeWorktree":
      return merged;
    case "push":
      // The remote would refuse it while it has commits to take in first.
      return branch !== null && push !== null && push.ahead > 0 && push.behind === 0;
    case "mergeFromBase":
      return branch !== null && baseBranch !== null && commitsBehindBase > 0 && !hasConflicts(status);
    case "mergeIntoBase":
      return branch !== null && baseBranch !== null && commitsAheadOfBase > 0 && !hasConflicts(status);
    default:
      return canRunGitAction(status, operation);
  }
};

/** In the order the menu lists them. */
const LISTED: ReadonlyArray<GitOperation> = [
  "commit",
  "commitAndPush",
  "push",
  "createPullRequest",
  "mergeFromBase",
  "mergeIntoBase",
  "resolveConflicts",
  "removeWorktree",
];

/** The operations there is something to do for in a worktree with this status and merged pull request. */
export const availableGitOperations = (
  status: GitStatus,
  pullRequest: MergedPullRequest | null,
): ReadonlyArray<GitOperation> => LISTED.filter((operation) => canRunGitOperation(status, pullRequest, operation));

/** What comes next, the first of these that can be done. While none can, neither can the rest. */
const STEPS: ReadonlyArray<GitOperation> = [
  "removeWorktree",
  "commitAndPush",
  "commit",
  "push",
  "mergeIntoBase",
  "mergeFromBase",
];

/** The operation to offer first: with conflicts there is nothing else to do before they are resolved. */
export const nextGitOperation = (status: GitStatus, pullRequest: MergedPullRequest | null): GitOperation | null =>
  hasConflicts(status)
    ? "resolveConflicts"
    : (STEPS.find((operation) => canRunGitOperation(status, pullRequest, operation)) ?? null);
