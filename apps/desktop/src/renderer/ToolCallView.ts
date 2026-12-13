import * as stylex from "@stylexjs/stylex"
import type { Html } from "effect/ui/html"
import { type DiffLineKind, parseUnifiedDiff } from "./DiffParser"
import { sharedStyles } from "./sharedStyles"
import { colors, fonts } from "./tokens.stylex"
import {
  formatToolPath,
  type ParsedToolInput,
  parseToolInput,
  type TextDiffRow,
} from "./ToolCallParser"

const MAX_WRITE_PREVIEW_LINES = 400

const styles = stylex.create({
  root: {
    display: "flex",
    flexDirection: "column",
    gap: 6,
  },
  frame: {
    backgroundColor: colors.bgInput,
    borderWidth: 1,
    borderStyle: "solid",
    borderColor: colors.border,
    borderRadius: 6,
    overflow: "hidden",
  },
  frameHeader: {
    display: "flex",
    alignItems: "center",
    justifyContent: "space-between",
    gap: 8,
    paddingBlock: 5,
    paddingInline: 10,
    backgroundColor: colors.bgElevated,
    borderBottomWidth: 1,
    borderBottomStyle: "solid",
    borderBottomColor: colors.border,
  },
  headerLeft: {
    minWidth: 0,
    display: "flex",
    alignItems: "center",
    flexWrap: "wrap",
    gap: 6,
  },
  headerRight: {
    flexShrink: 0,
    display: "flex",
    alignItems: "center",
    gap: 6,
  },
  filePath: {
    fontFamily: fonts.mono,
    fontSize: 12,
    fontWeight: 600,
    color: colors.textPrimary,
    overflow: "hidden",
    textOverflow: "ellipsis",
    whiteSpace: "nowrap",
  },
  pillsRow: {
    display: "flex",
    flexWrap: "wrap",
    alignItems: "center",
    gap: 6,
  },
  compactCard: {
    backgroundColor: colors.bgInput,
    borderWidth: 1,
    borderStyle: "solid",
    borderColor: colors.border,
    borderRadius: 6,
    paddingBlock: 7,
    paddingInline: 10,
    display: "flex",
    flexDirection: "column",
    gap: 6,
  },
  compactRow: {
    display: "flex",
    flexWrap: "wrap",
    alignItems: "center",
    gap: 6,
    minWidth: 0,
  },
  pill: {
    fontFamily: fonts.mono,
    fontSize: 11,
    paddingBlock: 1,
    paddingInline: 6,
    borderRadius: 4,
    backgroundColor: colors.bgElevated,
    borderWidth: 1,
    borderStyle: "solid",
    borderColor: colors.border,
    color: colors.textSecondary,
    whiteSpace: "nowrap",
  },
  pillWarning: {
    backgroundColor: colors.warningBg,
    borderColor: colors.warningBorder,
    color: colors.warningText,
  },
  pillDanger: {
    backgroundColor: colors.dangerBgSoft,
    borderColor: colors.dangerBorderStrong,
    color: colors.dangerText,
  },
  statAdd: {
    fontFamily: fonts.mono,
    fontSize: 11,
    fontWeight: 600,
    color: colors.successText,
  },
  statDel: {
    fontFamily: fonts.mono,
    fontSize: 11,
    fontWeight: 600,
    color: colors.dangerText,
  },
  description: {
    fontSize: 12,
    color: colors.textSecondary,
    overflowWrap: "anywhere",
  },
  bashBox: {
    backgroundColor: colors.bgInput,
    borderWidth: 1,
    borderStyle: "solid",
    borderColor: colors.border,
    borderRadius: 6,
    paddingBlock: 8,
    paddingInline: 10,
    display: "flex",
    alignItems: "flex-start",
    gap: 8,
    fontFamily: fonts.mono,
    fontSize: 12,
    lineHeight: 1.45,
    maxHeight: 260,
    overflowY: "auto",
  },
  bashPrompt: {
    color: colors.accent,
    fontWeight: 700,
    userSelect: "none",
    flexShrink: 0,
  },
  bashCommand: {
    margin: 0,
    fontFamily: "inherit",
    color: colors.textPrimary,
    whiteSpace: "pre-wrap",
    overflowWrap: "anywhere",
    minWidth: 0,
    flex: 1,
  },
  diffScroll: {
    maxHeight: 280,
    overflow: "auto",
  },
  diffTable: {
    minWidth: "100%",
    width: "max-content",
    fontFamily: fonts.mono,
    fontSize: 12,
    lineHeight: 1.45,
  },
  diffSubheader: {
    display: "flex",
    alignItems: "center",
    gap: 6,
    paddingBlock: 3,
    paddingInline: 10,
    fontFamily: fonts.mono,
    fontSize: 11,
    color: colors.textSecondary,
    backgroundColor: colors.bgSurface,
    borderTopWidth: 1,
    borderTopStyle: "solid",
    borderTopColor: colors.border,
    borderBottomWidth: 1,
    borderBottomStyle: "solid",
    borderBottomColor: colors.border,
  },
  diffHunkHeader: {
    paddingBlock: 3,
    paddingInline: 10,
    backgroundColor: colors.diffHunkBg,
    color: colors.diffHunkText,
    fontSize: 11,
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
  diffRowContext: {
    color: colors.textSecondary,
  },
  diffRowMeta: {
    color: colors.textMuted,
    fontStyle: "italic",
  },
  diffSign: {
    flexShrink: 0,
    width: 22,
    textAlign: "center",
    whiteSpace: "pre",
    userSelect: "none",
    color: colors.textMuted,
    borderRightWidth: 1,
    borderRightStyle: "solid",
    borderRightColor: colors.border,
  },
  diffSignAdd: {
    backgroundColor: colors.diffAddGutterBg,
    color: colors.diffAddText,
  },
  diffSignDelete: {
    backgroundColor: colors.diffDelGutterBg,
    color: colors.diffDelText,
  },
  diffCode: {
    margin: 0,
    paddingBlock: 0,
    paddingInline: 8,
    fontFamily: "inherit",
    whiteSpace: "pre",
  },
  diffInlineAdd: {
    backgroundColor: colors.diffAddInlineBg,
    borderRadius: 2,
  },
  diffInlineDel: {
    backgroundColor: colors.diffDelInlineBg,
    borderRadius: 2,
  },
  diffCollapsed: {
    paddingBlock: 2,
    paddingInline: 10,
    fontSize: 11,
    color: colors.textMuted,
    backgroundColor: colors.bgSurface,
    borderTopWidth: 1,
    borderTopStyle: "solid",
    borderTopColor: colors.border,
    borderBottomWidth: 1,
    borderBottomStyle: "solid",
    borderBottomColor: colors.border,
    userSelect: "none",
  },
  embeddedCodeBlock: {
    borderWidth: 0,
    borderStyle: "none",
    borderRadius: 0,
    maxHeight: 260,
  },
  truncatedNote: {
    paddingBlock: 5,
    paddingInline: 10,
    fontSize: 11,
    color: colors.textMuted,
    borderTopWidth: 1,
    borderTopStyle: "solid",
    borderTopColor: colors.border,
    backgroundColor: colors.bgSurface,
  },
  inlineCode: {
    fontFamily: fonts.mono,
    fontSize: 12,
    backgroundColor: colors.bgElevated,
    borderWidth: 1,
    borderStyle: "solid",
    borderColor: colors.border,
    borderRadius: 4,
    paddingBlock: 1,
    paddingInline: 6,
    overflowWrap: "anywhere",
  },
  bodySection: {
    paddingBlock: 8,
    paddingInline: 10,
    display: "flex",
    flexDirection: "column",
    gap: 6,
  },
  promptPre: {
    margin: 0,
    fontFamily: "inherit",
    fontSize: 12,
    lineHeight: 1.45,
    color: colors.textSecondary,
    whiteSpace: "pre-wrap",
    overflowWrap: "anywhere",
    maxHeight: 180,
    overflowY: "auto",
  },
  todoList: {
    margin: 0,
    paddingBlock: 6,
    paddingInline: 10,
    listStyle: "none",
    display: "flex",
    flexDirection: "column",
    gap: 4,
  },
  todoItem: {
    display: "flex",
    alignItems: "baseline",
    gap: 8,
    fontSize: 12,
    lineHeight: 1.4,
  },
  todoMarker: {
    flexShrink: 0,
    width: 14,
    textAlign: "center",
    fontFamily: fonts.mono,
    fontWeight: 700,
  },
  todoDone: {
    color: colors.successText,
  },
  todoActive: {
    color: colors.runningText,
  },
  todoFailed: {
    color: colors.dangerText,
  },
  todoMuted: {
    color: colors.textMuted,
  },
  questionList: {
    display: "flex",
    flexDirection: "column",
    gap: 10,
    paddingBlock: 8,
    paddingInline: 10,
  },
  questionBlock: {
    display: "flex",
    flexDirection: "column",
    gap: 6,
  },
  questionTitleRow: {
    display: "flex",
    flexWrap: "wrap",
    alignItems: "center",
    gap: 6,
  },
  questionTitle: {
    fontSize: 12,
    fontWeight: 600,
    color: colors.textPrimary,
  },
  questionOptions: {
    display: "flex",
    flexDirection: "column",
    gap: 4,
    paddingLeft: 4,
  },
  questionOptionRow: {
    display: "flex",
    flexWrap: "wrap",
    alignItems: "baseline",
    gap: 6,
    fontSize: 12,
  },
  questionOptionChosen: {
    color: colors.successText,
    fontWeight: 600,
  },
  rawDetails: {
    display: "flex",
    flexDirection: "column",
    gap: 4,
  },
  rawSummary: {
    fontSize: 11,
    color: colors.textMuted,
    cursor: "pointer",
    userSelect: "none",
  },
})

const formatTimeout = (ms: number): string => {
  if (ms >= 1000) {
    const secs = ms / 1000
    return Number.isInteger(secs) ? `${secs}s` : `${secs.toFixed(1)}s`
  }
  return `${ms}ms`
}

const patchRowTone = (kind: DiffLineKind) => {
  switch (kind) {
    case "add":
      return styles.diffRowAdd
    case "delete":
      return styles.diffRowDelete
    case "meta":
      return styles.diffRowMeta
    case "context":
      return styles.diffRowContext
  }
}

const patchSignTone = (kind: DiffLineKind) => {
  switch (kind) {
    case "add":
      return styles.diffSignAdd
    case "delete":
      return styles.diffSignDelete
    default:
      return false
  }
}

const patchLineSign = (kind: DiffLineKind): string => {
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

const todoMarkerInfo = (status: string) => {
  switch (status) {
    case "completed":
    case "done":
      return { symbol: "✓", tone: styles.todoDone }
    case "in_progress":
      return { symbol: "●", tone: styles.todoActive }
    case "failed":
      return { symbol: "✕", tone: styles.todoFailed }
    case "skipped":
      return { symbol: "–", tone: styles.todoMuted }
    default:
      return { symbol: "○", tone: styles.todoMuted }
  }
}

function renderTextDiffRow<Msg>(
  h: Html.H<Msg>,
  row: TextDiffRow,
  key: string,
) {
  if (row._tag === "Collapsed") {
    return h.div
      .key(key)
      .attrs(stylex.attrs(styles.diffCollapsed))
      .children(`⋯ ${row.count} unchanged line${row.count === 1 ? "" : "s"}`)
  }

  const rowTone = row.kind === "add"
    ? styles.diffRowAdd
    : row.kind === "delete"
    ? styles.diffRowDelete
    : styles.diffRowContext
  const signTone = row.kind === "add"
    ? styles.diffSignAdd
    : row.kind === "delete"
    ? styles.diffSignDelete
    : false
  const inlineTone = row.kind === "add"
    ? styles.diffInlineAdd
    : row.kind === "delete"
    ? styles.diffInlineDel
    : false
  const sign = row.kind === "add" ? "+" : row.kind === "delete" ? "-" : " "

  return h.div
    .key(key)
    .attr("data-diff-kind", row.kind)
    .attrs(stylex.attrs(styles.diffRow, rowTone))
    .children(
      h.span.attrs(stylex.attrs(styles.diffSign, signTone)).children(sign),
      h.pre.attrs(stylex.attrs(styles.diffCode)).children(
        row.segments !== undefined
          ? row.segments.map((seg, segIdx) =>
            seg.changed
              ? h.span.key(`seg-${segIdx}`).attrs(stylex.attrs(inlineTone)).children(seg.text)
              : seg.text
          )
          : row.text,
      ),
    )
}

/** Renders a structured view of tool inputs (diffs, commands, file paths, etc.) with a raw JSON toggle. */
export function renderToolInput<Msg>(
  h: Html.H<Msg>,
  options: {
    readonly toolName: string
    readonly inputJson: string
    readonly cwd?: string | undefined
    readonly parsed?: ParsedToolInput | undefined
  },
) {
  const parsed = options.parsed ?? parseToolInput(options.toolName, options.inputJson)
  const { cwd } = options

  if (parsed._tag === "Raw") {
    return h.pre.attrs(stylex.attrs(sharedStyles.codeBlock)).children(h.code(parsed.inputJson))
  }

  let primaryView

  switch (parsed._tag) {
    case "Bash": {
      const hasPills = parsed.dangerouslyDisableSandbox ||
        parsed.background ||
        parsed.timeoutMs !== null ||
        parsed.cwd !== null ||
        parsed.allowedDomains.length > 0

      primaryView = h.div.attrs(stylex.attrs(styles.root)).children(
        parsed.description !== null &&
          h.div.attrs(stylex.attrs(styles.description)).children(parsed.description),
        hasPills &&
          h.div.attrs(stylex.attrs(styles.pillsRow)).children(
            parsed.dangerouslyDisableSandbox &&
              h.span.attrs(stylex.attrs(styles.pill, styles.pillDanger)).children("no sandbox"),
            parsed.background && h.span.attrs(stylex.attrs(styles.pill)).children("background"),
            parsed.timeoutMs !== null &&
              h.span.attrs(stylex.attrs(styles.pill)).children(`timeout ${formatTimeout(parsed.timeoutMs)}`),
            parsed.cwd !== null &&
              h.span.attr("title", parsed.cwd).attrs(stylex.attrs(styles.pill)).children(
                `cwd: ${formatToolPath(parsed.cwd, cwd)}`,
              ),
            parsed.allowedDomains.length > 0 &&
              h.span.attrs(stylex.attrs(styles.pill)).children(`domains: ${parsed.allowedDomains.join(", ")}`),
          ),
        h.div.attr("data-testid", "tool-bash-command").attrs(stylex.attrs(styles.bashBox)).children(
          h.span.attr("aria-hidden", "true").attrs(stylex.attrs(styles.bashPrompt)).children("$"),
          h.pre.attrs(stylex.attrs(styles.bashCommand)).children(h.code(parsed.command)),
        ),
      )
      break
    }

    case "Edit": {
      const displayPath = parsed.filePath !== null ? formatToolPath(parsed.filePath, cwd) : null
      const singleReplaceAll = parsed.edits.length === 1 && parsed.edits[0]?.replaceAll === true
      const showHeader = displayPath !== null ||
        singleReplaceAll ||
        parsed.edits.length > 1 ||
        parsed.totalAdditions > 0 ||
        parsed.totalDeletions > 0

      primaryView = h.div.attr("data-testid", "tool-edit-diff").attrs(stylex.attrs(styles.frame)).children(
        showHeader &&
          h.div.attrs(stylex.attrs(styles.frameHeader)).children(
            h.div.attrs(stylex.attrs(styles.headerLeft)).children(
              displayPath !== null &&
                h.span
                  .attr("title", parsed.filePath!)
                  .attrs(stylex.attrs(styles.filePath))
                  .children(displayPath),
              singleReplaceAll &&
                h.span.attrs(stylex.attrs(styles.pill, styles.pillWarning)).children("replace all"),
              parsed.edits.length > 1 &&
                h.span.attrs(stylex.attrs(styles.pill)).children(`${parsed.edits.length} edits`),
            ),
            h.div.attrs(stylex.attrs(styles.headerRight)).children(
              parsed.totalAdditions > 0 &&
                h.span.attrs(stylex.attrs(styles.statAdd)).children(`+${parsed.totalAdditions}`),
              parsed.totalDeletions > 0 &&
                h.span.attrs(stylex.attrs(styles.statDel)).children(`-${parsed.totalDeletions}`),
            ),
          ),
        h.div.attrs(stylex.attrs(styles.diffScroll)).children(
          parsed.edits.map((edit, editIndex) =>
            h.div.key(`edit-${editIndex}`).children(
              parsed.edits.length > 1 &&
                h.div.attrs(stylex.attrs(styles.diffSubheader)).children(
                  h.span(`Edit ${editIndex + 1} of ${parsed.edits.length}`),
                  edit.replaceAll &&
                    h.span.attrs(stylex.attrs(styles.pill, styles.pillWarning)).children("replace all"),
                ),
              h.div.attrs(stylex.attrs(styles.diffTable)).children(
                edit.diff.rows.length === 0
                  ? h.div.attrs(stylex.attrs(styles.diffCollapsed)).children("(empty edit)")
                  : edit.diff.rows.map((row, rowIndex) =>
                    renderTextDiffRow(h, row, `row-${editIndex}-${rowIndex}`)
                  ),
              ),
            )
          ),
        ),
      )
      break
    }

    case "Patch": {
      const unified = parseUnifiedDiff(parsed.patch)
      const displayPath = parsed.filePath !== null ? formatToolPath(parsed.filePath, cwd) : null

      primaryView = h.div.attr("data-testid", "tool-patch-diff").attrs(stylex.attrs(styles.frame)).children(
        displayPath !== null &&
          h.div.attrs(stylex.attrs(styles.frameHeader)).children(
            h.span.attr("title", parsed.filePath!).attrs(stylex.attrs(styles.filePath)).children(displayPath),
          ),
        unified.hunks.length > 0
          ? h.div.attrs(stylex.attrs(styles.diffScroll)).children(
            h.div.attrs(stylex.attrs(styles.diffTable)).children(
              unified.hunks.map((hunk, hunkIndex) =>
                h.div.key(`hunk-${hunkIndex}`).children(
                  h.div.attrs(stylex.attrs(styles.diffHunkHeader)).children(hunk.header),
                  hunk.lines.map((line, lineIndex) =>
                    h.div
                      .key(`line-${hunkIndex}-${lineIndex}`)
                      .attrs(stylex.attrs(styles.diffRow, patchRowTone(line.kind)))
                      .children(
                        h.span
                          .attrs(stylex.attrs(styles.diffSign, patchSignTone(line.kind)))
                          .children(hunk.combined ? "" : patchLineSign(line.kind)),
                        h.pre.attrs(stylex.attrs(styles.diffCode)).children(line.text),
                      )
                  ),
                )
              ),
            ),
          )
          : h.pre.attrs(stylex.attrs(sharedStyles.codeBlock, styles.embeddedCodeBlock)).children(h.code(parsed.patch)),
      )
      break
    }

    case "Write": {
      const displayPath = formatToolPath(parsed.filePath, cwd)
      let previewText: string | null = null
      let truncatedCount = 0
      if (parsed.content !== null) {
        const lines = parsed.content.replace(/\r\n/g, "\n").split("\n")
        if (lines.length > MAX_WRITE_PREVIEW_LINES) {
          truncatedCount = lines.length - MAX_WRITE_PREVIEW_LINES
          previewText = lines.slice(0, MAX_WRITE_PREVIEW_LINES).join("\n")
        } else {
          previewText = parsed.content
        }
      }

      primaryView = h.div.attr("data-testid", "tool-write-preview").attrs(stylex.attrs(styles.frame)).children(
        h.div.attrs(stylex.attrs(styles.frameHeader)).children(
          h.div.attrs(stylex.attrs(styles.headerLeft)).children(
            h.span.attr("title", parsed.filePath).attrs(stylex.attrs(styles.filePath)).children(displayPath),
          ),
          h.div.attrs(stylex.attrs(styles.headerRight)).children(
            parsed.append && h.span.attrs(stylex.attrs(styles.pill, styles.pillWarning)).children("append"),
            parsed.overwrite && h.span.attrs(stylex.attrs(styles.pill, styles.pillWarning)).children("overwrite"),
            parsed.lineCount !== null &&
              h.span.attrs(stylex.attrs(styles.pill)).children(
                `${parsed.lineCount} line${parsed.lineCount === 1 ? "" : "s"}`,
              ),
          ),
        ),
        previewText !== null &&
          h.pre.attrs(stylex.attrs(sharedStyles.codeBlock, styles.embeddedCodeBlock)).children(h.code(previewText)),
        truncatedCount > 0 &&
          h.div.attrs(stylex.attrs(styles.truncatedNote)).children(
            `… ${truncatedCount} more line${truncatedCount === 1 ? "" : "s"}`,
          ),
      )
      break
    }

    case "Read": {
      const displayPath = formatToolPath(parsed.filePath, cwd)
      const rangeLabel = parsed.startLine !== null || parsed.endLine !== null
        ? `L${parsed.startLine ?? 1}${parsed.endLine !== null ? `-${parsed.endLine}` : "+"}`
        : null

      primaryView = h.div.attr("data-testid", "tool-read-ref").attrs(stylex.attrs(styles.compactCard)).children(
        h.div.attrs(stylex.attrs(styles.compactRow)).children(
          h.span.attr("title", parsed.filePath).attrs(stylex.attrs(styles.inlineCode)).children(displayPath),
          rangeLabel !== null && h.span.attrs(stylex.attrs(styles.pill)).children(rangeLabel),
          parsed.offset !== null && h.span.attrs(stylex.attrs(styles.pill)).children(`offset ${parsed.offset}`),
          parsed.limit !== null && h.span.attrs(stylex.attrs(styles.pill)).children(`limit ${parsed.limit}`),
          parsed.pages !== null && h.span.attrs(stylex.attrs(styles.pill)).children(`pages ${parsed.pages}`),
        ),
      )
      break
    }

    case "Grep": {
      const hasPills = parsed.glob !== null ||
        parsed.fileType !== null ||
        parsed.caseInsensitive ||
        parsed.multiline ||
        parsed.outputMode !== null

      primaryView = h.div.attr("data-testid", "tool-grep").attrs(stylex.attrs(styles.compactCard)).children(
        h.div.attrs(stylex.attrs(styles.compactRow)).children(
          h.code.attrs(stylex.attrs(styles.inlineCode)).children(parsed.pattern),
          parsed.path !== null &&
            h.span
              .attr("title", parsed.path)
              .attrs(stylex.attrs(styles.description))
              .children(`in ${formatToolPath(parsed.path, cwd)}`),
        ),
        hasPills &&
          h.div.attrs(stylex.attrs(styles.pillsRow)).children(
            parsed.glob !== null && h.span.attrs(stylex.attrs(styles.pill)).children(`glob: ${parsed.glob}`),
            parsed.fileType !== null && h.span.attrs(stylex.attrs(styles.pill)).children(`type: ${parsed.fileType}`),
            parsed.caseInsensitive && h.span.attrs(stylex.attrs(styles.pill)).children("ignore case"),
            parsed.multiline && h.span.attrs(stylex.attrs(styles.pill)).children("multiline"),
            parsed.outputMode !== null && h.span.attrs(stylex.attrs(styles.pill)).children(parsed.outputMode),
          ),
      )
      break
    }

    case "Glob":
      primaryView = h.div.attr("data-testid", "tool-glob").attrs(stylex.attrs(styles.compactCard)).children(
        h.div.attrs(stylex.attrs(styles.compactRow)).children(
          parsed.pattern !== null && h.code.attrs(stylex.attrs(styles.inlineCode)).children(parsed.pattern),
          parsed.path !== null &&
            h.span
              .attr("title", parsed.path)
              .attrs(stylex.attrs(styles.description))
              .children(
                parsed.pattern !== null
                  ? `in ${formatToolPath(parsed.path, cwd)}`
                  : formatToolPath(parsed.path, cwd),
              ),
        ),
      )
      break

    case "WebFetch":
      primaryView = h.div.attr("data-testid", "tool-webfetch").attrs(stylex.attrs(styles.frame)).children(
        h.div.attrs(stylex.attrs(styles.frameHeader)).children(
          h.span.attr("title", parsed.url).attrs(stylex.attrs(styles.filePath)).children(parsed.url),
        ),
        parsed.prompt !== null &&
          h.div.attrs(stylex.attrs(styles.bodySection)).children(
            h.pre.attrs(stylex.attrs(styles.promptPre)).children(parsed.prompt),
          ),
      )
      break

    case "WebSearch": {
      const hasDomains = parsed.allowedDomains.length > 0 || parsed.blockedDomains.length > 0
      primaryView = h.div.attr("data-testid", "tool-websearch").attrs(stylex.attrs(styles.compactCard)).children(
        h.div.attrs(stylex.attrs(styles.compactRow)).children(
          h.code.attrs(stylex.attrs(styles.inlineCode)).children(parsed.query),
        ),
        hasDomains &&
          h.div.attrs(stylex.attrs(styles.pillsRow)).children(
            parsed.allowedDomains.length > 0 &&
              h.span.attrs(stylex.attrs(styles.pill)).children(`allow: ${parsed.allowedDomains.join(", ")}`),
            parsed.blockedDomains.length > 0 &&
              h.span.attrs(stylex.attrs(styles.pill)).children(`block: ${parsed.blockedDomains.join(", ")}`),
          ),
      )
      break
    }

    case "Agent": {
      const hasHeaderPills = parsed.subagentType !== null ||
        parsed.name !== null ||
        parsed.model !== null ||
        parsed.isolation !== null ||
        parsed.background

      primaryView = h.div.attr("data-testid", "tool-agent").attrs(stylex.attrs(styles.frame)).children(
        hasHeaderPills &&
          h.div.attrs(stylex.attrs(styles.frameHeader)).children(
            h.div.attrs(stylex.attrs(styles.headerLeft)).children(
              parsed.subagentType !== null &&
                h.span.attrs(stylex.attrs(styles.pill)).children(parsed.subagentType),
              parsed.name !== null && h.span.attrs(stylex.attrs(styles.pill)).children(parsed.name),
              parsed.model !== null && h.span.attrs(stylex.attrs(styles.pill)).children(parsed.model),
              parsed.isolation !== null && h.span.attrs(stylex.attrs(styles.pill)).children(parsed.isolation),
              parsed.background && h.span.attrs(stylex.attrs(styles.pill)).children("background"),
            ),
          ),
        h.div.attrs(stylex.attrs(styles.bodySection)).children(
          parsed.description !== null &&
            h.div.attrs(stylex.attrs(styles.description)).children(parsed.description),
          parsed.prompt !== null && h.pre.attrs(stylex.attrs(styles.promptPre)).children(parsed.prompt),
        ),
      )
      break
    }

    case "NotebookEdit": {
      const displayPath = formatToolPath(parsed.notebookPath, cwd)
      primaryView = h.div.attr("data-testid", "tool-notebook-edit").attrs(stylex.attrs(styles.frame)).children(
        h.div.attrs(stylex.attrs(styles.frameHeader)).children(
          h.div.attrs(stylex.attrs(styles.headerLeft)).children(
            h.span.attr("title", parsed.notebookPath).attrs(stylex.attrs(styles.filePath)).children(displayPath),
          ),
          h.div.attrs(stylex.attrs(styles.headerRight)).children(
            parsed.editMode !== null && h.span.attrs(stylex.attrs(styles.pill)).children(parsed.editMode),
            parsed.cellType !== null && h.span.attrs(stylex.attrs(styles.pill)).children(parsed.cellType),
            parsed.cellId !== null && h.span.attrs(stylex.attrs(styles.pill)).children(`#${parsed.cellId}`),
          ),
        ),
        parsed.newSource !== null &&
          h.pre.attrs(stylex.attrs(sharedStyles.codeBlock, styles.embeddedCodeBlock)).children(
            h.code(parsed.newSource),
          ),
      )
      break
    }

    case "Todo":
      primaryView = h.div.attr("data-testid", "tool-todo-list").attrs(stylex.attrs(styles.frame)).children(
        h.ul.attrs(stylex.attrs(styles.todoList)).children(
          parsed.items.map((item, idx) => {
            const marker = todoMarkerInfo(item.status)
            return h.li.key(`todo-${idx}`).attrs(stylex.attrs(styles.todoItem)).children(
              h.span.attrs(stylex.attrs(styles.todoMarker, marker.tone)).children(marker.symbol),
              h.span(item.label),
            )
          }),
        ),
      )
      break

    case "AskQuestion":
      primaryView = h.div.attr("data-testid", "tool-ask-question").attrs(stylex.attrs(styles.frame)).children(
        h.div.attrs(stylex.attrs(styles.questionList)).children(
          parsed.questions.map((q, qIdx) => {
            const answerText = parsed.answers?.[q.question]
            const answerList = answerText !== undefined
              ? (q.multiSelect ? answerText.split(", ") : [answerText])
              : []
            return h.div.key(`q-${qIdx}`).attrs(stylex.attrs(styles.questionBlock)).children(
              h.div.attrs(stylex.attrs(styles.questionTitleRow)).children(
                q.header !== null && h.span.attrs(stylex.attrs(styles.pill)).children(q.header),
                h.span.attrs(stylex.attrs(styles.questionTitle)).children(q.question),
                q.multiSelect && h.span.attrs(stylex.attrs(styles.pill)).children("multi-select"),
              ),
              h.div.attrs(stylex.attrs(styles.questionOptions)).children(
                q.options.map((opt, optIdx) => {
                  const chosen = answerList.includes(opt.label)
                  return h.div.key(`opt-${qIdx}-${optIdx}`).attrs(stylex.attrs(styles.questionOptionRow)).children(
                    h.span.attrs(stylex.attrs(chosen && styles.questionOptionChosen)).children(
                      chosen ? `✓ ${opt.label}` : `○ ${opt.label}`,
                    ),
                    opt.description !== null &&
                      h.span.attrs(stylex.attrs(styles.description)).children(`— ${opt.description}`),
                  )
                }),
                answerText !== undefined &&
                  answerText !== "" &&
                  !q.options.some((o) => answerList.includes(o.label)) &&
                  h.div.attrs(stylex.attrs(styles.questionOptionRow)).children(
                    h.span.attrs(stylex.attrs(styles.questionOptionChosen)).children(`✓ ${answerText}`),
                  ),
              ),
            )
          }),
        ),
      )
      break
  }

  return h.div.attrs(stylex.attrs(styles.root)).children(
    primaryView,
    h.details.attrs(stylex.attrs(styles.rawDetails)).children(
      h.summary.attrs(stylex.attrs(styles.rawSummary)).children("Raw JSON"),
      h.pre.attrs(stylex.attrs(sharedStyles.codeBlock)).children(h.code(options.inputJson)),
    ),
  )
}
