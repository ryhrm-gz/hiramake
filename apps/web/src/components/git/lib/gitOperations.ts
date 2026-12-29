import { Schema } from "effect";
import { type Language } from "@hiramake/i18n";
import {
  canRunGitAction,
  checksState,
  GitAction,
  type GitStatus,
  hasConflicts,
  type PullRequest,
  type WorktreePullRequest,
} from "@hiramake/protocol";
import type { WorktreeStanding } from "@hiramake/protocol/window";
import { currentLanguage, t } from "../../../services/AppLanguage";

/**
 * What the toolbar's button does with git: what an agent carries out, and what needs none: a push, the merges, the
 * removal of a worktree that is done with, and showing the pull request. In the order the menu lists them.
 */
export const GitOperation = Schema.Literals([
  "commit",
  "commitAndPush",
  "push",
  "createPullRequest",
  "openPullRequest",
  "fixChecks",
  "addressReview",
  "mergePullRequest",
  "mergeFromBase",
  "mergeIntoBase",
  "resolveConflicts",
  "removeWorktree",
]);
export type GitOperation = typeof GitOperation.Type;

/** Whether an agent carries it out. */
export const isGitAction: (operation: GitOperation) => operation is GitAction = Schema.is(GitAction);

export const gitOperationLabel = (operation: GitOperation, language: Language = currentLanguage()): string => {
  const tr = t(language);
  switch (operation) {
    case "commit":
      return tr("gitOp.commit");
    case "commitAndPush":
      return tr("gitOp.commitAndPush");
    case "push":
      return tr("gitOp.push");
    case "createPullRequest":
      return tr("gitOp.createPullRequest");
    case "openPullRequest":
      return tr("gitOp.openPullRequest");
    case "fixChecks":
      return tr("gitOp.fixChecks");
    case "addressReview":
      return tr("gitOp.addressReview");
    case "mergePullRequest":
      return tr("gitOp.mergePullRequest");
    case "mergeFromBase":
      return tr("gitOp.mergeFromBase");
    case "mergeIntoBase":
      return tr("gitOp.mergeIntoBase");
    case "resolveConflicts":
      return tr("gitOp.resolveConflicts");
    case "removeWorktree":
      return tr("gitOp.removeWorktree");
  }
};

/** What is said while it is under way. */
export const runningOperationLabel = (operation: GitOperation, language: Language = currentLanguage()): string => {
  const tr = t(language);
  switch (operation) {
    case "commit":
      return tr("gitOp.runningCommit");
    case "commitAndPush":
      return tr("gitOp.runningCommitAndPush");
    case "push":
      return tr("gitOp.runningPush");
    case "createPullRequest":
      return tr("gitOp.runningCreatePullRequest");
    case "openPullRequest":
      return tr("gitOp.runningOpenPullRequest");
    case "fixChecks":
      return tr("gitOp.runningFixChecks");
    case "addressReview":
      return tr("gitOp.runningAddressReview");
    case "mergePullRequest":
      return tr("gitOp.runningMergePullRequest");
    case "mergeFromBase":
      return tr("gitOp.runningMergeFromBase");
    case "mergeIntoBase":
      return tr("gitOp.runningMergeIntoBase");
    case "resolveConflicts":
      return tr("gitOp.runningResolveConflicts");
    case "removeWorktree":
      return tr("gitOp.runningRemoveWorktree");
  }
};

export const conflictedFiles = (status: GitStatus): number =>
  status.files.filter((file) => file.unstaged === "conflicted").length;

/** The pull request that is known, unless it was read before another branch was checked out. */
export const pullRequestOf = (status: GitStatus, known: WorktreePullRequest | null): PullRequest | null =>
  known?.pullRequest?.branch === status.branch ? known.pullRequest : null;

/** Whether the merged pull request has all there is in a worktree with this status, so that nothing is lost with it. */
const isMerged = (status: GitStatus, pullRequest: PullRequest | null): boolean =>
  pullRequest?.state === "merged" &&
  pullRequest.ofWorktree &&
  pullRequest.localOid === status.headOid &&
  status.totalFiles === 0;

/** Whether there is something to do for `operation` in a worktree with this status and pull request. */
export const canRunGitOperation = (
  status: GitStatus,
  pullRequest: PullRequest | null,
  operation: GitOperation,
): boolean => {
  const { branch, baseBranch, commitsAheadOfBase, commitsBehindBase, push } = status;
  const merged = isMerged(status, pullRequest);
  // After a squash the commits still look as if they were to be pushed and merged. The worktree can only go, or go on
  // from what is new in the base branch.
  if (merged && operation !== "removeWorktree" && operation !== "mergeFromBase") return false;
  const isOpen = pullRequest?.state === "open";
  switch (operation) {
    case "removeWorktree":
      return merged;
    case "push":
      // The remote would refuse it while it has commits to take in first.
      return branch !== null && push !== null && push.ahead > 0 && push.behind === 0;
    case "openPullRequest":
      return isOpen;
    case "mergePullRequest":
      // What is not pushed would be left behind.
      return isOpen && !pullRequest.isDraft && pullRequest.mergeState === "ready" && (push?.ahead ?? 0) === 0;
    case "mergeFromBase":
      return branch !== null && baseBranch !== null && commitsBehindBase > 0 && !hasConflicts(status);
    case "mergeIntoBase":
      // With a pull request the branch goes into the base branch by that.
      return !isOpen && branch !== null && baseBranch !== null && commitsAheadOfBase > 0 && !hasConflicts(status);
    default:
      return canRunGitAction(status, pullRequest, operation);
  }
};

/** The operations there is something to do for in a worktree with this status and pull request. */
export const availableGitOperations = (
  status: GitStatus,
  pullRequest: PullRequest | null,
): ReadonlyArray<GitOperation> =>
  GitOperation.literals.filter((operation) => canRunGitOperation(status, pullRequest, operation));

/** What the open pull request needs next. Showing it is always possible, as while the user can only wait. */
const pullRequestSteps = (pullRequest: PullRequest): ReadonlyArray<GitOperation> => {
  const checks = checksState(pullRequest);
  return [
    ...(pullRequest.mergeState === "conflicts" ? ["resolveConflicts" as const] : []),
    "fixChecks",
    ...(pullRequest.review === "changesRequested" ? ["addressReview" as const] : []),
    ...(checks === "pending" || pullRequest.autoMerge ? [] : ["mergePullRequest" as const]),
    ...(pullRequest.mergeState === "behind" && !pullRequest.autoMerge ? ["mergeFromBase" as const] : []),
    "openPullRequest",
  ];
};

/** What comes next, the first of these that can be done. While none can, neither can the rest. */
const stepsOf = (pullRequest: PullRequest | null): ReadonlyArray<GitOperation> => [
  "removeWorktree",
  "commitAndPush",
  "commit",
  "push",
  ...(pullRequest?.state === "open" ? pullRequestSteps(pullRequest) : []),
  "mergeIntoBase",
  "mergeFromBase",
];

/** The operation to offer first: with conflicts there is nothing else to do before they are resolved. */
export const nextGitOperation = (status: GitStatus, pullRequest: PullRequest | null): GitOperation | null =>
  hasConflicts(status)
    ? "resolveConflicts"
    : (stepsOf(pullRequest).find((operation) => canRunGitOperation(status, pullRequest, operation)) ?? null);

/** What the worktree's row says of how far the work in it has come; null while there is nothing for the user to do. */
export const standingOf = (status: GitStatus, pullRequest: PullRequest | null): WorktreeStanding | null => {
  if (canRunGitOperation(status, pullRequest, "removeWorktree")) return "removable";
  const open = pullRequest?.state === "open" ? pullRequest : null;
  if (hasConflicts(status) || open?.mergeState === "conflicts") return "conflicts";
  if (open === null) return null;
  if (open.review === "changesRequested") return "changesRequested";
  // The button offers the merge also after a check that is not required has failed, but that is no reason to call for it.
  const mergeable = nextGitOperation(status, open) === "mergePullRequest" && checksState(open) !== "failed";
  return mergeable ? "mergeable" : null;
};
