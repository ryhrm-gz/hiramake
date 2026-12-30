import type { Html } from "effect/ui/html";
import { type Language } from "@hiramake/i18n";
import type { GitFileChangeKind } from "@hiramake/protocol";
import { t } from "../../services/AppLanguage";
import squareArrowRightSvg from "@hiramake/design/icons/square-arrow-right.svg" with { type: "text" };
import squareMinusSvg from "@hiramake/design/icons/square-minus.svg" with { type: "text" };
import squarePlusSvg from "@hiramake/design/icons/square-plus.svg" with { type: "text" };
import squareDotSvg from "@hiramake/design/icons/square-dot.svg" with { type: "text" };
import alertSquareSvg from "@hiramake/design/icons/alert-square.svg" with { type: "text" };
import { defineIcon } from "../icon/Icon";

const AddedIcon = defineIcon(squarePlusSvg, { size: 14 });
const DeletedIcon = defineIcon(squareMinusSvg, { size: 14 });
const MovedIcon = defineIcon(squareArrowRightSvg, { size: 14 });
const ConflictIcon = defineIcon(alertSquareSvg, { size: 14 });
const ModifiedIcon = defineIcon(squareDotSvg, { size: 14 });

const MARKS = {
  modified: {
    labelKey: "changeMark.modified" as const,
    icon: ModifiedIcon,
    className: "text-ye",
    textClass: "text-ye-tx",
  },
  typechange: {
    labelKey: "changeMark.typechange" as const,
    icon: ModifiedIcon,
    className: "text-ye",
    textClass: "text-ye-tx",
  },
  added: { labelKey: "changeMark.added" as const, icon: AddedIcon, className: "text-gr", textClass: "text-gr-tx" },
  untracked: { labelKey: "changeMark.added" as const, icon: AddedIcon, className: "text-gr", textClass: "text-gr-tx" },
  deleted: {
    labelKey: "changeMark.deleted" as const,
    icon: DeletedIcon,
    className: "text-re",
    textClass: "text-re-tx",
  },
  renamed: { labelKey: "changeMark.renamed" as const, icon: MovedIcon, className: "text-bl", textClass: "text-bl-tx" },
  copied: { labelKey: "changeMark.copied" as const, icon: MovedIcon, className: "text-bl", textClass: "text-bl-tx" },
  conflicted: {
    labelKey: "changeMark.conflicted" as const,
    icon: ConflictIcon,
    className: "text-re",
    textClass: "text-re-tx",
  },
} as const satisfies Record<GitFileChangeKind, unknown>;

/** What happened to a file, as a small square icon. */
export const ChangeMark = <M>(h: Html.H<M>, kind: GitFileChangeKind, language?: Language) => {
  const { icon, labelKey, className } = MARKS[kind];
  return icon(h, { label: t(language)(labelKey) }).class(className);
};

/** What happened to a file, in a word. */
export const ChangeLabel = <M>(h: Html.H<M>, kind: GitFileChangeKind, language?: Language) => {
  const { labelKey, textClass } = MARKS[kind];
  return h.span.class("shrink-0 text-xs", textClass).children(t(language)(labelKey));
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
