import type { Html } from "effect/ui/html"
import type { GitFileChangeKind } from "@ade/protocol"
import arrowRightSquareSvg from "iconoir/icons/regular/fast-arrow-right-square.svg" with { type: "text" }
import minusSquareSvg from "iconoir/icons/regular/minus-square.svg" with { type: "text" }
import plusSquareSvg from "iconoir/icons/regular/plus-square.svg" with { type: "text" }
import squareSvg from "iconoir/icons/regular/square.svg" with { type: "text" }
import warningSquareSvg from "iconoir/icons/regular/warning-square.svg" with { type: "text" }
import { defineIcon } from "../icon/Icon"

const AddedIcon = defineIcon(plusSquareSvg, { size: 14 })
const DeletedIcon = defineIcon(minusSquareSvg, { size: 14 })
const MovedIcon = defineIcon(arrowRightSquareSvg, { size: 14 })
const ConflictIcon = defineIcon(warningSquareSvg, { size: 14 })
// Iconoir has no square with a dot in it: its square, and the dot it draws in its other icons.
const ModifiedIcon = defineIcon(
  squareSvg.replace("</svg>", '<path d="M12 12.01L12.01 11.9989" stroke="currentColor" stroke-width="3" stroke-linecap="round" stroke-linejoin="round"/></svg>'),
  { size: 14 },
)

const MARKS = {
  modified: { label: "変更", icon: ModifiedIcon, className: "text-ye" },
  typechange: { label: "種類を変更", icon: ModifiedIcon, className: "text-ye" },
  added: { label: "作成", icon: AddedIcon, className: "text-gr" },
  untracked: { label: "作成", icon: AddedIcon, className: "text-gr" },
  deleted: { label: "削除", icon: DeletedIcon, className: "text-re" },
  renamed: { label: "名前を変更", icon: MovedIcon, className: "text-bl" },
  copied: { label: "コピー", icon: MovedIcon, className: "text-bl" },
  conflicted: { label: "競合", icon: ConflictIcon, className: "text-re" },
} as const satisfies Record<GitFileChangeKind, unknown>

/** What happened to a file, as a small square icon. */
export const ChangeMark = <M>(h: Html.H<M>, kind: GitFileChangeKind) => {
  const { icon, label, className } = MARKS[kind]
  return icon(h, { label }).class(className)
}

/** What happened to a file, in a word. */
export const ChangeLabel = <M>(h: Html.H<M>, kind: GitFileChangeKind) => {
  const { label, className } = MARKS[kind]
  return h.span.class("shrink-0 text-xs", className).children(label)
}

/** Lines added and deleted; a zero is left out. */
export const LineStats = <M>(
  h: Html.H<M>,
  stats: { readonly additions: number | null; readonly deletions: number | null },
) =>
  h.span.class("shrink-0 inline-flex items-center gap-1 text-2xs tabular-nums").children(
    (stats.additions ?? 0) > 0 && h.span.class("text-gr").children(`+${stats.additions}`),
    (stats.deletions ?? 0) > 0 && h.span.class("text-re").children(`-${stats.deletions}`),
  )
