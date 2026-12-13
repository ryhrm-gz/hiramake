import * as stylex from "@stylexjs/stylex"
import { Cause, Layer, Option, Schema } from "effect"
import { AsyncResult } from "effect/reactivity"
import { Command, Component, UiSchema } from "effect/ui"
import { Html } from "effect/ui/html"
import {
  GitDiffScope,
  type GitFileChangeKind,
  type GitStatus,
} from "@ade/protocol"
import { AdeClient } from "./AdeClient"
import { CommandError, CopyText } from "./Commands"
import { type DiffLineKind, parseUnifiedDiff } from "./DiffParser"
import { RefreshWorktreeGit, WorktreeGitDiff, WorktreeGitStatus } from "./GitQueries"
import { sharedStyles } from "./sharedStyles"
import { colors, fonts } from "./tokens.stylex"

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

const styles = stylex.create({
  panel: {
    flex: 1,
    minHeight: 0,
    display: "flex",
    flexDirection: "column",
    overflow: "hidden",
  },
  header: {
    flexShrink: 0,
    display: "flex",
    alignItems: "center",
    justifyContent: "space-between",
    gap: 12,
    paddingBlock: 10,
    paddingInline: 16,
    borderBottomWidth: 1,
    borderBottomStyle: "solid",
    borderBottomColor: colors.border,
    backgroundColor: colors.bgSidebar,
  },
  headerLeft: {
    minWidth: 0,
    display: "flex",
    alignItems: "center",
    flexWrap: "wrap",
    gap: 8,
  },
  headerTitle: {
    margin: 0,
    fontSize: 14,
    fontWeight: 600,
    overflow: "hidden",
    textOverflow: "ellipsis",
    whiteSpace: "nowrap",
  },
  headerRight: {
    flexShrink: 0,
    display: "flex",
    alignItems: "center",
    gap: 10,
  },
  branchPill: {
    fontFamily: fonts.mono,
    fontSize: 11,
    fontWeight: 600,
    paddingBlock: 2,
    paddingInline: 7,
    borderRadius: 6,
    backgroundColor: colors.bgElevated,
    borderWidth: 1,
    borderStyle: "solid",
    borderColor: colors.border,
    color: colors.textPrimary,
  },
  infoPill: {
    fontFamily: fonts.mono,
    fontSize: 11,
    paddingBlock: 2,
    paddingInline: 7,
    borderRadius: 999,
    backgroundColor: colors.bgSurface,
    borderWidth: 1,
    borderStyle: "solid",
    borderColor: colors.border,
    color: colors.textSecondary,
  },
  summaryStats: {
    display: "flex",
    alignItems: "center",
    gap: 6,
    fontFamily: fonts.mono,
    fontSize: 12,
    color: colors.textSecondary,
  },
  statAdd: {
    color: colors.successText,
  },
  statDel: {
    color: colors.dangerText,
  },
  refreshBtn: {
    paddingBlock: 4,
    paddingInline: 10,
    fontSize: 12,
  },
  centerState: {
    flex: 1,
    minHeight: 0,
    display: "flex",
    flexDirection: "column",
    alignItems: "center",
    justifyContent: "center",
    gap: 8,
    padding: 24,
    textAlign: "center",
    color: colors.textSecondary,
  },
  centerHeading: {
    margin: 0,
    fontSize: 15,
    fontWeight: 600,
    color: colors.textPrimary,
  },
  centerText: {
    margin: 0,
    fontSize: 13,
    maxWidth: 460,
  },
  split: {
    flex: 1,
    minHeight: 0,
    display: "flex",
    overflow: "hidden",
  },
  fileSidebar: {
    width: 280,
    flexShrink: 0,
    display: "flex",
    flexDirection: "column",
    borderRightWidth: 1,
    borderRightStyle: "solid",
    borderRightColor: colors.border,
    backgroundColor: colors.bgSidebar,
    overflow: "hidden",
  },
  filterBox: {
    padding: 8,
    borderBottomWidth: 1,
    borderBottomStyle: "solid",
    borderBottomColor: colors.border,
  },
  filterInput: {
    paddingBlock: 5,
    paddingInline: 8,
    fontSize: 12,
  },
  fileListScroll: {
    flex: 1,
    minHeight: 0,
    overflowY: "auto",
    padding: 6,
    display: "flex",
    flexDirection: "column",
    gap: 10,
  },
  groupSection: {
    display: "flex",
    flexDirection: "column",
    gap: 2,
  },
  groupHeading: {
    marginBlock: 2,
    marginInline: 6,
    fontSize: 11,
    fontWeight: 700,
    textTransform: "uppercase",
    letterSpacing: "0.05em",
    color: colors.textMuted,
  },
  fileItem: {
    width: "100%",
    textAlign: "left",
    display: "flex",
    alignItems: "center",
    gap: 8,
    paddingBlock: 6,
    paddingInline: 8,
    borderRadius: 6,
    borderWidth: 1,
    borderStyle: "solid",
    borderColor: "transparent",
    backgroundColor: { default: "transparent", ":hover": colors.bgSurface },
    color: colors.textPrimary,
    fontFamily: "inherit",
    fontSize: 12,
    cursor: "pointer",
    outlineWidth: { default: null, ":focus-visible": 2 },
    outlineStyle: { default: null, ":focus-visible": "solid" },
    outlineColor: { default: null, ":focus-visible": colors.borderFocus },
  },
  fileItemActive: {
    backgroundColor: colors.bgSurface,
    borderColor: colors.borderFocus,
  },
  kindBadge: {
    flexShrink: 0,
    width: 18,
    height: 18,
    display: "inline-flex",
    alignItems: "center",
    justifyContent: "center",
    borderRadius: 4,
    fontFamily: fonts.mono,
    fontSize: 11,
    fontWeight: 700,
  },
  kindModified: {
    backgroundColor: colors.warningBg,
    color: colors.warningText,
  },
  kindAdded: {
    backgroundColor: colors.successBgSoft,
    color: colors.successText,
  },
  kindDeleted: {
    backgroundColor: colors.dangerBgSoft,
    color: colors.dangerText,
  },
  kindRenamed: {
    backgroundColor: colors.runningBg,
    color: colors.runningText,
  },
  kindUntracked: {
    backgroundColor: colors.bgElevated,
    color: colors.textSecondary,
  },
  kindConflicted: {
    backgroundColor: colors.dangerBgStrong,
    color: colors.dangerText,
  },
  fileLabelCol: {
    flex: 1,
    minWidth: 0,
    display: "flex",
    flexDirection: "column",
  },
  fileName: {
    fontWeight: 500,
    overflow: "hidden",
    textOverflow: "ellipsis",
    whiteSpace: "nowrap",
  },
  fileDir: {
    fontSize: 10,
    color: colors.textMuted,
    overflow: "hidden",
    textOverflow: "ellipsis",
    whiteSpace: "nowrap",
  },
  fileStats: {
    flexShrink: 0,
    display: "flex",
    alignItems: "center",
    gap: 4,
    fontFamily: fonts.mono,
    fontSize: 11,
  },
  emptyFilter: {
    margin: 8,
    fontSize: 12,
    color: colors.textMuted,
  },
  diffPane: {
    flex: 1,
    minWidth: 0,
    minHeight: 0,
    display: "flex",
    flexDirection: "column",
    backgroundColor: colors.bgApp,
    overflow: "hidden",
  },
  diffHeader: {
    flexShrink: 0,
    display: "flex",
    alignItems: "center",
    justifyContent: "space-between",
    gap: 12,
    paddingBlock: 8,
    paddingInline: 14,
    borderBottomWidth: 1,
    borderBottomStyle: "solid",
    borderBottomColor: colors.border,
    backgroundColor: colors.bgSurface,
  },
  diffFileMeta: {
    minWidth: 0,
    display: "flex",
    alignItems: "center",
    gap: 8,
  },
  diffFilePath: {
    fontFamily: fonts.mono,
    fontSize: 12,
    fontWeight: 600,
    overflow: "hidden",
    textOverflow: "ellipsis",
    whiteSpace: "nowrap",
  },
  diffHeaderActions: {
    flexShrink: 0,
    display: "flex",
    alignItems: "center",
    gap: 8,
  },
  copyBtn: {
    paddingBlock: 3,
    paddingInline: 8,
    fontSize: 11,
  },
  bannerWarning: {
    flexShrink: 0,
    paddingBlock: 7,
    paddingInline: 14,
    backgroundColor: colors.warningBg,
    borderBottomWidth: 1,
    borderBottomStyle: "solid",
    borderBottomColor: colors.warningBorder,
    color: colors.warningText,
    fontSize: 12,
  },
  bannerError: {
    flexShrink: 0,
    paddingBlock: 7,
    paddingInline: 14,
    backgroundColor: colors.dangerBgSoft,
    borderBottomWidth: 1,
    borderBottomStyle: "solid",
    borderBottomColor: colors.dangerBorderStrong,
    color: colors.dangerText,
    fontSize: 12,
  },
  diffBodyScroll: {
    flex: 1,
    minHeight: 0,
    overflow: "auto",
  },
  diffTable: {
    minWidth: "100%",
    width: "max-content",
    fontFamily: fonts.mono,
    fontSize: 12,
    lineHeight: 1.5,
  },
  hunkHeader: {
    paddingBlock: 4,
    paddingInline: 12,
    backgroundColor: colors.diffHunkBg,
    color: colors.diffHunkText,
    borderTopWidth: 1,
    borderTopStyle: "solid",
    borderTopColor: colors.border,
    borderBottomWidth: 1,
    borderBottomStyle: "solid",
    borderBottomColor: colors.border,
    whiteSpace: "pre",
  },
  diffRow: {
    display: "flex",
    alignItems: "stretch",
  },
  diffRowAdd: {
    backgroundColor: colors.diffAddBg,
    color: colors.diffAddText,
  },
  diffRowDelete: {
    backgroundColor: colors.diffDelBg,
    color: colors.diffDelText,
  },
  diffRowMeta: {
    color: colors.textMuted,
    fontStyle: "italic",
  },
  diffGutter: {
    flexShrink: 0,
    width: 48,
    paddingBlock: 0,
    paddingInline: 8,
    textAlign: "right",
    color: colors.textMuted,
    userSelect: "none",
    borderRightWidth: 1,
    borderRightStyle: "solid",
    borderRightColor: colors.border,
  },
  diffGutterAdd: {
    backgroundColor: colors.diffAddGutterBg,
  },
  diffGutterDelete: {
    backgroundColor: colors.diffDelGutterBg,
  },
  diffSign: {
    flexShrink: 0,
    width: 20,
    textAlign: "center",
    userSelect: "none",
  },
  diffCode: {
    margin: 0,
    paddingRight: 16,
    fontFamily: "inherit",
    whiteSpace: "pre",
  },
  metaHeadersList: {
    margin: 0,
    paddingBlock: 12,
    paddingInline: 14,
    fontFamily: fonts.mono,
    fontSize: 12,
    color: colors.textSecondary,
    whiteSpace: "pre-wrap",
  },
})

const kindStyle = (kind: GitFileChangeKind) => {
  switch (kind) {
    case "modified":
    case "typechange":
      return styles.kindModified
    case "added":
      return styles.kindAdded
    case "deleted":
      return styles.kindDeleted
    case "renamed":
    case "copied":
      return styles.kindRenamed
    case "untracked":
      return styles.kindUntracked
    case "conflicted":
      return styles.kindConflicted
  }
}

const rowToneStyle = (kind: DiffLineKind) => {
  switch (kind) {
    case "add":
      return styles.diffRowAdd
    case "delete":
      return styles.diffRowDelete
    case "meta":
      return styles.diffRowMeta
    case "context":
      return false
  }
}

const gutterToneStyle = (kind: DiffLineKind) => {
  switch (kind) {
    case "add":
      return styles.diffGutterAdd
    case "delete":
      return styles.diffGutterDelete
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

      return h.header.attrs(stylex.attrs(styles.header)).children(
        h.div.attrs(stylex.attrs(styles.headerLeft)).children(
          h.h2.attrs(stylex.attrs(styles.headerTitle)).children(h.props.title),
          branchLabel !== null && h.span.attrs(stylex.attrs(styles.branchPill)).children(branchLabel),
          statusValue !== null &&
            statusValue.upstream !== null &&
            (statusValue.ahead > 0 || statusValue.behind > 0) &&
            h.span
              .attr("title", `Upstream ${statusValue.upstream}`)
              .attrs(stylex.attrs(styles.infoPill))
              .children(
                [
                  statusValue.ahead > 0 ? `↑${statusValue.ahead}` : "",
                  statusValue.behind > 0 ? `↓${statusValue.behind}` : "",
                ].filter((s) => s !== "").join(" "),
              ),
          statusValue !== null &&
            statusValue.baseBranch !== null &&
            statusValue.commitsAheadOfBase > 0 &&
            h.span.attrs(stylex.attrs(styles.infoPill)).children(
              `+${statusValue.commitsAheadOfBase} commit${statusValue.commitsAheadOfBase === 1 ? "" : "s"} vs ${statusValue.baseBranch}`,
            ),
        ),
        h.div.attrs(stylex.attrs(styles.headerRight)).children(
          statusValue !== null &&
            h.div.attrs(stylex.attrs(styles.summaryStats)).children(
              h.span(`${fileCount} file${fileCount === 1 ? "" : "s"}`),
              totalAdd > 0 && h.span.attrs(stylex.attrs(styles.statAdd)).children(`+${totalAdd}`),
              totalDel > 0 && h.span.attrs(stylex.attrs(styles.statDel)).children(`-${totalDel}`),
            ),
          h.button
            .attr("type", "button")
            .attr("aria-label", "Refresh git status")
            .attrs(stylex.attrs(sharedStyles.btn, sharedStyles.btnSecondary, styles.refreshBtn))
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
        .attrs(stylex.attrs(styles.fileItem, isSelected && styles.fileItemActive))
        .on("click", GitDiffPanelMessage.SelectedFile({ file: entry.file, scope: entry.scope }))
        .children(
          h.span.attrs(stylex.attrs(styles.kindBadge, kindStyle(entry.kind))).children(changeKindCode(entry.kind)),
          h.span.attrs(stylex.attrs(styles.fileLabelCol)).children(
            h.span.attrs(stylex.attrs(styles.fileName)).children(parts.name),
            dirLabel !== null && dirLabel !== "" && h.span.attrs(stylex.attrs(styles.fileDir)).children(dirLabel),
          ),
          h.span.attrs(stylex.attrs(styles.fileStats)).children(
            entry.binary
              ? h.span("bin")
              : [
                entry.additions !== null && entry.additions > 0 &&
                  h.span.attrs(stylex.attrs(styles.statAdd)).children(`+${entry.additions}`),
                entry.deletions !== null && entry.deletions > 0 &&
                  h.span.attrs(stylex.attrs(styles.statDel)).children(`-${entry.deletions}`),
              ],
          ),
        )
    }

    const renderDiffContent = (activeEntry: DiffFileEntry | undefined) => {
      if (activeEntry === undefined) {
        return h.div.attrs(stylex.attrs(styles.centerState)).children(
          h.p.attrs(stylex.attrs(styles.centerText)).children("Select a file to inspect its diff."),
        )
      }

      const displayPath = activeEntry.origPath !== null
        ? `${activeEntry.origPath} → ${activeEntry.file}`
        : activeEntry.file

      return h.div.attrs(stylex.attrs(styles.diffPane)).children(
        h.div.attrs(stylex.attrs(styles.diffHeader)).children(
          h.div.attrs(stylex.attrs(styles.diffFileMeta)).children(
            h.span.attr("title", displayPath).attrs(stylex.attrs(styles.diffFilePath)).children(displayPath),
            h.span.attrs(stylex.attrs(sharedStyles.badge)).children(activeEntry.scope),
          ),
          h.div.attrs(stylex.attrs(styles.diffHeaderActions)).children(
            !activeEntry.binary && activeEntry.additions !== null && activeEntry.additions > 0 &&
              h.span.attrs(stylex.attrs(styles.statAdd, styles.fileStats)).children(`+${activeEntry.additions}`),
            !activeEntry.binary && activeEntry.deletions !== null && activeEntry.deletions > 0 &&
              h.span.attrs(stylex.attrs(styles.statDel, styles.fileStats)).children(`-${activeEntry.deletions}`),
            h.button
              .attr("type", "button")
              .attr("aria-label", "Copy file path")
              .attrs(stylex.attrs(sharedStyles.btn, sharedStyles.btnSecondary, styles.copyBtn))
              .on("click", GitDiffPanelMessage.ClickedCopyFilePath({ file: activeEntry.file }))
              .children(model.copiedFile === activeEntry.file ? "Copied" : "Copy path"),
          ),
        ),
        model.copyError !== null &&
          h.div.attr("role", "alert").attrs(stylex.attrs(styles.bannerError)).children(model.copyError),
        AsyncResult.match(h.queries.diff, {
          onInitial: () =>
            h.div.attrs(stylex.attrs(styles.centerState)).children(
              h.p.attrs(stylex.attrs(styles.centerText)).children("Loading diff…"),
            ),
          onFailure: ({ cause }) =>
            h.div.attr("role", "alert").attrs(stylex.attrs(styles.centerState)).children(
              h.h3.attrs(stylex.attrs(styles.centerHeading)).children("Could not load diff"),
              h.p.attrs(stylex.attrs(styles.centerText)).children(failureMessage(cause)),
            ),
          onSuccess: ({ value }) => {
            const parsed = parseUnifiedDiff(value.patch)
            const isBinary = value.binary || parsed.isBinary
            return [
              value.truncated &&
                h.div.attrs(stylex.attrs(styles.bannerWarning)).children(
                  "Diff truncated to 256 KB. Open the file in an editor to inspect the full change.",
                ),
              isBinary
                ? h.div.attrs(stylex.attrs(styles.centerState)).children(
                  h.h3.attrs(stylex.attrs(styles.centerHeading)).children("Binary file changed"),
                  h.p.attrs(stylex.attrs(styles.centerText)).children("Text diff preview is unavailable for binary files."),
                )
                : parsed.hunks.length === 0
                ? h.div.attrs(stylex.attrs(styles.diffBodyScroll)).children(
                  parsed.headers.length > 0 &&
                    h.pre.attrs(stylex.attrs(styles.metaHeadersList)).children(parsed.headers.join("\n")),
                  h.div.attrs(stylex.attrs(styles.centerState)).children(
                    h.p.attrs(stylex.attrs(styles.centerText)).children(
                      parsed.headers.length > 0 ? "No text line changes." : "No diff available.",
                    ),
                  ),
                )
                : h.div.attrs(stylex.attrs(styles.diffBodyScroll)).children(
                  h.div.attr("data-testid", "diff-lines").attrs(stylex.attrs(styles.diffTable)).children(
                    parsed.hunks.map((hunk, hunkIndex) =>
                      h.div.key(`hunk-${hunkIndex}`).children(
                        h.div.attrs(stylex.attrs(styles.hunkHeader)).children(hunk.header),
                        hunk.lines.map((line, lineIndex) =>
                          h.div
                            .key(`line-${hunkIndex}-${lineIndex}`)
                            .attrs(stylex.attrs(styles.diffRow, rowToneStyle(line.kind)))
                            .children(
                              h.span
                                .attrs(stylex.attrs(styles.diffGutter, gutterToneStyle(line.kind)))
                                .children(line.oldLine !== null ? String(line.oldLine) : ""),
                              h.span
                                .attrs(stylex.attrs(styles.diffGutter, gutterToneStyle(line.kind)))
                                .children(line.newLine !== null ? String(line.newLine) : ""),
                              h.span.attrs(stylex.attrs(styles.diffSign)).children(hunk.combined ? "" : lineSign(line.kind)),
                              h.pre.attrs(stylex.attrs(styles.diffCode)).children(line.text),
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

    return h.section.attrs(stylex.attrs(styles.panel)).children(
      renderSummaryHeader(),
      AsyncResult.match(statusResult, {
        onInitial: () =>
          h.div.attrs(stylex.attrs(styles.centerState)).children(
            h.p.attrs(stylex.attrs(styles.centerText)).children(
              h.props.connected ? "Loading git status…" : "Waiting for server connection…",
            ),
          ),
        onFailure: ({ cause }) =>
          h.div.attr("role", "alert").attrs(stylex.attrs(styles.centerState)).children(
            h.h3.attrs(stylex.attrs(styles.centerHeading)).children("Could not load git status"),
            h.p.attrs(stylex.attrs(styles.centerText)).children(failureMessage(cause)),
            h.button
              .attr("type", "button")
              .attrs(stylex.attrs(sharedStyles.btn, sharedStyles.btnSecondary))
              .disabled(!h.props.connected)
              .on("click", GitDiffPanelMessage.ClickedRefresh())
              .children("Retry"),
          ),
        onSuccess: ({ value }) => {
          const grouped = buildDiffEntries(value)
          if (grouped.all.length === 0) {
            return h.div.attrs(stylex.attrs(styles.centerState)).children(
              h.h3.attrs(stylex.attrs(styles.centerHeading)).children("Working tree is clean"),
              h.p.attrs(stylex.attrs(styles.centerText)).children(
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
              h.div.key("files-truncated").attrs(stylex.attrs(styles.bannerWarning)).children(
                `Showing first ${value.files.length} of ${value.totalFiles} changed files. Check .gitignore or open the worktree in an editor.`,
              ),
            h.div.key("split").attrs(stylex.attrs(styles.split)).children(
              h.aside.attr("aria-label", "Changed files").attrs(stylex.attrs(styles.fileSidebar)).children(
                h.div.attrs(stylex.attrs(styles.filterBox)).children(
                  h.input
                    .attrs({
                      type: "search",
                      "aria-label": "Filter changed files",
                      placeholder: "Filter files…",
                      spellcheck: "false",
                    })
                    .attrs(stylex.attrs(sharedStyles.input, styles.filterInput))
                    .value(model.filter)
                    .on("input", ({ value }) => GitDiffPanelMessage.UpdatedFilter({ filter: value })),
                ),
                h.div.attrs(stylex.attrs(styles.fileListScroll)).children(
                  stagedFiltered.length === 0 && unstagedFiltered.length === 0
                    ? h.p.attrs(stylex.attrs(styles.emptyFilter)).children("No matching files")
                    : [
                      stagedFiltered.length > 0 &&
                        h.div.key("staged-group").attrs(stylex.attrs(styles.groupSection)).children(
                          h.div.attrs(stylex.attrs(styles.groupHeading)).children(`Staged (${stagedFiltered.length})`),
                          stagedFiltered.map((entry) => renderFileEntry(entry, activeEntry)),
                        ),
                      unstagedFiltered.length > 0 &&
                        h.div.key("unstaged-group").attrs(stylex.attrs(styles.groupSection)).children(
                          h.div.attrs(stylex.attrs(styles.groupHeading)).children(`Changes (${unstagedFiltered.length})`),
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
