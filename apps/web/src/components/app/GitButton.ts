import { Schema } from "effect";
import { AsyncResult } from "effect/reactivity";
import { Mount, UiSchema, View } from "effect/ui";
import { Html } from "effect/ui/html";
import { type Language } from "@hiramake/i18n";
import { checksState, type GitStatus, hasConflicts, type PullRequest, type WorktreePullRequest } from "@hiramake/protocol";
import { GitButtonAction, type GitButtonItem, type GitButtonState } from "@hiramake/protocol/window";
import { AppLocale, currentLanguage, t } from "../../services/AppLanguage";
import { WorktreeGitStatus } from "../../services/GitQueries";
import { LivePullRequest, PullRequestMerge } from "../../services/PullRequestQueries";
import {
  availableGitOperations,
  conflictedFiles,
  GitOperation,
  gitOperationLabel,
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

const runningOperationLabel = (operation: GitOperation, language: Language): string => {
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

/** Null while there is nothing git can do in the worktree, and then there is no button. */
export const buildGitButtonState = (options: {
  readonly status: GitStatus | null;
  /** That of the worktree's branch. */
  readonly pullRequest: PullRequest | null;
  readonly running: GitOperation | null;
  readonly language?: Language | undefined;
}): GitButtonState | null => {
  const { status, pullRequest, running } = options;
  const language = options.language ?? currentLanguage();
  if (running !== null) {
    return {
      main: { value: running, label: runningOperationLabel(running, language), note: null },
      running: true,
      others: [],
    };
  }
  if (status === null) return null;
  const next = nextGitOperation(status, pullRequest);
  if (next === null) return null;
  return {
    main: itemOf(next, status, pullRequest, language),
    running: false,
    others: availableGitOperations(status, pullRequest)
      .filter((operation) => operation !== next)
      .map((operation) => itemOf(operation, status, pullRequest, language)),
  };
};

const itemOf = (
  operation: GitOperation,
  status: GitStatus,
  pullRequest: PullRequest | null,
  language: Language,
): GitButtonItem => ({
  value: operation,
  label: operationLabel(operation, status, pullRequest, language),
  note: noteOf(operation, status, pullRequest, language),
});

/** A merge names its base branch, and the pull request that is shown its number. */
const operationLabel = (
  operation: GitOperation,
  { baseBranch }: GitStatus,
  pullRequest: PullRequest | null,
  language: Language,
): string => {
  const tr = t(language);
  switch (operation) {
    case "openPullRequest":
      return `PR #${pullRequest?.number}`;
    case "mergeFromBase":
      return tr("gitOp.pullBase", { baseBranch: baseBranch ?? "" });
    case "mergeIntoBase":
      return tr("gitOp.mergeIntoBaseNamed", { baseBranch: baseBranch ?? "" });
    default:
      return gitOperationLabel(operation, language);
  }
};

/** How much the operation takes, what is waited for, or for a removal, what makes it safe. */
const noteOf = (
  operation: GitOperation,
  status: GitStatus,
  pullRequest: PullRequest | null,
  language: Language,
): string | null => {
  const tr = t(language);
  switch (operation) {
    case "push":
      return status.push === null ? null : `↑${status.push.ahead}`;
    case "mergeFromBase":
      return `↓${status.commitsBehindBase}`;
    case "mergeIntoBase":
      return tr("gitOp.commitsCount", { count: status.commitsAheadOfBase });
    case "resolveConflicts":
      return hasConflicts(status) ? tr("gitOp.conflictsCount", { count: conflictedFiles(status) }) : null;
    case "removeWorktree":
      return pullRequest === null ? null : tr("gitOp.prMergedBadge", { number: pullRequest.number });
    case "openPullRequest":
      return pullRequest === null ? null : waitingFor(pullRequest, language);
    case "fixChecks":
      return pullRequest === null ? null : tr("gitOp.failedChecksCount", { count: countOf(pullRequest, "failed") });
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
const waitingFor = (pullRequest: PullRequest, language: Language): string | null => {
  const tr = t(language);
  if (checksState(pullRequest) === "pending") {
    const total = pullRequest.checks.length - countOf(pullRequest, "skipped");
    return `CI ${total - countOf(pullRequest, "pending")}/${total}`;
  }
  if (pullRequest.autoMerge) return tr("gitOp.autoMergeWaiting");
  if (pullRequest.isDraft) return tr("gitOp.draft");
  return pullRequest.review === "required" ? tr("gitOp.reviewRequired") : null;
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
  reads: { lang: { provider: AppLocale, optional: true } },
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
    const state = buildGitButtonState({ status, pullRequest, running: h.props.running, language: h.reads.lang });
    if (state === null) return View.text("");
    return h.div
      .class("hidden")
      .onMount(ShowGitButton({ state }).pipe(Mount.map((action) => GitButtonMessage.Acted({ action }))));
  },
});
