import { Schema } from "effect"
import { UiSchema } from "effect/ui"
import type { Html as HtmlNS } from "effect/ui/html"
import { Html } from "effect/ui/html"
import { Button, Input } from "effect/ui/kit"
import { GitDiffScope, type GitFileChangeKind, GitFileStatus } from "@ade/protocol"
import { withTip } from "../kit/Tip"
import { buildDiffEntriesFromFiles, type DiffFileEntry, entryDisplayPath, filterEntries } from "./lib/diffEntries"
import { inputClass } from "../kit/lib/styles"

export const DiffFileListMessage = UiSchema.TaggedEnum({
  UpdatedFilter: { filter: Schema.String },
  ClickedFile: { file: Schema.String, scope: GitDiffScope },
})
export type DiffFileListMessage = typeof DiffFileListMessage.Type

export const DiffFileListEvents = UiSchema.TaggedEnum({
  SelectedFile: { file: Schema.String, scope: GitDiffScope },
})
export type DiffFileListEvents = typeof DiffFileListEvents.Type

type H = HtmlNS.H<DiffFileListMessage>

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

const kindClass = (kind: GitFileChangeKind) => {
  switch (kind) {
    case "modified":
    case "typechange":
      return "bg-ye-bg-2 text-ye-tx"
    case "added":
      return "bg-gr-bg-2 text-gr-tx"
    case "deleted":
      return "bg-re-bg-2 text-re-tx"
    case "renamed":
    case "copied":
      return "bg-bl-bg-2 text-bl-tx"
    case "untracked":
      return "bg-ui text-tx-2"
    case "conflicted":
      return "bg-re-bg-2 text-re-tx"
  }
}

const splitDisplayPath = (filePath: string): { readonly name: string; readonly dir: string | null } => {
  const idx = filePath.lastIndexOf("/")
  if (idx < 0) return { name: filePath, dir: null }
  return { name: filePath.slice(idx + 1), dir: filePath.slice(0, idx) }
}

/**
 * Isolated file list and search filter so typing in the filter does not re-render
 * the diff body, and copy errors in GitDiffPanel do not re-render the list.
 *
 * ```
 * aside file-sidebar
 * ├─ div filter-box  filter input
 * └─ div file-list-scroll
 *    ├─ DiffFileGroup "Staged"
 *    └─ DiffFileGroup "Changes"
 * ```
 */
export const DiffFileList = Html.component({
  name: "DiffFileList",
  props: Schema.Struct({
    files: Schema.Array(GitFileStatus),
    selectedFile: Schema.NullOr(Schema.String),
    selectedScope: Schema.NullOr(GitDiffScope),
  }),
  model: Schema.Struct({
    filter: Schema.String,
  }),
  message: DiffFileListMessage,
  events: DiffFileListEvents,
}).make({
  init: () => ({ filter: "" }),
  update: {
    UpdatedFilter: ($, { filter }) => $.evolve({ filter }),
    ClickedFile: ($, { file, scope }) => $.emit(DiffFileListEvents.SelectedFile({ file, scope })),
  },
  view: (h, model) => {
    const grouped = buildDiffEntriesFromFiles(h.props.files)
    const staged = filterEntries(grouped.staged, model.filter)
    const unstaged = filterEntries(grouped.unstaged, model.filter)
    return h.aside.attr("aria-label", "Changed files").class("w-70 shrink-0 flex flex-col border-r border-ui bg-bg overflow-hidden").children(
      h.div.class("p-2 border-b border-ui").children(
        Input(h, {
          props: { value: model.filter },
          onUpdate: ({ value }) => DiffFileListMessage.UpdatedFilter({ filter: value }),
        })
          .attrs({
            type: "search",
            "aria-label": "Filter changed files",
            placeholder: "Filter files…",
            spellcheck: "false",
          })
          .class(inputClass("sm")),
      ),
      h.div.class("flex-1 min-h-0 overflow-y-auto p-1.5 flex flex-col gap-2.5").children(
        staged.length === 0 && unstaged.length === 0
          ? h.p.class("m-2 text-xs text-tx-2").children("No matching files")
          : [
            staged.length > 0 &&
            DiffFileGroup(h, "staged-group", `Staged (${staged.length})`, staged, h.props.selectedFile, h.props.selectedScope),
            unstaged.length > 0 &&
            DiffFileGroup(h, "unstaged-group", `Changes (${unstaged.length})`, unstaged, h.props.selectedFile, h.props.selectedScope),
          ],
      ),
    )
  },
})

const DiffFileGroup = (
  h: H,
  key: string,
  heading: string,
  entries: ReadonlyArray<DiffFileEntry>,
  selectedFile: string | null,
  selectedScope: GitDiffScope | null,
) =>
  h.div.key(key).class("flex flex-col gap-0.5").children(
    h.div.class("my-0.5 mx-1.5 text-2xs font-bold uppercase tracking-wider text-tx-3").children(heading),
    entries.map((entry) => DiffFileItem(h, entry, selectedFile, selectedScope)),
  )

/**
 * ```
 * button file-item
 * ├─ span kind-badge      M / A / D / R / ...
 * ├─ span file-label-col  name, directory
 * └─ span file-stats      +n -n, or "bin"
 * ```
 */
const DiffFileItem = (
  h: H,
  entry: DiffFileEntry,
  selectedFile: string | null,
  selectedScope: GitDiffScope | null,
) => {
  const isSelected = selectedFile === entry.file && selectedScope === entry.scope
  const parts = splitDisplayPath(entry.file)
  const dirLabel = entry.origPath !== null ? `${entry.origPath} → ${parts.dir ?? ""}` : parts.dir
  return withTip(h, {
    key: entry.id,
    label: entryDisplayPath(entry),
    side: "right",
    trigger: Button(h, { onPress: DiffFileListMessage.ClickedFile({ file: entry.file, scope: entry.scope }) })
      .attr("aria-current", isSelected ? "true" : undefined)
      .class("w-full text-left flex items-center gap-2 py-1.5 px-2 rounded-md border text-tx text-xs cursor-pointer hover:bg-bg-2 focus-visible:outline-2 focus-visible:outline-bl", isSelected ? "bg-bg-2 border-bl" : "border-transparent")
      .children(
        h.span.class("shrink-0 inline-flex items-center justify-center rounded-sm font-mono text-2xs font-bold size-4.5", kindClass(entry.kind)).children(changeKindCode(entry.kind)),
        h.span.class("flex-1 min-w-0 flex flex-col").children(
          h.span.class("font-medium truncate").children(parts.name),
          dirLabel !== null && dirLabel !== "" && h.span.class("text-3xs text-tx-2 truncate").children(dirLabel),
        ),
        h.span.class("shrink-0 flex items-center gap-1 font-mono text-2xs").children(
          entry.binary
            ? h.span("bin")
            : [
              entry.additions !== null && entry.additions > 0 &&
                h.span.class("text-gr-tx").children(`+${entry.additions}`),
              entry.deletions !== null && entry.deletions > 0 &&
                h.span.class("text-re-tx").children(`-${entry.deletions}`),
            ],
        ),
      ),
  })
}
