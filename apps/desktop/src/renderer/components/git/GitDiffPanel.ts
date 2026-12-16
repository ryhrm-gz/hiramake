import { Schema } from "effect"
import { AsyncResult } from "effect/reactivity"
import { Command, Component } from "effect/ui"
import { Html } from "effect/ui/html"
import { Button } from "effect/ui/kit"
import type { GitFileDiff, GitStatus } from "@ade/protocol"
import { type CommandError, CopyText, failureMessage, ShowToast } from "../../services/Commands"
import { RefreshWorktreeGit, WorktreeGitDiff, WorktreeGitStatus } from "../../services/GitQueries"
import { buildDiffEntries, type GroupedDiffEntries, resolveSelectedEntry } from "./lib/diffEntries"
import { DiffFileList } from "./DiffFileList"
import { DiffHeader } from "./DiffHeader"
import { DiffPane } from "./DiffView"
import { GitDiffPanelMessage, GitDiffPanelModel } from "./lib/GitDiffPanelModel"
import { paneNoticeClass } from "../files/lib/styles"
import { CenterState, LoadingState } from "../kit/CenterState"
import { buttonClass } from "../kit/lib/styles"

type H = Html.H<GitDiffPanelMessage>

const GitDiffPanelDef = Html.component({
  name: "GitDiffPanel",
  props: Schema.Struct({
    path: Schema.String,
    connected: Schema.Boolean,
    /** Whether the panel is on screen: it reads no diff while it is not. */
    active: Schema.Boolean,
  }),
  model: GitDiffPanelModel,
  message: GitDiffPanelMessage,
  queries: {
    status: {
      query: WorktreeGitStatus,
      args: ({ props }) => props.connected ? { path: props.path } : undefined,
    },
    diff: {
      query: WorktreeGitDiff,
      dropPrevious: true,
      args: ({ props, model, queries }) => {
        if (!props.connected || !props.active || !AsyncResult.isSuccess(queries.status)) {
          return undefined
        }
        const { all } = buildDiffEntries(queries.status.value)
        const activeEntry = resolveSelectedEntry(model.selected, all)
        if (activeEntry === undefined) return undefined
        return { path: props.path, file: activeEntry.file, scope: activeEntry.scope }
      },
    },
  },
  children: ($) => {
    const status = AsyncResult.isSuccess($.queries.status) ? $.queries.status.value : undefined
    const active = status !== undefined ? resolveSelectedEntry($.model.selected, buildDiffEntries(status).all) : undefined
    return {
      // Bound so the file filter survives tab/worktree switches while GitDiffPanel is unplaced.
      fileList: status !== undefined && active !== undefined &&
        Component.child<typeof DiffFileList, GitDiffPanelMessage>(DiffFileList, {
          key: "file-list",
          props: {
            files: status.files,
            selectedFile: active.file,
            selectedScope: active.scope,
          },
          onEmit: {
            SelectedFile: ({ file, scope }) => GitDiffPanelMessage.SelectedFile({ file, scope }),
          },
        }),
    }
  },
})

/**
 * ```
 * section panel
 * ├─ DiffHeader
 * └─ LoadingState | CenterState (failed, clean) | changedFiles
 * ```
 */
export const GitDiffPanelNoDeps = GitDiffPanelDef.make({
  init: () => ({
    selected: null,
    treeOpen: true,
    copyError: null,
  }),
  update: {
    SelectedFile: ($, { file, scope }) => $.evolve({ selected: { file, scope }, copyError: null }),
    ToggledTree: ($) => $.evolve({ treeOpen: (open) => !open }),
    ClickedRefresh: ($) =>
      $.props.connected
        ? $.evolve({ copyError: null }).run(RefreshWorktreeGit.make({ path: $.props.path }))
        : $.model,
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
      $.evolve({ copyError: null }).run(ShowToast.make({ id: "copied-path", title: "パスをコピーしました", description: file })),
    FailedCopyFilePath: ($, { message }) => $.evolve({ copyError: message }),
  },
  view: (h, model) => {
    const statusResult = h.queries.status
    return h.section.attr("aria-label", "変更").class("flex-1 min-h-0 flex flex-col overflow-hidden").children(
      DiffHeader(h, {
        status: AsyncResult.isSuccess(statusResult) ? statusResult.value : null,
        connected: h.props.connected,
        refreshing: h.isRunning(RefreshWorktreeGit) || (AsyncResult.isSuccess(statusResult) && statusResult.waiting),
        treeOpen: model.treeOpen,
      }),
      AsyncResult.match(statusResult, {
        onInitial: () =>
          h.props.connected
            ? LoadingState(h, "Git ステータスを読み込み中…")
            : CenterState(h, { text: "サーバー接続を待機中…" }),
        onFailure: ({ cause }) =>
          CenterState(h, { heading: "Git ステータスを読み込めませんでした", text: failureMessage(cause), alert: true }).children(
            Button(h, { props: { disabled: !h.props.connected }, onPress: GitDiffPanelMessage.ClickedRefresh() })
              .class(buttonClass("secondary"))
              .children("再試行"),
          ),
        onSuccess: ({ value }) => {
          const grouped = buildDiffEntries(value)
          return grouped.all.length === 0
            ? CleanTree(h, value)
            : changedFiles(h, { status: value, grouped, model, diff: h.queries.diff })
        },
      }),
    )
  },
})

/** A worktree with nothing to commit. */
const CleanTree = (h: H, status: GitStatus) =>
  CenterState(h, {
    heading: "変更はありません",
    text: status.commitsAheadOfBase > 0 && status.baseBranch !== null
      ? `${status.baseBranch} より ${status.commitsAheadOfBase} コミット進んでいます（未コミットの変更はありません）。`
      : "この Worktree にはステージ済み・変更・未追跡のファイルがありません。",
  })

/**
 * ```
 * div banner-warning (too many files to list)
 * div split
 * ├─ DiffPane
 * └─ h.children.fileList()
 * ```
 */
const changedFiles = GitDiffPanelDef.fragment((h, options: {
  readonly status: GitStatus
  readonly grouped: GroupedDiffEntries
  readonly model: GitDiffPanelModel
  readonly diff: AsyncResult.AsyncResult<GitFileDiff, CommandError>
}) => {
  const { status, grouped, model } = options
  const active = resolveSelectedEntry(model.selected, grouped.all)
  return [
    status.filesTruncated &&
      h.div.key("files-truncated").class(paneNoticeClass).children(
        `変更ファイル ${status.totalFiles} 件のうち先頭 ${status.files.length} 件を表示しています。.gitignore を確認するか、Worktree をエディタで開いてください。`,
      ),
    h.div.key("split").class("flex-1 min-h-0 flex overflow-hidden").children(
      DiffPane(h, { active, copyError: model.copyError, diff: options.diff }),
      model.treeOpen && h.children.fileList(),
    ),
  ]
})
