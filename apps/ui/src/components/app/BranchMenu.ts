import { Schema } from "effect";
import { AsyncResult } from "effect/reactivity";
import { Mount, UiSchema } from "effect/ui";
import { Html } from "effect/ui/html";
import { type GitStatus, hasConflicts } from "@hiramake/protocol";
import { BranchMenuAction, type BranchMenuItem, type BranchMenuState } from "@hiramake/protocol/window";
import { WorktreeGitStatus } from "../../services/GitQueries";
import {
  canRunGitOperation,
  conflictedFiles,
  GIT_OPERATION_LABELS,
  GitOperation,
  gitOperationsFor,
} from "../git/lib/gitOperations";
import { entriesOf, totalStats, uncommittedGroups } from "../git/lib/diffEntries";
import { ShowBranchMenu } from "./lib/windowParts";

const BranchMenuMessage = UiSchema.TaggedEnum({ Acted: { action: BranchMenuAction } });

export const BranchMenuEvents = UiSchema.TaggedEnum({
  PickedGitOperation: { operation: GitOperation },
  ClickedRunSetup: {},
  ClickedChanges: {},
  ClickedOpenInEditor: {},
  ClickedOpenInTerminal: {},
  ClickedCopyPath: {},
});

const RUNNING_LABELS = {
  commit: "コミット中…",
  commitAndPush: "コミットとプッシュ中…",
  push: "プッシュ中…",
  createPullRequest: "PR を作成中…",
  mergeFromBase: "取り込み中…",
  mergeIntoBase: "マージ中…",
  resolveConflicts: "競合を解決中…",
} as const satisfies Record<GitOperation, string>;

interface BranchMenuOptions {
  readonly status: GitStatus | null;
  readonly connected: boolean;
  readonly running: GitOperation | null;
  readonly hasSetup: boolean;
  readonly setupRunning: boolean;
}

/** Whether the operation can be picked: there is something to do for it, and no other is on its way. */
const canRun = ({ status, connected, running }: BranchMenuOptions, operation: GitOperation): boolean =>
  connected && running === null && status !== null && canRunGitOperation(status, operation);

export const buildBranchMenuState = (options: BranchMenuOptions): BranchMenuState => {
  const { status, connected, running, hasSetup, setupRunning } = options;
  return {
    lines:
      status === null ? null : { files: status.totalFiles, ...totalStats(entriesOf(uncommittedGroups(status.files))) },
    running: running === null ? null : RUNNING_LABELS[running],
    ...(running !== null || status === null
      ? { counts: [], next: null }
      : nextStep(status, (operation) => canRun(options, operation))),
    git: gitOperationsFor(status).map((operation) => ({
      value: operation,
      label: operationLabel(operation, status),
      note: operation === running ? "実行中…" : status === null ? null : noteOf(operation, status),
      disabled: !canRun(options, operation),
    })),
    others: [
      ...(hasSetup
        ? [
            {
              value: "run-setup",
              label: "セットアップを実行",
              note: setupRunning ? "実行中…" : null,
              disabled: !connected || setupRunning,
            },
          ]
        : []),
      item("changes", "変更", status === null || status.totalFiles === 0 ? null : String(status.totalFiles)),
      item("editor", "エディターで開く"),
      item("terminal", "ターミナルで開く"),
      item("copy-path", "パスをコピー"),
    ],
  };
};

const item = (value: string, label: string, note: string | null = null): BranchMenuItem => ({
  value,
  label,
  note,
  disabled: false,
});

/**
 * That there are conflicts, or the next thing that can be done: the commit, then the push, then the merge, and with
 * none of these, taking in the base branch. Commits to push while there are changes to commit too, and those to take in
 * while something else is next, are only counted.
 */
const nextStep = (
  status: GitStatus,
  can: (operation: GitOperation) => boolean,
): Pick<BranchMenuState, "counts" | "next"> => {
  const next = (value: GitOperation, label: string, conflict = false) => ({ value, label, conflict });
  if (hasConflicts(status)) {
    return { counts: [], next: can("resolveConflicts") ? next("resolveConflicts", "競合あり", true) : null };
  }
  const behindBase = can("mergeFromBase") ? [`↓${status.commitsBehindBase}`] : [];
  if (can("commit")) {
    return {
      counts: [...(can("push") ? [`↑${status.push?.ahead}`] : []), ...behindBase],
      next: next("commit", "コミット可能"),
    };
  }
  if (can("push")) return { counts: behindBase, next: next("push", "プッシュ可能") };
  if (can("mergeIntoBase")) return { counts: behindBase, next: next("mergeIntoBase", "マージ可能") };
  return { counts: [], next: can("mergeFromBase") ? next("mergeFromBase", "取り込み可能") : null };
};

/** A merge names its base branch. */
const operationLabel = (operation: GitOperation, status: GitStatus | null): string => {
  const base = status?.baseBranch;
  if (base == null) return GIT_OPERATION_LABELS[operation];
  switch (operation) {
    case "mergeFromBase":
      return `${base} を取り込む`;
    case "mergeIntoBase":
      return `${base} にマージ`;
    default:
      return GIT_OPERATION_LABELS[operation];
  }
};

/** How much the operation takes, or why there can be none. */
const noteOf = (operation: GitOperation, status: GitStatus): string | null => {
  switch (operation) {
    case "commit":
      return hasConflicts(status) ? "競合を解決してください" : null;
    case "push": {
      if (status.push === null) return null;
      const { ahead, behind } = status.push;
      return behind > 0 ? `リモートが ${behind} 件先行` : ahead > 0 ? `↑${ahead}` : null;
    }
    case "mergeFromBase":
      return status.commitsBehindBase > 0 ? `↓${status.commitsBehindBase}` : null;
    case "mergeIntoBase":
      return status.commitsAheadOfBase > 0 ? `${status.commitsAheadOfBase} コミット` : null;
    case "resolveConflicts":
      return hasConflicts(status) ? `${conflictedFiles(status)} 件` : null;
    case "commitAndPush":
    case "createPullRequest":
      return null;
  }
};

/**
 * The button in the window's toolbar that says how many lines are uncommitted in the shown worktree and the next git
 * operation there is something to do for, and opens a menu of what to do with the worktree. The app draws both
 * (`BranchMenuView.swift`).
 */
export const BranchMenuNoDeps = Html.component({
  name: "BranchMenu",
  props: Schema.Struct({
    path: Schema.String,
    connected: Schema.Boolean,
    /** The git operation on its way. */
    running: Schema.NullOr(GitOperation),
    /** Whether the project configures automatic setup for worktrees of this repo. */
    hasSetup: Schema.optional(Schema.Boolean),
    /** Whether the worktree's setup is currently running. */
    setupRunning: Schema.optional(Schema.Boolean),
  }),
  model: Schema.Null,
  message: BranchMenuMessage,
  events: BranchMenuEvents,
  queries: {
    status: {
      query: WorktreeGitStatus,
      args: ({ props }) => (props.connected ? { path: props.path } : undefined),
    },
  },
}).make({
  init: () => null,
  update: {
    Acted: ($, { action: { value } }) => {
      const operation = GitOperation.literals.find((item) => item === value);
      if (operation !== undefined) return $.emit(BranchMenuEvents.PickedGitOperation({ operation }));
      switch (value) {
        case "run-setup":
          return $.emit(BranchMenuEvents.ClickedRunSetup());
        case "changes":
          return $.emit(BranchMenuEvents.ClickedChanges());
        case "editor":
          return $.emit(BranchMenuEvents.ClickedOpenInEditor());
        case "terminal":
          return $.emit(BranchMenuEvents.ClickedOpenInTerminal());
        case "copy-path":
          return $.emit(BranchMenuEvents.ClickedCopyPath());
        default:
          return $.model;
      }
    },
  },
  view: (h) => {
    const { connected, running } = h.props;
    const state = buildBranchMenuState({
      status: AsyncResult.isSuccess(h.queries.status) ? h.queries.status.value : null,
      connected,
      running,
      hasSetup: h.props.hasSetup === true,
      setupRunning: h.props.setupRunning === true,
    });
    return h.div
      .class("hidden")
      .onMount(ShowBranchMenu({ state }).pipe(Mount.map((action) => BranchMenuMessage.Acted({ action }))));
  },
});
