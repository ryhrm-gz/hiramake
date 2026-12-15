import { Schema } from "effect"
import { AsyncResult } from "effect/reactivity"
import { Command } from "effect/ui"
import { Html } from "effect/ui/html"
import { Button } from "effect/ui/kit"
import type { GitFileDiff, GitStatus } from "@ade/protocol"
import { type CommandError, CopyText, failureMessage, ShowToast } from "../../services/Commands"
import "./GitDiffPanel.css"
import { RefreshWorktreeGit, WorktreeGitDiff, WorktreeGitStatus } from "../../services/GitQueries"
import { buildDiffEntries, type GroupedDiffEntries, resolveSelectedEntry } from "./lib/diffEntries"
import { DiffFileList } from "./DiffFileList"
import { DiffHeader } from "./DiffHeader"
import { CenterState, DiffPane } from "./DiffView"
import { GitDiffPanelMessage, GitDiffPanelModel } from "./lib/GitDiffPanelModel"

type H = Html.H<GitDiffPanelMessage>

/**
 * ```
 * section.diff-panel
 * ├─ DiffHeader
 * └─ CenterState (loading, failed, clean) | ChangedFiles
 * ```
 */
export const GitDiffPanelNoDeps = Html.component({
  name: "GitDiffPanel",
  props: Schema.Struct({
    path: Schema.String,
    title: Schema.String,
    connected: Schema.Boolean,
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
}).make({
  init: () => ({
    selected: null,
    filter: "",
    copyError: null,
  }),
  update: {
    SelectedFile: ($, { file, scope }) => $.evolve({ selected: { file, scope }, copyError: null }),
    UpdatedFilter: ($, { filter }) => $.evolve({ filter }),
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
      $.evolve({ copyError: null }).run(ShowToast.make({ id: "copied-path", title: "Copied path", description: file })),
    FailedCopyFilePath: ($, { message }) => $.evolve({ copyError: message }),
  },
  view: (h, model) => {
    const statusResult = h.queries.status
    return h.section.class("diff-panel").children(
      DiffHeader(h, {
        title: h.props.title,
        status: AsyncResult.isSuccess(statusResult) ? statusResult.value : null,
        connected: h.props.connected,
        refreshing: h.isRunning(RefreshWorktreeGit) || (AsyncResult.isSuccess(statusResult) && statusResult.waiting),
      }),
      AsyncResult.match(statusResult, {
        onInitial: () =>
          CenterState(h, { text: h.props.connected ? "Loading git status…" : "Waiting for server connection…" }),
        onFailure: ({ cause }) =>
          CenterState(h, { heading: "Could not load git status", text: failureMessage(cause), alert: true }).children(
            Button(h, { props: { disabled: !h.props.connected }, onPress: GitDiffPanelMessage.ClickedRefresh() })
              .class("btn", "btn-secondary")
              .children("Retry"),
          ),
        onSuccess: ({ value }) => {
          const grouped = buildDiffEntries(value)
          return grouped.all.length === 0
            ? CleanTree(h, value)
            : ChangedFiles(h, { status: value, grouped, model, diff: h.queries.diff })
        },
      }),
    )
  },
})

/** A worktree with nothing to commit. */
const CleanTree = (h: H, status: GitStatus) =>
  CenterState(h, {
    heading: "Working tree is clean",
    text: status.commitsAheadOfBase > 0 && status.baseBranch !== null
      ? `${status.commitsAheadOfBase} commit${status.commitsAheadOfBase === 1 ? "" : "s"} ahead of ${status.baseBranch} with no uncommitted changes.`
      : "No staged, modified, or untracked changes in this worktree.",
  })

/**
 * ```
 * div.diff-banner-warning (too many files to list)
 * div.diff-split
 * ├─ DiffFileList
 * └─ DiffPane
 * ```
 */
const ChangedFiles = (h: H, options: {
  readonly status: GitStatus
  readonly grouped: GroupedDiffEntries
  readonly model: GitDiffPanelModel
  readonly diff: AsyncResult.AsyncResult<GitFileDiff, CommandError>
}) => {
  const { status, grouped, model } = options
  const active = resolveSelectedEntry(model.selected, grouped.all)
  return [
    status.filesTruncated &&
      h.div.key("files-truncated").class("diff-banner-warning").children(
        `Showing first ${status.files.length} of ${status.totalFiles} changed files. Check .gitignore or open the worktree in an editor.`,
      ),
    h.div.key("split").class("diff-split").children(
      DiffFileList(h, { grouped, filter: model.filter, active }),
      DiffPane(h, { active, copyError: model.copyError, diff: options.diff }),
    ),
  ]
}
