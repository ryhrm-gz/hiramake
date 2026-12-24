import { Schema } from "effect";
import { AsyncResult } from "effect/reactivity";
import { Mount, UiSchema, View } from "effect/ui";
import { Html } from "effect/ui/html";
import { type GitStatus, hasConflicts, type MergedPullRequest } from "@hiramake/protocol";
import { GitButtonAction, type GitButtonItem, type GitButtonState } from "@hiramake/protocol/window";
import { WorktreeGitStatus, WorktreeMergedPullRequest } from "../../services/GitQueries";
import {
  availableGitOperations,
  conflictedFiles,
  GIT_OPERATION_LABELS,
  GitOperation,
  nextGitOperation,
} from "../git/lib/gitOperations";
import { ShowGitButton } from "./lib/windowParts";

const GitButtonMessage = UiSchema.TaggedEnum({ Acted: { action: GitButtonAction } });

export const GitButtonEvents = UiSchema.TaggedEnum({ PickedOperation: { operation: GitOperation } });

const RUNNING_LABELS = {
  commit: "コミット中…",
  commitAndPush: "コミットとプッシュ中…",
  push: "プッシュ中…",
  createPullRequest: "PR を作成中…",
  mergeFromBase: "取り込み中…",
  mergeIntoBase: "マージ中…",
  resolveConflicts: "競合を解決中…",
  removeWorktree: "削除中…",
} as const satisfies Record<GitOperation, string>;

/** Null while there is nothing git can do in the worktree, and then there is no button. */
export const buildGitButtonState = (options: {
  readonly status: GitStatus | null;
  /** The merged one that has the worktree's branch. */
  readonly pullRequest: MergedPullRequest | null;
  readonly connected: boolean;
  readonly running: GitOperation | null;
}): GitButtonState | null => {
  const { status, pullRequest, connected, running } = options;
  if (running !== null) {
    return { main: { value: running, label: RUNNING_LABELS[running], note: null }, running: true, others: [] };
  }
  if (!connected || status === null) return null;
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

const itemOf = (operation: GitOperation, status: GitStatus, pullRequest: MergedPullRequest | null): GitButtonItem => ({
  value: operation,
  label: operationLabel(operation, status),
  note: noteOf(operation, status, pullRequest),
});

/** A merge names its base branch. */
const operationLabel = (operation: GitOperation, { baseBranch }: GitStatus): string => {
  switch (operation) {
    case "mergeFromBase":
      return `${baseBranch} を取り込む`;
    case "mergeIntoBase":
      return `${baseBranch} にマージ`;
    default:
      return GIT_OPERATION_LABELS[operation];
  }
};

/** How much the operation takes, or for a removal, what makes it safe. */
const noteOf = (operation: GitOperation, status: GitStatus, pullRequest: MergedPullRequest | null): string | null => {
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
    case "commit":
    case "commitAndPush":
    case "createPullRequest":
      return null;
  }
};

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
      query: WorktreeMergedPullRequest,
      args: ({ props }) => (props.connected ? { path: props.path } : undefined),
    },
  },
}).make({
  init: () => null,
  update: {
    Acted: ($, { action: { value } }) => {
      const operation = GitOperation.literals.find((item) => item === value);
      return operation === undefined ? $.model : $.emit(GitButtonEvents.PickedOperation({ operation }));
    },
  },
  view: (h) => {
    const { connected, running } = h.props;
    const status = AsyncResult.isSuccess(h.queries.status) ? h.queries.status.value : null;
    // Until GitHub has answered, or where it can't, nothing is known to be merged.
    const pullRequest = AsyncResult.isSuccess(h.queries.pullRequest) ? h.queries.pullRequest.value : null;
    const state = buildGitButtonState({ status, pullRequest, connected, running });
    if (state === null) return View.text("");
    return h.div
      .class("hidden")
      .onMount(ShowGitButton({ state }).pipe(Mount.map((action) => GitButtonMessage.Acted({ action }))));
  },
});
