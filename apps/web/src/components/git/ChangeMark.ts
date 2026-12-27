import type { Html } from "effect/ui/html";
import type { GitFileChangeKind } from "@hiramake/protocol";
import squareArrowRightSvg from "../icon/svg/square-arrow-right.svg" with { type: "text" };
import squareMinusSvg from "../icon/svg/square-minus.svg" with { type: "text" };
import squarePlusSvg from "../icon/svg/square-plus.svg" with { type: "text" };
import squareDotSvg from "../icon/svg/square-dot.svg" with { type: "text" };
import alertSquareSvg from "../icon/svg/alert-square.svg" with { type: "text" };
import { defineIcon } from "../icon/Icon";

const AddedIcon = defineIcon(squarePlusSvg, { size: 14 });
const DeletedIcon = defineIcon(squareMinusSvg, { size: 14 });
const MovedIcon = defineIcon(squareArrowRightSvg, { size: 14 });
const ConflictIcon = defineIcon(alertSquareSvg, { size: 14 });
const ModifiedIcon = defineIcon(squareDotSvg, { size: 14 });

const MARKS = {
  modified: { label: "変更", icon: ModifiedIcon, className: "text-ye", textClass: "text-ye-tx" },
  typechange: { label: "種類変更", icon: ModifiedIcon, className: "text-ye", textClass: "text-ye-tx" },
  added: { label: "追加", icon: AddedIcon, className: "text-gr", textClass: "text-gr-tx" },
  untracked: { label: "追加", icon: AddedIcon, className: "text-gr", textClass: "text-gr-tx" },
  deleted: { label: "削除", icon: DeletedIcon, className: "text-re", textClass: "text-re-tx" },
  renamed: { label: "名前変更", icon: MovedIcon, className: "text-bl", textClass: "text-bl-tx" },
  copied: { label: "コピー", icon: MovedIcon, className: "text-bl", textClass: "text-bl-tx" },
  conflicted: { label: "競合", icon: ConflictIcon, className: "text-re", textClass: "text-re-tx" },
} as const satisfies Record<GitFileChangeKind, unknown>;

/** What happened to a file, as a small square icon. */
export const ChangeMark = <M>(h: Html.H<M>, kind: GitFileChangeKind) => {
  const { icon, label, className } = MARKS[kind];
  return icon(h, { label }).class(className);
};

/** What happened to a file, in a word. */
export const ChangeLabel = <M>(h: Html.H<M>, kind: GitFileChangeKind) => {
  const { label, textClass } = MARKS[kind];
  return h.span.class("shrink-0 text-xs", textClass).children(label);
};

/** Lines added and deleted; a zero is left out. */
export const LineStats = <M>(
  h: Html.H<M>,
  stats: { readonly additions: number | null; readonly deletions: number | null },
) =>
  h.span
    .class("shrink-0 inline-flex items-center gap-1 text-2xs tabular-nums")
    .children(
      (stats.additions ?? 0) > 0 && h.span.class("text-gr-tx").children(`+${stats.additions}`),
      (stats.deletions ?? 0) > 0 && h.span.class("text-re-tx").children(`-${stats.deletions}`),
    );
