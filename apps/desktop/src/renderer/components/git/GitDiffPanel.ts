import { Cause, Layer, Option, Schema } from "effect"
import { AsyncResult } from "effect/reactivity"
import { Command, Component, UiSchema } from "effect/ui"
import { Html } from "effect/ui/html"
import {
  GitDiffScope,
  type GitFileChangeKind,
  type GitStatus,
} from "@ade/protocol"
import { AdeClient } from "../../services/AdeClient"
import { CommandError, CopyText } from "../../services/Commands"
import { type DiffLineKind, parseUnifiedDiff } from "../../parsers/DiffParser"
import "./GitDiffPanel.css"
import { RefreshWorktreeGit, WorktreeGitDiff, WorktreeGitStatus } from "../../services/GitQueries"

export const SelectedDiffFile = Schema.Struct({
  file: Schema.String,
  scope: GitDiffScope,
})
export type SelectedDiffFile = typeof SelectedDiffFile.Type

export interface DiffFileEntry {
  readonly id: string
  readonly file: string
  readonly origPath: string | null
  readonly scope: GitDiffScope
  readonly kind: GitFileChangeKind
  readonly additions: number | null
  readonly deletions: number | null
  readonly binary: boolean
}

export interface GroupedDiffEntries {
  readonly staged: ReadonlyArray<DiffFileEntry>
  readonly unstaged: ReadonlyArray<DiffFileEntry>
  readonly all: ReadonlyArray<DiffFileEntry>
}

export function buildDiffEntries(status: GitStatus): GroupedDiffEntries {
  const staged: Array<DiffFileEntry> = []
  const unstaged: Array<DiffFileEntry> = []

  for (const file of status.files) {
    if (file.staged !== null) {
      staged.push({
        id: `staged:${file.path}`,
        file: file.path,
        origPath: file.origPath,
        scope: "staged",
        kind: file.staged,
        additions: file.stagedAdditions,
        deletions: file.stagedDeletions,
        binary: file.binary,
      })
    }
    if (file.unstaged !== null) {
      const scope: GitDiffScope = file.unstaged === "untracked" ? "untracked" : "unstaged"
      unstaged.push({
        id: `${scope}:${file.path}`,
        file: file.path,
        origPath: file.staged === null ? file.origPath : null,
        scope,
        kind: file.unstaged,
        additions: file.unstagedAdditions,
        deletions: file.unstagedDeletions,
        binary: file.binary,
      })
    }
  }

  return {
    staged,
    unstaged,
    all: [...staged, ...unstaged],
  }
}

export function resolveSelectedEntry(
  selected: SelectedDiffFile | null,
  entries: ReadonlyArray<DiffFileEntry>,
): DiffFileEntry | undefined {
  if (selected !== null) {
    const match = entries.find((entry) => entry.file === selected.file && entry.scope === selected.scope)
    if (match !== undefined) return match
  }
  return entries[0]
}

const changeKindCode = (kind: GitFileChangeKind): string => {
  switch (kind) {
    case "modified":
      return "M"
    case "added":
      return "A"
    case "deleted":
      return "D"
    case "renamed":
      return "R"
    case "copied":
      return "C"
    case "typechange":
      return "T"
    case "untracked":
      return "?"
    case "conflicted":
      return "U"
  }
}

const splitDisplayPath = (filePath: string): { readonly name: string; readonly dir: string | null } => {
  const idx = filePath.lastIndexOf("/")
  if (idx < 0) return { name: filePath, dir: null }
  return { name: filePath.slice(idx + 1), dir: filePath.slice(0, idx) }
}

const failureMessage = (cause: Cause.Cause<CommandError>): string =>
  Option.match(Cause.findErrorOption(cause), {
    onSome: (err) => err.message,
    onNone: () => Cause.pretty(cause),
  })

const kindClass = (kind: GitFileChangeKind) => {
  switch (kind) {
    case "modified":
    case "typechange":
      return "diff-kind-modified"
    case "added":
      return "diff-kind-added"
    case "deleted":
      return "diff-kind-deleted"
    case "renamed":
    case "copied":
      return "diff-kind-renamed"
    case "untracked":
      return "diff-kind-untracked"
    case "conflicted":
      return "diff-kind-conflicted"
  }
}

const rowToneClass = (kind: DiffLineKind) => {
  switch (kind) {
    case "add":
      return "diff-row-add"
    case "delete":
      return "diff-row-delete"
    case "meta":
      return "diff-row-meta"
    case "context":
      return false
  }
}

const gutterToneClass = (kind: DiffLineKind) => {
  switch (kind) {
    case "add":
      return "diff-gutter-add"
    case "delete":
      return "diff-gutter-delete"
    default:
      return false
  }
}

const lineSign = (kind: DiffLineKind): string => {
  switch (kind) {
    case "add":
      return "+"
    case "delete":
      return "-"
    case "meta":
      return "\\"
    case "context":
      return " "
  }
}

export const GitDiffPanelMessage = UiSchema.TaggedEnum({
  SelectedFile: { file: Schema.String, scope: GitDiffScope },
  UpdatedFilter: { filter: Schema.String },
  ClickedRefresh: {},
  ClickedCopyFilePath: { file: Schema.String },
  SucceededCopyFilePath: { file: Schema.String },
  FailedCopyFilePath: { message: Schema.String },
})

export const GitDiffPanelNoDeps = Html.component({
  name: "GitDiffPanel",
  props: Schema.Struct({
    path: Schema.String,
    title: Schema.String,
    connected: Schema.Boolean,
    active: Schema.Boolean,
  }),
  model: Schema.Struct({
    selected: Schema.NullOr(SelectedDiffFile),
    filter: Schema.String,
    copiedFile: Schema.NullOr(Schema.String),
    copyError: Schema.NullOr(Schema.String),
  }),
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
    copiedFile: null,
    copyError: null,
  }),
  update: {
    SelectedFile: ($, { file, scope }) => $.evolve({ selected: { file, scope }, copiedFile: null, copyError: null }),
    UpdatedFilter: ($, { filter }) => $.evolve({ filter }),
    ClickedRefresh: ($) =>
      $.props.connected
        ? $.evolve({ copyError: null }).run(RefreshWorktreeGit.make({ path: $.props.path }))
        : $.model,
    ClickedCopyFilePath: ($, { file }) =>
      $.evolve({ copiedFile: null, copyError: null }).run(
        CopyText.make({ text: file }).pipe(
          Command.match({
            onSuccess: ({ text }) => GitDiffPanelMessage.SucceededCopyFilePath({ file: text }),
            onFailure: (err) => GitDiffPanelMessage.FailedCopyFilePath({ message: err.message }),
          }),
        ),
      ),
    SucceededCopyFilePath: ($, { file }) => $.evolve({ copiedFile: file, copyError: null }),
    FailedCopyFilePath: ($, { message }) => $.evolve({ copyError: message }),
  },
  view: (h, model) => {
    const statusResult = h.queries.status
    const statusValue = AsyncResult.isSuccess(statusResult) ? statusResult.value : null
    const refreshing = h.isRunning(RefreshWorktreeGit) ||
      (AsyncResult.isSuccess(statusResult) && statusResult.waiting)

    const renderSummaryHeader = () => {
      const branchLabel = statusValue === null
        ? null
        : statusValue.detached
        ? `HEAD ${statusValue.headOid !== null ? statusValue.headOid.slice(0, 7) : "(detached)"}`
        : (statusValue.branch ?? "HEAD")

      let totalAdd = 0
      let totalDel = 0
      if (statusValue !== null) {
        for (const file of statusValue.files) {
          totalAdd += (file.stagedAdditions ?? 0) + (file.unstagedAdditions ?? 0)
          totalDel += (file.stagedDeletions ?? 0) + (file.unstagedDeletions ?? 0)
        }
      }

      const fileCount = statusValue?.totalFiles ?? 0

      return h.header.class("diff-header").children(
        h.div.class("diff-header-left").children(
          h.h2.class("diff-header-title").children(h.props.title),
          branchLabel !== null && h.span.class("diff-branch-pill").children(branchLabel),
          statusValue !== null &&
            statusValue.upstream !== null &&
            (statusValue.ahead > 0 || statusValue.behind > 0) &&
            h.span
              .attr("title", `Upstream ${statusValue.upstream}`)
              .class("diff-info-pill")
              .children(
                [
                  statusValue.ahead > 0 ? `↑${statusValue.ahead}` : "",
                  statusValue.behind > 0 ? `↓${statusValue.behind}` : "",
                ].filter((s) => s !== "").join(" "),
              ),
          statusValue !== null &&
            statusValue.baseBranch !== null &&
            statusValue.commitsAheadOfBase > 0 &&
            h.span.class("diff-info-pill").children(
              `+${statusValue.commitsAheadOfBase} commit${statusValue.commitsAheadOfBase === 1 ? "" : "s"} vs ${statusValue.baseBranch}`,
            ),
        ),
        h.div.class("diff-header-right").children(
          statusValue !== null &&
            h.div.class("diff-summary-stats").children(
              h.span(`${fileCount} file${fileCount === 1 ? "" : "s"}`),
              totalAdd > 0 && h.span.class("diff-stat-add").children(`+${totalAdd}`),
              totalDel > 0 && h.span.class("diff-stat-del").children(`-${totalDel}`),
            ),
          h.button
            .attr("type", "button")
            .attr("aria-label", "Refresh git status")
            .class("btn", "btn-secondary", "diff-refresh-btn")
            .disabled(!h.props.connected || refreshing)
            .on("click", GitDiffPanelMessage.ClickedRefresh())
            .children(refreshing ? "Refreshing…" : "Refresh"),
        ),
      )
    }

    const renderFileEntry = (entry: DiffFileEntry, activeEntry: DiffFileEntry | undefined) => {
      const isSelected = activeEntry !== undefined && activeEntry.file === entry.file && activeEntry.scope === entry.scope
      const parts = splitDisplayPath(entry.file)
      const dirLabel = entry.origPath !== null
        ? `${entry.origPath} → ${parts.dir ?? ""}`
        : parts.dir
      const fullLabel = entry.origPath !== null ? `${entry.origPath} → ${entry.file}` : entry.file

      return h.button
        .key(entry.id)
        .attr("type", "button")
        .attr("title", fullLabel)
        .attr("aria-current", isSelected ? "true" : undefined)
        .class("diff-file-item", isSelected && "diff-file-item-active")
        .on("click", GitDiffPanelMessage.SelectedFile({ file: entry.file, scope: entry.scope }))
        .children(
          h.span.class("diff-kind-badge", kindClass(entry.kind)).children(changeKindCode(entry.kind)),
          h.span.class("diff-file-label-col").children(
            h.span.class("diff-file-name").children(parts.name),
            dirLabel !== null && dirLabel !== "" && h.span.class("diff-file-dir").children(dirLabel),
          ),
          h.span.class("diff-file-stats").children(
            entry.binary
              ? h.span("bin")
              : [
                entry.additions !== null && entry.additions > 0 &&
                  h.span.class("diff-stat-add").children(`+${entry.additions}`),
                entry.deletions !== null && entry.deletions > 0 &&
                  h.span.class("diff-stat-del").children(`-${entry.deletions}`),
              ],
          ),
        )
    }

    const renderDiffContent = (activeEntry: DiffFileEntry | undefined) => {
      if (activeEntry === undefined) {
        return h.div.class("diff-center-state").children(
          h.p.class("diff-center-text").children("Select a file to inspect its diff."),
        )
      }

      const displayPath = activeEntry.origPath !== null
        ? `${activeEntry.origPath} → ${activeEntry.file}`
        : activeEntry.file

      return h.div.class("diff-pane").children(
        h.div.class("diff-pane-header").children(
          h.div.class("diff-file-meta").children(
            h.span.attr("title", displayPath).class("diff-file-path").children(displayPath),
            h.span.class("badge").children(activeEntry.scope),
          ),
          h.div.class("diff-header-actions").children(
            !activeEntry.binary && activeEntry.additions !== null && activeEntry.additions > 0 &&
              h.span.class("diff-stat-add", "diff-file-stats").children(`+${activeEntry.additions}`),
            !activeEntry.binary && activeEntry.deletions !== null && activeEntry.deletions > 0 &&
              h.span.class("diff-stat-del", "diff-file-stats").children(`-${activeEntry.deletions}`),
            h.button
              .attr("type", "button")
              .attr("aria-label", "Copy file path")
              .class("btn", "btn-secondary", "diff-copy-btn")
              .on("click", GitDiffPanelMessage.ClickedCopyFilePath({ file: activeEntry.file }))
              .children(model.copiedFile === activeEntry.file ? "Copied" : "Copy path"),
          ),
        ),
        model.copyError !== null &&
          h.div.attr("role", "alert").class("diff-banner-error").children(model.copyError),
        AsyncResult.match(h.queries.diff, {
          onInitial: () =>
            h.div.class("diff-center-state").children(
              h.p.class("diff-center-text").children("Loading diff…"),
            ),
          onFailure: ({ cause }) =>
            h.div.attr("role", "alert").class("diff-center-state").children(
              h.h3.class("diff-center-heading").children("Could not load diff"),
              h.p.class("diff-center-text").children(failureMessage(cause)),
            ),
          onSuccess: ({ value }) => {
            const parsed = parseUnifiedDiff(value.patch)
            const isBinary = value.binary || parsed.isBinary
            return [
              value.truncated &&
                h.div.class("diff-banner-warning").children(
                  "Diff truncated to 256 KB. Open the file in an editor to inspect the full change.",
                ),
              isBinary
                ? h.div.class("diff-center-state").children(
                  h.h3.class("diff-center-heading").children("Binary file changed"),
                  h.p.class("diff-center-text").children("Text diff preview is unavailable for binary files."),
                )
                : parsed.hunks.length === 0
                ? h.div.class("diff-body-scroll").children(
                  parsed.headers.length > 0 &&
                    h.pre.class("diff-meta-headers-list").children(parsed.headers.join("\n")),
                  h.div.class("diff-center-state").children(
                    h.p.class("diff-center-text").children(
                      parsed.headers.length > 0 ? "No text line changes." : "No diff available.",
                    ),
                  ),
                )
                : h.div.class("diff-body-scroll").children(
                  h.div.attr("data-testid", "diff-lines").class("diff-table").children(
                    parsed.hunks.map((hunk, hunkIndex) =>
                      h.div.key(`hunk-${hunkIndex}`).children(
                        h.div.class("diff-hunk-header").children(hunk.header),
                        hunk.lines.map((line, lineIndex) =>
                          h.div
                            .key(`line-${hunkIndex}-${lineIndex}`)
                            .class("diff-row", rowToneClass(line.kind))
                            .children(
                              h.span
                                .class("diff-gutter", gutterToneClass(line.kind))
                                .children(line.oldLine !== null ? String(line.oldLine) : ""),
                              h.span
                                .class("diff-gutter", gutterToneClass(line.kind))
                                .children(line.newLine !== null ? String(line.newLine) : ""),
                              h.span.class("diff-sign").children(hunk.combined ? "" : lineSign(line.kind)),
                              h.pre.class("diff-code").children(line.text),
                            )
                        ),
                      )
                    ),
                  ),
                ),
            ]
          },
        }),
      )
    }

    return h.section.class("diff-panel").children(
      renderSummaryHeader(),
      AsyncResult.match(statusResult, {
        onInitial: () =>
          h.div.class("diff-center-state").children(
            h.p.class("diff-center-text").children(
              h.props.connected ? "Loading git status…" : "Waiting for server connection…",
            ),
          ),
        onFailure: ({ cause }) =>
          h.div.attr("role", "alert").class("diff-center-state").children(
            h.h3.class("diff-center-heading").children("Could not load git status"),
            h.p.class("diff-center-text").children(failureMessage(cause)),
            h.button
              .attr("type", "button")
              .class("btn", "btn-secondary")
              .disabled(!h.props.connected)
              .on("click", GitDiffPanelMessage.ClickedRefresh())
              .children("Retry"),
          ),
        onSuccess: ({ value }) => {
          const grouped = buildDiffEntries(value)
          if (grouped.all.length === 0) {
            return h.div.class("diff-center-state").children(
              h.h3.class("diff-center-heading").children("Working tree is clean"),
              h.p.class("diff-center-text").children(
                value.commitsAheadOfBase > 0 && value.baseBranch !== null
                  ? `${value.commitsAheadOfBase} commit${value.commitsAheadOfBase === 1 ? "" : "s"} ahead of ${value.baseBranch} with no uncommitted changes.`
                  : "No staged, modified, or untracked changes in this worktree.",
              ),
            )
          }

          const query = model.filter.trim().toLowerCase()
          const matchesFilter = (entry: DiffFileEntry) =>
            query === "" ||
            entry.file.toLowerCase().includes(query) ||
            (entry.origPath !== null && entry.origPath.toLowerCase().includes(query))
          const stagedFiltered = grouped.staged.filter(matchesFilter)
          const unstagedFiltered = grouped.unstaged.filter(matchesFilter)
          const activeEntry = resolveSelectedEntry(model.selected, grouped.all)

          return [
            value.filesTruncated &&
              h.div.key("files-truncated").class("diff-banner-warning").children(
                `Showing first ${value.files.length} of ${value.totalFiles} changed files. Check .gitignore or open the worktree in an editor.`,
              ),
            h.div.key("split").class("diff-split").children(
              h.aside.attr("aria-label", "Changed files").class("diff-file-sidebar").children(
                h.div.class("diff-filter-box").children(
                  h.input
                    .attrs({
                      type: "search",
                      "aria-label": "Filter changed files",
                      placeholder: "Filter files…",
                      spellcheck: "false",
                    })
                    .class("input", "diff-filter-input")
                    .value(model.filter)
                    .on("input", ({ value }) => GitDiffPanelMessage.UpdatedFilter({ filter: value })),
                ),
                h.div.class("diff-file-list-scroll").children(
                  stagedFiltered.length === 0 && unstagedFiltered.length === 0
                    ? h.p.class("diff-empty-filter").children("No matching files")
                    : [
                      stagedFiltered.length > 0 &&
                        h.div.key("staged-group").class("diff-group-section").children(
                          h.div.class("diff-group-heading").children(`Staged (${stagedFiltered.length})`),
                          stagedFiltered.map((entry) => renderFileEntry(entry, activeEntry)),
                        ),
                      unstagedFiltered.length > 0 &&
                        h.div.key("unstaged-group").class("diff-group-section").children(
                          h.div.class("diff-group-heading").children(`Changes (${unstagedFiltered.length})`),
                          unstagedFiltered.map((entry) => renderFileEntry(entry, activeEntry)),
                        ),
                    ],
                ),
              ),
              renderDiffContent(activeEntry),
            ),
          ]
        },
      }),
    )
  },
})

export const GitDiffPanel = GitDiffPanelNoDeps.pipe(
  Component.provide(
    Layer.mergeAll(
      WorktreeGitStatus.layer,
      WorktreeGitDiff.layer,
      RefreshWorktreeGit.layer,
      CopyText.layer,
    ).pipe(Layer.provide(AdeClient.layer)),
  ),
)
