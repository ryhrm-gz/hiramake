import { Schema } from "effect";
import { AsyncResult } from "effect/reactivity";
import { Mount, UiSchema, View } from "effect/ui";
import { Html } from "effect/ui/html";
import { checksState, type GitStatus, hasConflicts, type PullRequest, type WorktreePullRequest } from "@hiramake/protocol";
import { GitButtonAction, type GitButtonItem, type GitButtonState } from "@hiramake/protocol/window";
import { WorktreeGitStatus } from "../../services/GitQueries";
import { LivePullRequest, PullRequestMerge } from "../../services/PullRequestQueries";
import {
  availableGitOperations,
  conflictedFiles,
  GIT_OPERATION_LABELS,
  GitOperation,
  nextGitOperation,
  pullRequestOf,
} from "../git/lib/gitOperations";
import { mergeOf } from "../pull-request/lib/pullRequestState";
import { ShowGitButton } from "./lib/windowParts";

const GitButtonMessage = UiSchema.TaggedEnum({ Acted: { action: GitButtonAction } });

export const GitButtonEvents = UiSchema.TaggedEnum({
  PickedOperation: { operation: GitOperation },
  /** Of `mergePullRequest`, with which one is meant. */
  PickedMerge: { merge: PullRequestMerge },
});

const RUNNING_LABELS = {
  commit: "コミット中…",
  commitAndPush: "コミット・プッシュ中…",
  push: "プッシュ中…",
  createPullRequest: "PR を作成中…",
  openPullRequest: "PR を表示中…",
  fixChecks: "CI の失敗を修正中…",
  addressReview: "レビューに対応中…",
  mergePullRequest: "PR をマージ中…",
  mergeFromBase: "取り込み中…",
  mergeIntoBase: "マージ中…",
  resolveConflicts: "競合を解決中…",
  removeWorktree: "削除中…",
} as const satisfies Record<GitOperation, string>;

/** Null while there is nothing git can do in the worktree, and then there is no button. */
export const buildGitButtonState = (options: {
  readonly status: GitStatus | null;
  /** That of the worktree's branch. */
  readonly pullRequest: PullRequest | null;
  readonly running: GitOperation | null;
}): GitButtonState | null => {
  const { status, pullRequest, running } = options;
  if (running !== null) {
    return { main: { value: running, label: RUNNING_LABELS[running], note: null }, running: true, others: [] };
  }
  if (status === null) return null;
  const next = nextGitOperation(status, pullRequest);
  if (next === null) return null;
  return {
    main: itemOf(next, status, pullRequest),
    running: false,
    others: availableGitOperations(status, pullRequest)
      .filter((operation) => operation !== next)
      .map((operation) => itemOf(operation, status, pullRequest)),
  };
};

const itemOf = (operation: GitOperation, status: GitStatus, pullRequest: PullRequest | null): GitButtonItem => ({
  value: operation,
  label: operationLabel(operation, status, pullRequest),
  note: noteOf(operation, status, pullRequest),
});

/** A merge names its base branch, and the pull request that is shown its number. */
const operationLabel = (
  operation: GitOperation,
  { baseBranch }: GitStatus,
  pullRequest: PullRequest | null,
): string => {
  switch (operation) {
    case "openPullRequest":
      return `PR #${pullRequest?.number}`;
    case "mergeFromBase":
      return `${baseBranch} を取り込む`;
    case "mergeIntoBase":
      return `${baseBranch} にマージ`;
    default:
      return GIT_OPERATION_LABELS[operation];
  }
};

/** How much the operation takes, what is waited for, or for a removal, what makes it safe. */
const noteOf = (operation: GitOperation, status: GitStatus, pullRequest: PullRequest | null): string | null => {
  switch (operation) {
    case "push":
      return status.push === null ? null : `↑${status.push.ahead}`;
    case "mergeFromBase":
      return `↓${status.commitsBehindBase}`;
    case "mergeIntoBase":
      return `${status.commitsAheadOfBase} コミット`;
    case "resolveConflicts":
      return hasConflicts(status) ? `${conflictedFiles(status)} 件` : null;
    case "removeWorktree":
      return pullRequest === null ? null : `PR #${pullRequest.number} マージ済み`;
    case "openPullRequest":
      return pullRequest === null ? null : waitingFor(pullRequest);
    case "fixChecks":
      return pullRequest === null ? null : `${countOf(pullRequest, "failed")} 件`;
    case "mergePullRequest":
      return pullRequest === null ? null : `#${pullRequest.number}`;
    case "addressReview":
    case "commit":
    case "commitAndPush":
    case "createPullRequest":
      return null;
  }
};

const countOf = ({ checks }: PullRequest, status: PullRequest["checks"][number]["status"]): number =>
  checks.filter((check) => check.status === status).length;

/** Why the open pull request can't be merged yet, if there is something to wait for. */
const waitingFor = (pullRequest: PullRequest): string | null => {
  if (checksState(pullRequest) === "pending") {
    const total = pullRequest.checks.length - countOf(pullRequest, "skipped");
    return `CI ${total - countOf(pullRequest, "pending")}/${total}`;
  }
  if (pullRequest.autoMerge) return "自動マージ待ち";
  if (pullRequest.isDraft) return "ドラフト";
  return pullRequest.review === "required" ? "レビュー待ち" : null;
};

/** That of the branch git says is checked out. Null also until GitHub has answered, or where it can't. */
const shownPullRequest = (queries: {
  readonly status: AsyncResult.AsyncResult<GitStatus, unknown>;
  readonly pullRequest: AsyncResult.AsyncResult<WorktreePullRequest | null, unknown>;
}): PullRequest | null =>
  AsyncResult.isSuccess(queries.status) && AsyncResult.isSuccess(queries.pullRequest)
    ? pullRequestOf(queries.status.value, queries.pullRequest.value)
    : null;

/**
 * The button in the window's toolbar that does the next thing git can do in the shown worktree, with a menu of the
 * others. It is there only while there is one, or one is on its way. The app draws it (`GitButtonView.swift`).
 */
export const GitButtonNoDeps = Html.component({
  name: "GitButton",
  props: Schema.Struct({
    path: Schema.String,
    connected: Schema.Boolean,
    /** The git operation on its way. */
    running: Schema.NullOr(GitOperation),
  }),
  model: Schema.Null,
  message: GitButtonMessage,
  events: GitButtonEvents,
  queries: {
    status: {
      query: WorktreeGitStatus,
      args: ({ props }) => (props.connected ? { path: props.path } : undefined),
    },
    pullRequest: {
      query: LivePullRequest,
      args: ({ props }) => (props.connected ? { path: props.path } : undefined),
    },
  },
}).make({
  init: () => null,
  update: {
    Acted: ($, { action: { value } }) => {
      const operation = GitOperation.literals.find((item) => item === value);
      if (operation === undefined) return $.model;
      if (operation !== "mergePullRequest") return $.emit(GitButtonEvents.PickedOperation({ operation }));
      const merge = mergeOf(shownPullRequest($.queries));
      return merge === null ? $.model : $.emit(GitButtonEvents.PickedMerge({ merge }));
    },
  },
  view: (h) => {
    const status = AsyncResult.isSuccess(h.queries.status) ? h.queries.status.value : null;
    const pullRequest = shownPullRequest(h.queries);
    const state = buildGitButtonState({ status, pullRequest, running: h.props.running });
    if (state === null) return View.text("");
    return h.div
      .class("hidden")
      .onMount(ShowGitButton({ state }).pipe(Mount.map((action) => GitButtonMessage.Acted({ action }))));
  },
});
