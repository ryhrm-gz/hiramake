import { Schema } from "effect"
import { AsyncResult } from "effect/reactivity"
import type { Html as HtmlNS } from "effect/ui/html"
import { Html } from "effect/ui/html"
import { Button } from "effect/ui/kit"
import type { GitFileDiff } from "@ade/protocol"
import { type DiffHunk, type DiffLine, type DiffLineKind, type ParsedDiff, parseUnifiedDiff } from "../../parsers/DiffParser"
import { type CommandError, failureMessage } from "../../services/Commands"
import { type DiffFileEntry, entryDisplayPath } from "./lib/diffEntries"
import { GitDiffPanelMessage } from "./lib/GitDiffPanelModel"
import "./DiffView.css"

type H = HtmlNS.H<GitDiffPanelMessage>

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

/** `div.diff-center-state` with a heading and text, centered in the pane. */
export const CenterState = <M>(
  h: HtmlNS.H<M>,
  options: { readonly heading?: string; readonly text: string; readonly alert?: boolean },
) =>
  h.div.attr("role", options.alert === true ? "alert" : undefined).class("diff-center-state").children(
    options.heading !== undefined && h.h3.class("diff-center-heading").children(options.heading),
    h.p.class("diff-center-text").children(options.text),
  )

/**
 * ```
 * div.diff-pane
 * ├─ DiffPaneHeader
 * ├─ div.diff-banner-error (copy failed)
 * └─ DiffBody
 * ```
 */
export const DiffPane = (h: H, options: {
  readonly active: DiffFileEntry | undefined
  readonly copyError: string | null
  readonly diff: AsyncResult.AsyncResult<GitFileDiff, CommandError>
}) => {
  const { active } = options
  if (active === undefined) return CenterState(h, { text: "Select a file to inspect its diff." })
  return h.div.class("diff-pane").children(
    DiffPaneHeader(h, active),
    options.copyError !== null &&
      h.div.attr("role", "alert").class("diff-banner-error").children(options.copyError),
    DiffBody(h, options.diff),
  )
}

/** The file's path, scope and line stats, and Copy path. */
const DiffPaneHeader = (h: H, entry: DiffFileEntry) => {
  const displayPath = entryDisplayPath(entry)
  return h.div.class("diff-pane-header").children(
    h.div.class("diff-file-meta").children(
      h.span.attr("title", displayPath).class("diff-file-path").children(displayPath),
      h.span.class("badge").children(entry.scope),
    ),
    h.div.class("diff-header-actions").children(
      !entry.binary && entry.additions !== null && entry.additions > 0 &&
        h.span.class("diff-stat-add", "diff-file-stats").children(`+${entry.additions}`),
      !entry.binary && entry.deletions !== null && entry.deletions > 0 &&
        h.span.class("diff-stat-del", "diff-file-stats").children(`-${entry.deletions}`),
      Button(h, { onPress: GitDiffPanelMessage.ClickedCopyFilePath({ file: entry.file }) })
        .attr("aria-label", "Copy file path")
        .class("btn", "btn-secondary", "diff-copy-btn")
        .children("Copy path"),
    ),
  )
}

/** Memoized diff parser and table view so copy errors or filter changes do not re-parse or re-diff. */
export const DiffBodyView = Html.component({
  name: "DiffBodyView",
  props: Schema.Struct({
    patch: Schema.String,
    binary: Schema.Boolean,
  }),
  model: Schema.Null,
  message: Schema.Never,
}).make({
  init: () => null,
  update: ($) => $.model,
  view: (h) => {
    const parsed = parseUnifiedDiff(h.props.patch)
    if (h.props.binary || parsed.isBinary) {
      return CenterState(h, {
        heading: "Binary file changed",
        text: "Text diff preview is unavailable for binary files.",
      })
    }
    return parsed.hunks.length === 0
      ? NoLineChanges(h, parsed)
      : h.div.class("diff-body-scroll").children(DiffTable(h, parsed))
  },
})

/** The loaded diff: a truncation warning, then the parsed diff body. */
const DiffBody = (h: H, diff: AsyncResult.AsyncResult<GitFileDiff, CommandError>) =>
  AsyncResult.match(diff, {
    onInitial: () => CenterState(h, { text: "Loading diff…" }),
    onFailure: ({ cause }) => CenterState(h, { heading: "Could not load diff", text: failureMessage(cause), alert: true }),
    onSuccess: ({ value }) => [
      value.truncated &&
        h.div.class("diff-banner-warning").children(
          "Diff truncated to 256 KB. Open the file in an editor to inspect the full change.",
        ),
      DiffBodyView(h, {
        key: `${value.scope}:${value.file}`,
        props: { patch: value.patch, binary: value.binary },
      }),
    ],
  })

/** A diff with headers (such as a mode change) but no hunks. */
const NoLineChanges = <M>(h: HtmlNS.H<M>, parsed: ParsedDiff) =>
  h.div.class("diff-body-scroll").children(
    parsed.headers.length > 0 &&
      h.pre.class("diff-meta-headers-list").children(parsed.headers.join("\n")),
    CenterState(h, { text: parsed.headers.length > 0 ? "No text line changes." : "No diff available." }),
  )

/**
 * ```
 * div.diff-table
 * └─ div (one per hunk)
 *    ├─ div.diff-hunk-header
 *    └─ DiffRow (one per line)
 * ```
 */
const DiffTable = <M>(h: HtmlNS.H<M>, parsed: ParsedDiff) =>
  h.div.attr("data-testid", "diff-lines").class("diff-table").children(
    parsed.hunks.map((hunk, hunkIndex) =>
      h.div.key(`hunk-${hunkIndex}`).children(
        h.div.class("diff-hunk-header").children(hunk.header),
        hunk.lines.map((line, lineIndex) => DiffRow(h, hunk, line, `line-${hunkIndex}-${lineIndex}`)),
      )
    ),
  )

/** Old and new line numbers, the +/- sign, and the code. */
const DiffRow = <M>(h: HtmlNS.H<M>, hunk: DiffHunk, line: DiffLine, key: string) =>
  h.div
    .key(key)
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
