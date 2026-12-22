import type { Html } from "effect/ui/html";
import type { GitFileChangeKind } from "@hiramake/protocol";
import squareArrowRightSvg from "@tabler/icons/outline/square-arrow-right.svg" with { type: "text" };
import squareMinusSvg from "@tabler/icons/outline/square-minus.svg" with { type: "text" };
import squarePlusSvg from "@tabler/icons/outline/square-plus.svg" with { type: "text" };
import squareDotSvg from "@tabler/icons/outline/square-dot.svg" with { type: "text" };
import alertSquareSvg from "@tabler/icons/outline/alert-square.svg" with { type: "text" };
import { defineIcon } from "../icon/Icon";

const AddedIcon = defineIcon(squarePlusSvg, { size: 14 });
const DeletedIcon = defineIcon(squareMinusSvg, { size: 14 });
const MovedIcon = defineIcon(squareArrowRightSvg, { size: 14 });
const ConflictIcon = defineIcon(alertSquareSvg, { size: 14 });
const ModifiedIcon = defineIcon(squareDotSvg, { size: 14 });

const MARKS = {
  modified: { label: "変更", icon: ModifiedIcon, className: "text-ye" },
  typechange: { label: "種類を変更", icon: ModifiedIcon, className: "text-ye" },
  added: { label: "作成", icon: AddedIcon, className: "text-gr" },
  untracked: { label: "作成", icon: AddedIcon, className: "text-gr" },
  deleted: { label: "削除", icon: DeletedIcon, className: "text-re" },
  renamed: { label: "名前を変更", icon: MovedIcon, className: "text-bl" },
  copied: { label: "コピー", icon: MovedIcon, className: "text-bl" },
  conflicted: { label: "競合", icon: ConflictIcon, className: "text-re" },
} as const satisfies Record<GitFileChangeKind, unknown>;

/** What happened to a file, as a small square icon. */
export const ChangeMark = <M>(h: Html.H<M>, kind: GitFileChangeKind) => {
  const { icon, label, className } = MARKS[kind];
  return icon(h, { label }).class(className);
};

/** What happened to a file, in a word. */
export const ChangeLabel = <M>(h: Html.H<M>, kind: GitFileChangeKind) => {
  const { label, className } = MARKS[kind];
  return h.span.class("shrink-0 text-xs", className).children(label);
};

/** Lines added and deleted; a zero is left out. */
export const LineStats = <M>(
  h: Html.H<M>,
  stats: { readonly additions: number | null; readonly deletions: number | null },
) =>
  h.span
    .class("shrink-0 inline-flex items-center gap-1 text-2xs tabular-nums")
    .children(
      (stats.additions ?? 0) > 0 && h.span.class("text-gr").children(`+${stats.additions}`),
      (stats.deletions ?? 0) > 0 && h.span.class("text-re").children(`-${stats.deletions}`),
    );

/** How many files are changed, in a small outlined pill; nothing for zero. */
export const ChangedFilesBadge = <M>(h: Html.H<M>, count: number) =>
  count > 0 &&
  h.span
    .attr("data-testid", "git-changes-badge")
    .attr("aria-label", `変更ファイル ${count} 件`)
    .attr("title", `変更ファイル ${count} 件`)
    .class(
      "shrink-0 inline-flex items-center justify-center min-w-4 h-4 px-1 rounded-full border border-ui-3 text-3xs tabular-nums text-tx-2",
    )
    .children(String(count));
