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
import { badgeClass, buttonClass } from "../kit/lib/styles"

type H = HtmlNS.H<GitDiffPanelMessage>

const rowToneClass = (kind: DiffLineKind) => {
  switch (kind) {
    case "add":
      return "bg-gr-bg text-gr-tx"
    case "delete":
      return "bg-re-bg text-re-tx"
    case "meta":
      return "text-tx-2 italic"
    case "context":
      return false
  }
}

const gutterToneClass = (kind: DiffLineKind) => {
  switch (kind) {
    case "add":
      return "bg-gr-bg-2"
    case "delete":
      return "bg-re-bg-2"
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

/** `div` with a heading and text, centered in the pane. */
export const CenterState = <M>(
  h: HtmlNS.H<M>,
  options: { readonly heading?: string; readonly text: string; readonly alert?: boolean },
) =>
  h.div.attr("role", options.alert === true ? "alert" : undefined).class("flex-1 min-h-0 flex flex-col items-center justify-center gap-2 p-6 text-center text-tx-2").children(
    options.heading !== undefined && h.h3.class("text-md font-semibold text-tx").children(options.heading),
    h.p.class("text-sm max-w-115").children(options.text),
  )

/**
 * ```
 * div pane
 * ├─ DiffPaneHeader
 * ├─ div banner-error (copy failed)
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
  return h.div.class("flex-1 min-w-0 min-h-0 flex flex-col bg-bg overflow-hidden").children(
    DiffPaneHeader(h, active),
    options.copyError !== null &&
      h.div.attr("role", "alert").class("shrink-0 py-1.75 px-3.5 bg-re-bg border-b border-re-ui text-re-tx text-xs").children(options.copyError),
    DiffBody(h, options.diff),
  )
}

/** The file's path, scope and line stats, and Copy path. */
const DiffPaneHeader = (h: H, entry: DiffFileEntry) => {
  const displayPath = entryDisplayPath(entry)
  return h.div.class("shrink-0 flex items-center justify-between gap-3 py-2 px-3.5 border-b border-ui bg-bg-2").children(
    h.div.class("min-w-0 flex items-center gap-2").children(
      h.span.attr("title", displayPath).class("font-mono text-xs font-semibold truncate").children(displayPath),
      h.span.class(badgeClass()).children(entry.scope),
    ),
    h.div.class("shrink-0 flex items-center gap-2").children(
      !entry.binary && entry.additions !== null && entry.additions > 0 &&
        h.span.class("text-gr-tx", "shrink-0 flex items-center gap-1 font-mono text-2xs").children(`+${entry.additions}`),
      !entry.binary && entry.deletions !== null && entry.deletions > 0 &&
        h.span.class("text-re-tx", "shrink-0 flex items-center gap-1 font-mono text-2xs").children(`-${entry.deletions}`),
      Button(h, { onPress: GitDiffPanelMessage.ClickedCopyFilePath({ file: entry.file }) })
        .attr("aria-label", "Copy file path")
        .class(buttonClass("secondary", "xs"))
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
      : h.div.class("flex-1 min-h-0 overflow-auto").children(DiffTable(h, parsed))
  },
})

/** The loaded diff: a truncation warning, then the parsed diff body. */
const DiffBody = (h: H, diff: AsyncResult.AsyncResult<GitFileDiff, CommandError>) =>
  AsyncResult.match(diff, {
    onInitial: () => CenterState(h, { text: "Loading diff…" }),
    onFailure: ({ cause }) => CenterState(h, { heading: "Could not load diff", text: failureMessage(cause), alert: true }),
    onSuccess: ({ value }) => [
      value.truncated &&
        h.div.class("shrink-0 py-1.75 px-3.5 bg-ye-bg border-b border-ye-ui text-ye-tx text-xs").children(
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
  h.div.class("flex-1 min-h-0 overflow-auto").children(
    parsed.headers.length > 0 &&
      h.pre.class("py-3 px-3.5 font-mono text-xs text-tx-2 whitespace-pre-wrap").children(parsed.headers.join("\n")),
    CenterState(h, { text: parsed.headers.length > 0 ? "No text line changes." : "No diff available." }),
  )

/**
 * ```
 * div table
 * └─ div (one per hunk)
 *    ├─ div hunk-header
 *    └─ DiffRow (one per line)
 * ```
 */
const DiffTable = <M>(h: HtmlNS.H<M>, parsed: ParsedDiff) =>
  h.div.attr("data-testid", "diff-lines").class("min-w-full w-max font-mono text-xs leading-normal").children(
    parsed.hunks.map((hunk, hunkIndex) =>
      h.div.key(`hunk-${hunkIndex}`).children(
        h.div.class("py-1 px-3 bg-bl-bg text-bl-tx border-y border-ui whitespace-pre").children(hunk.header),
        hunk.lines.map((line, lineIndex) => DiffRow(h, hunk, line, `line-${hunkIndex}-${lineIndex}`)),
      )
    ),
  )

/** Old and new line numbers, the +/- sign, and the code. */
const DiffRow = <M>(h: HtmlNS.H<M>, hunk: DiffHunk, line: DiffLine, key: string) =>
  h.div
    .key(key)
    .class("flex items-stretch", rowToneClass(line.kind))
    .children(
      h.span
        .class("shrink-0 w-12 px-2 text-right text-tx-3 select-none border-r border-ui", gutterToneClass(line.kind))
        .children(line.oldLine !== null ? String(line.oldLine) : ""),
      h.span
        .class("shrink-0 w-12 px-2 text-right text-tx-3 select-none border-r border-ui", gutterToneClass(line.kind))
        .children(line.newLine !== null ? String(line.newLine) : ""),
      h.span.class("shrink-0 w-5 text-center select-none").children(hunk.combined ? "" : lineSign(line.kind)),
      h.pre.class("pr-4 whitespace-pre").children(line.text),
    )
