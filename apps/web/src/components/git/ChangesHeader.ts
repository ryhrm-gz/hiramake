import type { View } from "effect/ui";
import type { Html } from "effect/ui/html";
import { Button } from "effect/ui/kit";
import { type Language } from "@hiramake/i18n";
import { t } from "../../services/AppLanguage";
import { paneHeaderClass } from "../files/lib/styles";
import { RefreshButton } from "../files/PaneActions";
import { buttonClass, focusRingClass } from "../kit/lib/styles";
import { LineStats } from "./ChangeMark";
import { type ChangesView, GitDiffPanelMessage } from "./lib/GitDiffPanelModel";

type H = Html.H<GitDiffPanelMessage>;

const VIEW_LABELS = {
  all: "diff.viewAll",
  turns: "diff.viewTurns",
  commits: "diff.viewCommits",
} as const satisfies Record<ChangesView, string>;

/** What stands at the end of the header: how far the review is, or a button for all turns or commits. */
export type ChangesSummary =
  | {
      readonly _tag: "Review";
      readonly reviewed: number;
      readonly files: number;
      readonly additions: number;
      readonly deletions: number;
    }
  | { readonly _tag: "Sections"; readonly allOpen: boolean };

/**
 * ```
 * header
 * ├─ tabs (`ChangesTab`s), LineStats of all changes in a wide pane
 * └─ div  ReviewCount | ToggleSections, RefreshButton
 * ```
 */
export const ChangesHeader = (
  h: H,
  options: {
    readonly tabs: View.Input<GitDiffPanelMessage>;
    /** Null while there is nothing to tell of. */
    readonly summary: ChangesSummary | null;
    readonly connected: boolean;
    readonly refreshing: boolean;
    readonly language: Language | undefined;
  },
) => {
  const { summary, language } = options;
  return h.header.class("@container", paneHeaderClass).children(
    h.div
      .class("min-w-0 flex items-center gap-3")
      .children(
        options.tabs,
        summary?._tag === "Review" && h.span.class("hidden @min-[560px]:inline-flex").children(LineStats(h, summary)),
      ),
    h.div.class("shrink-0 flex items-center gap-1.5").children(
      summary?._tag === "Review" && ReviewCount(h, summary, language),
      summary?._tag === "Sections" && ToggleSections(h, summary.allOpen, language),
      RefreshButton(h, {
        disabled: !options.connected || options.refreshing,
        refreshing: options.refreshing,
        onPress: GitDiffPanelMessage.ClickedRefresh(),
        language,
      }),
    ),
  );
};

/** `button`: one of the ways to look at the changes, which the kit's `Tabs` makes a tab. */
export const ChangesTab = (h: H, view: ChangesView, language: Language | undefined) =>
  h.button
    .attr("type", "button")
    .class(
      "h-7 px-2 rounded-lg text-xs font-medium whitespace-nowrap cursor-pointer text-tx-2 hover:text-tx data-active:bg-ui data-active:text-tx",
      focusRingClass,
    )
    .children(t(language)(VIEW_LABELS[view]));

/** `span`: such as 「2 / 6 確認済み」. */
const ReviewCount = (
  h: H,
  { reviewed, files }: Extract<ChangesSummary, { readonly _tag: "Review" }>,
  language: Language | undefined,
) =>
  h.span
    .class("text-xs tabular-nums text-tx-2 whitespace-nowrap")
    .children(t(language)("diff.reviewedCount", { reviewed, files }));

/** `button`: opens all turns or commits, or closes them once they are. */
const ToggleSections = (h: H, allOpen: boolean, language: Language | undefined) =>
  Button(h, { onPress: GitDiffPanelMessage.ToggledAllSections({ open: !allOpen }) })
    .class(buttonClass("quiet", "sm"))
    .children(t(language)(allOpen ? "diff.closeAll" : "diff.openAll"));
