import { Schema } from "effect";
import { AsyncResult } from "effect/reactivity";
import { Command, Component } from "effect/ui";
import { Html } from "effect/ui/html";
import { Button } from "effect/ui/kit";
import type { GitBranchChanges, GitStatus, GitTurnChanges } from "@hiramake/protocol";
import { type CommandError, CopyText, failureMessage, ShowToast } from "../../services/Commands";
import {
  RefreshWorktreeGit,
  ThreadTurnChanges,
  WorktreeGitBranchChanges,
  WorktreeGitDiff,
  WorktreeGitStatus,
} from "../../services/GitQueries";
import {
  availableView,
  branchGroups,
  type DiffGroup,
  entriesOf,
  resolveSelectedEntry,
  turnGroups,
  uncommittedGroups,
} from "./lib/diffEntries";
import { SelectionComment } from "../comment/SelectionComment";
import { DiffFileList } from "./DiffFileList";
import { DiffHeader } from "./DiffHeader";
import { DiffPane } from "./DiffView";
import { GitDiffPanelEvents, GitDiffPanelMessage, GitDiffPanelModel } from "./lib/GitDiffPanelModel";
import { paneNoticeClass } from "../files/lib/styles";
import { CenterState, LoadingState, ReadFailure } from "../kit/CenterState";
import { buttonClass } from "../kit/lib/styles";

type H = Html.H<GitDiffPanelMessage>;

/** The panel's id: only the shown worktree's is there. */
const CHANGES_ID = "changes";

/** The changed files of the view shown, or null while they are not loaded. */
const shownGroups = ({
  props,
  model,
  queries,
}: {
  readonly props: { readonly threadId: string | null };
  readonly model: GitDiffPanelModel;
  readonly queries: {
    readonly status: AsyncResult.AsyncResult<GitStatus, CommandError>;
    readonly branchChanges: AsyncResult.AsyncResult<GitBranchChanges, CommandError>;
    readonly turnChanges: AsyncResult.AsyncResult<GitTurnChanges | null, CommandError>;
  };
}): ReadonlyArray<DiffGroup> | null => {
  const { status, branchChanges, turnChanges } = queries;
  if (!AsyncResult.isSuccess(status)) return null;
  const view = availableView(model.view, status.value, props.threadId);
  if (view === "uncommitted") return uncommittedGroups(status.value.files);
  if (view === "turn") return AsyncResult.isSuccess(turnChanges) ? turnGroups(turnChanges.value?.files ?? []) : null;
  return AsyncResult.isSuccess(branchChanges) ? branchGroups(branchChanges.value.files) : null;
};

/** Whether a result is shown while it is read again. */
const isRereading = (result: AsyncResult.AsyncResult<unknown, unknown>): boolean =>
  AsyncResult.isSuccess(result) && result.waiting;

const GitDiffPanelDef = Html.component({
  name: "GitDiffPanel",
  props: Schema.Struct({
    path: Schema.String,
    connected: Schema.Boolean,
    /** Whether the panel is on screen: it reads no diff while it is not. */
    active: Schema.Boolean,
    /** The tab whose composer gets the comments; null without one. */
    composer: Schema.NullOr(Schema.String),
    /** The thread shown in the worktree, whose last turn's changes can be picked; null without one. */
    threadId: Schema.NullOr(Schema.String),
  }),
  model: GitDiffPanelModel,
  message: GitDiffPanelMessage,
  events: GitDiffPanelEvents,
  queries: {
    status: {
      query: WorktreeGitStatus,
      args: ({ props }) => (props.connected ? { path: props.path } : undefined),
    },
    branchChanges: {
      query: WorktreeGitBranchChanges,
      args: ({ props, model, queries }) =>
        props.connected &&
        props.active &&
        AsyncResult.isSuccess(queries.status) &&
        availableView(model.view, queries.status.value, props.threadId) === "branch"
          ? { path: props.path }
          : undefined,
    },
    turnChanges: {
      query: ThreadTurnChanges,
      args: ({ props, model, queries }) =>
        props.connected &&
        props.active &&
        props.threadId !== null &&
        AsyncResult.isSuccess(queries.status) &&
        availableView(model.view, queries.status.value, props.threadId) === "turn"
          ? { threadId: props.threadId }
          : undefined,
    },
    diff: {
      query: WorktreeGitDiff,
      dropPrevious: true,
      args: ({ props, model, queries }) => {
        if (!props.connected || !props.active) return undefined;
        const entry = resolveSelectedEntry(model.selected, entriesOf(shownGroups({ props, model, queries }) ?? []));
        if (entry === undefined) return undefined;
        const turn = AsyncResult.isSuccess(queries.turnChanges) ? queries.turnChanges.value : null;
        return {
          path: props.path,
          file: entry.file,
          origPath: entry.origPath,
          scope: entry.scope,
          turn: entry.scope === "turn" && turn !== null ? { threadId: turn.threadId, turnId: turn.turnId } : null,
        };
      },
    },
  },
  children: ($) => {
    const groups = shownGroups($);
    const active = resolveSelectedEntry($.model.selected, entriesOf(groups ?? []));
    // A branch's changes load again each time the panel comes back, which must not end the list either.
    const loading = groups === null && AsyncResult.isSuccess($.queries.status);
    return {
      // Bound so the file filter survives tab/worktree switches while GitDiffPanel is unplaced.
      fileList:
        (active !== undefined || loading) &&
        Component.child<typeof DiffFileList, GitDiffPanelMessage>(DiffFileList, {
          key: "file-list",
          props: {
            groups: groups ?? [],
            selectedFile: active?.file ?? null,
            selectedScope: active?.scope ?? null,
          },
          onEmit: {
            SelectedFile: ({ file, scope }) => GitDiffPanelMessage.SelectedFile({ file, scope }),
          },
        }),
    };
  },
});

/**
 * ```
 * section panel
 * ├─ SelectionComment (while there is a composer)
 * ├─ DiffHeader
 * └─ LoadingState | ReadFailure | CenterState (clean) | changedFiles | branchChanges | turnChanges
 * ```
 */
export const GitDiffPanelNoDeps = GitDiffPanelDef.make({
  init: () => ({
    view: "uncommitted",
    selected: null,
    treeOpen: true,
    copyError: null,
  }),
  update: {
    PickedView: ($, { view }) => $.evolve({ view, copyError: null }),
    SelectedFile: ($, { file, scope }) => $.evolve({ selected: { file, scope }, copyError: null }),
    ToggledTree: ($) => $.evolve({ treeOpen: (open) => !open }),
    ClickedRefresh: ($) => $.evolve({ copyError: null }).run(RefreshWorktreeGit.make({ path: $.props.path })),
    ClickedCopyFilePath: ($, { file }) =>
      $.evolve({ copyError: null }).run(
        CopyText.make({ text: file }).pipe(
          Command.match({
            onSuccess: ({ text }) => GitDiffPanelMessage.SucceededCopyFilePath({ file: text }),
            onFailure: (err) => GitDiffPanelMessage.FailedCopyFilePath({ message: err.message }),
          }),
        ),
      ),
    SucceededCopyFilePath: ($, { file }) =>
      $.run(ShowToast.make({ id: "copied-path", title: "パスをコピーしました", description: file })),
    FailedCopyFilePath: ($, { message }) => $.evolve({ copyError: message }),
    Commented: ($, comment) => $.emit(GitDiffPanelEvents.Commented(comment)),
  },
  view: (h, model) => {
    const statusResult = h.queries.status;
    const status = AsyncResult.isSuccess(statusResult) ? statusResult.value : null;
    const view = status === null ? model.view : availableView(model.view, status, h.props.threadId);
    const groups = shownGroups({ props: h.props, model, queries: h.queries });
    return h.section
      .attrs({ id: CHANGES_ID, "aria-label": "変更" })
      .class("flex-1 min-h-0 flex flex-col overflow-hidden")
      .children(
        h.props.composer !== null &&
          SelectionComment(h, {
            key: "comment",
            props: { area: CHANGES_ID, composer: h.props.composer },
            onEmit: { Commented: (comment) => GitDiffPanelMessage.Commented(comment) },
          }),
        DiffHeader(h, {
          status,
          view,
          hasThread: h.props.threadId !== null,
          entries: groups === null ? null : entriesOf(groups),
          connected: h.props.connected,
          refreshing:
            h.isRunning(RefreshWorktreeGit) ||
            isRereading(statusResult) ||
            isRereading(h.queries.branchChanges) ||
            isRereading(h.queries.turnChanges),
          treeOpen: model.treeOpen,
        }),
        AsyncResult.match(statusResult, {
          onInitial: () =>
            h.props.connected
              ? LoadingState(h, "Git ステータスを読み込み中…")
              : CenterState(h, { text: "サーバー接続を待機中…" }),
          onFailure: ({ cause }) =>
            ReadFailure(h, {
              heading: "Git ステータスを読み込めませんでした",
              text: failureMessage(cause),
              connected: h.props.connected,
              onRetry: GitDiffPanelMessage.ClickedRefresh(),
            }),
          onSuccess: ({ value }) =>
            view === "turn"
              ? turnChanges(h, { model })
              : view === "branch" && value.baseBranch !== null
                ? branchChanges(h, { baseBranch: value.baseBranch, model })
                : groups === null || groups.length === 0
                  ? CleanTree(h, value)
                  : changedFiles(h, { changes: value, groups, model }),
        }),
      );
  },
});

/** A worktree with nothing to commit, and the way to what it already committed. */
const CleanTree = (h: H, { baseBranch, commitsAheadOfBase }: GitStatus) => {
  const heading = "変更はありません";
  if (baseBranch === null || commitsAheadOfBase === 0) {
    return CenterState(h, { heading, text: "この Worktree にはステージ済み・変更・未追跡のファイルがありません。" });
  }
  return CenterState(h, {
    heading,
    text: `${baseBranch} より ${commitsAheadOfBase} コミット進んでいます（未コミットの変更はありません）。`,
  }).children(
    Button(h, { onPress: GitDiffPanelMessage.PickedView({ view: "branch" }) })
      .class(buttonClass("secondary"))
      .children(`${baseBranch} との差分を表示`),
  );
};

/**
 * ```
 * div banner-warning (too many files to list)
 * div split
 * ├─ DiffPane
 * └─ h.children.fileList()
 * ```
 */
const changedFiles = GitDiffPanelDef.fragment(
  (
    h,
    options: {
      readonly changes: Pick<GitStatus | GitBranchChanges | GitTurnChanges, "files" | "totalFiles" | "filesTruncated">;
      readonly groups: ReadonlyArray<DiffGroup>;
      readonly model: GitDiffPanelModel;
    },
  ) => {
    const { changes, groups, model } = options;
    const active = resolveSelectedEntry(model.selected, entriesOf(groups));
    return [
      changes.filesTruncated &&
        h.div
          .key("files-truncated")
          .class(paneNoticeClass)
          .children(
            `変更ファイル ${changes.totalFiles} 件のうち先頭 ${changes.files.length} 件を表示しています。.gitignore を確認するか、Worktree をエディターで開いてください。`,
          ),
      h.div
        .key("split")
        .class("flex-1 min-h-0 flex overflow-hidden")
        .children(
          active !== undefined && DiffPane(h, { active, copyError: model.copyError, diff: h.queries.diff }),
          model.treeOpen && h.children.fileList(),
        ),
    ];
  },
);

/** Everything that differs from where the branch left `baseBranch`, once it is read. */
const branchChanges = GitDiffPanelDef.fragment(
  (
    h,
    {
      baseBranch,
      model,
    }: {
      readonly baseBranch: string;
      readonly model: GitDiffPanelModel;
    },
  ) =>
    AsyncResult.match(h.queries.branchChanges, {
      onInitial: () => LoadingState(h, `${baseBranch} との差分を読み込み中…`),
      onFailure: ({ cause }) =>
        ReadFailure(h, {
          heading: `${baseBranch} との差分を読み込めませんでした`,
          text: failureMessage(cause),
          connected: h.props.connected,
          onRetry: GitDiffPanelMessage.ClickedRefresh(),
        }),
      onSuccess: ({ value }) =>
        value.files.length === 0
          ? CenterState(h, {
              heading: "変更はありません",
              text: `${value.baseBranch} から分岐した後の変更はありません。`,
            })
          : changedFiles(h, { changes: value, groups: branchGroups(value.files), model }),
    }),
);

/** What changed during the last turn of the thread that is shown, once it is read: until now while the turn runs. */
const turnChanges = GitDiffPanelDef.fragment((h, { model }: { readonly model: GitDiffPanelModel }) =>
  AsyncResult.match(h.queries.turnChanges, {
    onInitial: () => LoadingState(h, "このターンの変更を読み込み中…"),
    onFailure: ({ cause }) =>
      ReadFailure(h, {
        heading: "このターンの変更を読み込めませんでした",
        text: failureMessage(cause),
        connected: h.props.connected,
        onRetry: GitDiffPanelMessage.ClickedRefresh(),
      }),
    onSuccess: ({ value }) =>
      value === null
        ? CenterState(h, {
            heading: "ターンの記録はありません",
            text: "このスレッドで次にメッセージを送ると、そのターンで変わったファイルがここに表示されます。",
          })
        : value.files.length === 0
          ? CenterState(h, {
              heading: "変更はありません",
              text: value.running
                ? "このターンでは、まだファイルが変更されていません。"
                : "このターンでは、ファイルは変更されませんでした。",
            })
          : changedFiles(h, { changes: value, groups: turnGroups(value.files), model }),
  }),
);
