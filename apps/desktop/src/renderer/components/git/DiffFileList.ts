import type { Html } from "effect/ui/html"
import { Button, Input } from "effect/ui/kit"
import type { GitFileChangeKind } from "@ade/protocol"
import { withTip } from "../kit/Tip"
import { type DiffFileEntry, entryDisplayPath, filterEntries, type GroupedDiffEntries } from "./lib/diffEntries"
import { GitDiffPanelMessage } from "./lib/GitDiffPanelModel"
import "./DiffFileList.css"

type H = Html.H<GitDiffPanelMessage>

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

const splitDisplayPath = (filePath: string): { readonly name: string; readonly dir: string | null } => {
  const idx = filePath.lastIndexOf("/")
  if (idx < 0) return { name: filePath, dir: null }
  return { name: filePath.slice(idx + 1), dir: filePath.slice(0, idx) }
}

/**
 * ```
 * aside.diff-file-sidebar
 * ├─ div.diff-filter-box  filter input
 * └─ div.diff-file-list-scroll
 *    ├─ DiffFileGroup "Staged"
 *    └─ DiffFileGroup "Changes"
 * ```
 */
export const DiffFileList = (h: H, options: {
  readonly grouped: GroupedDiffEntries
  readonly filter: string
  readonly active: DiffFileEntry | undefined
}) => {
  const staged = filterEntries(options.grouped.staged, options.filter)
  const unstaged = filterEntries(options.grouped.unstaged, options.filter)
  return h.aside.attr("aria-label", "Changed files").class("diff-file-sidebar").children(
    h.div.class("diff-filter-box").children(
      Input(h, {
        props: { value: options.filter },
        onUpdate: ({ value }) => GitDiffPanelMessage.UpdatedFilter({ filter: value }),
      })
        .attrs({
          type: "search",
          "aria-label": "Filter changed files",
          placeholder: "Filter files…",
          spellcheck: "false",
        })
        .class("input", "diff-filter-input"),
    ),
    h.div.class("diff-file-list-scroll").children(
      staged.length === 0 && unstaged.length === 0
        ? h.p.class("diff-empty-filter").children("No matching files")
        : [
          staged.length > 0 && DiffFileGroup(h, "staged-group", `Staged (${staged.length})`, staged, options.active),
          unstaged.length > 0 &&
          DiffFileGroup(h, "unstaged-group", `Changes (${unstaged.length})`, unstaged, options.active),
        ],
    ),
  )
}

const DiffFileGroup = (
  h: H,
  key: string,
  heading: string,
  entries: ReadonlyArray<DiffFileEntry>,
  active: DiffFileEntry | undefined,
) =>
  h.div.key(key).class("diff-group-section").children(
    h.div.class("diff-group-heading").children(heading),
    entries.map((entry) => DiffFileItem(h, entry, active)),
  )

/**
 * ```
 * button.diff-file-item
 * ├─ span.diff-kind-badge      M / A / D / R / ...
 * ├─ span.diff-file-label-col  name, directory
 * └─ span.diff-file-stats      +n -n, or "bin"
 * ```
 */
const DiffFileItem = (h: H, entry: DiffFileEntry, active: DiffFileEntry | undefined) => {
  const isSelected = active !== undefined && active.file === entry.file && active.scope === entry.scope
  const parts = splitDisplayPath(entry.file)
  const dirLabel = entry.origPath !== null ? `${entry.origPath} → ${parts.dir ?? ""}` : parts.dir
  return withTip(h, {
    key: entry.id,
    label: entryDisplayPath(entry),
    side: "right",
    trigger: Button(h, { onPress: GitDiffPanelMessage.SelectedFile({ file: entry.file, scope: entry.scope }) })
      .attr("aria-current", isSelected ? "true" : undefined)
      .class("diff-file-item", isSelected && "diff-file-item-active")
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
      ),
  })
}
