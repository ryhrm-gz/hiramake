import type { Html } from "effect/ui/html";
import { type Language } from "@hiramake/i18n";
import type { GitStatus } from "@hiramake/protocol";
import { t } from "../../services/AppLanguage";
import gitBranchSvg from "../icon/svg/git-branch.svg" with { type: "text" };
import { paneHeaderClass } from "../files/lib/styles";
import { RefreshButton, TreeToggle } from "../files/PaneActions";
import { defineIcon } from "../icon/Icon";
import { selectMenu } from "../kit/SelectMenu";
import { LineStats } from "./ChangeMark";
import { type DiffFileEntry, type DiffView, totalStats } from "./lib/diffEntries";
import { GitDiffPanelMessage } from "./lib/GitDiffPanelModel";
import { headLabel } from "./lib/headLabel";

const BranchIcon = defineIcon(gitBranchSvg, { size: 14 });

const pillClass = "shrink-0 text-2xs tabular-nums text-tx-2";

type H = Html.H<GitDiffPanelMessage>;

/**
 * ```
 * header
 * ├─ div summary  ViewPicker, LineStats, Branch
 * └─ div actions  RefreshButton, TreeToggle
 * ```
 */
export const DiffHeader = (
  h: H,
  options: {
    readonly status: GitStatus | null;
    readonly view: DiffView;
    /** Whether a thread is shown whose last turn can be picked. */
    readonly hasThread: boolean;
    /** The files shown; null while they load. */
    readonly entries: ReadonlyArray<DiffFileEntry> | null;
    readonly connected: boolean;
    readonly refreshing: boolean;
    readonly treeOpen: boolean;
    readonly language?: Language | undefined;
  },
) =>
  h.header.class(paneHeaderClass).children(
    h.div
      .class("flex-1 min-w-0 flex items-center gap-2 text-xs")
      .children(
        ViewPicker(h, options.view, options.hasThread, options.status?.baseBranch ?? null, options.language),
        options.entries !== null && LineStats(h, totalStats(options.entries)),
        options.status !== null && Branch(h, options.status, options.language),
      ),
    h.div.class("shrink-0 flex items-center gap-0.5").children(
      RefreshButton(h, {
        disabled: !options.connected || options.refreshing,
        refreshing: options.refreshing,
        onPress: GitDiffPanelMessage.ClickedRefresh(),
        language: options.language,
      }),
      TreeToggle(h, { open: options.treeOpen, onPress: GitDiffPanelMessage.ToggledTree(), language: options.language }),
    ),
  );

/** Picks which changes to show, or just names them when there is nothing else to pick. */
const ViewPicker = (h: H, view: DiffView, hasThread: boolean, baseBranch: string | null, language?: Language) => {
  const tr = t(language);
  const options: ReadonlyArray<{ readonly value: DiffView; readonly label: string }> = [
    ...(hasThread ? [{ value: "turn" as const, label: tr("diff.viewTurn") }] : []),
    { value: "uncommitted", label: tr("diff.viewUncommitted") },
    ...(baseBranch !== null ? [{ value: "branch" as const, label: tr("diff.viewBranch", { baseBranch }) }] : []),
  ];
  if (options.length === 1) return h.h2.class("shrink-0").children(tr("diff.viewUncommitted"));
  return selectMenu(h, {
    key: "view",
    label: tr("diff.viewSelectorLabel"),
    fieldClass: "shrink-0 max-w-1/2 -ml-2 flex",
    value: view,
    options,
    onPick: (value) =>
      GitDiffPanelMessage.PickedView({
        view: options.find((option) => option.value === value)?.value ?? "uncommitted",
      }),
  });
};

/** `span`: the branch (or detached HEAD), its distance from upstream, and its commits ahead of the base branch. */
const Branch = (h: H, status: GitStatus, language?: Language) => {
  const tr = t(language);
  const label = headLabel(status);
  return h.span.class("min-w-0 flex items-center gap-2").children(
    h.span
      .class("min-w-0 flex items-center gap-1 text-tx-2")
      .children(BranchIcon(h), h.span.attr("title", label).class("min-w-0 truncate").children(label)),
    status.upstream !== null &&
      (status.ahead > 0 || status.behind > 0) &&
      h.span
        .attr("title", `Upstream: ${status.upstream}`)
        .class(pillClass)
        .children(
          [status.ahead > 0 ? `↑${status.ahead}` : "", status.behind > 0 ? `↓${status.behind}` : ""]
            .filter((s) => s !== "")
            .join(" "),
        ),
    status.baseBranch !== null &&
      status.commitsAheadOfBase > 0 &&
      h.span
        .attr(
          "title",
          tr("diff.commitsAheadTitle", { baseBranch: status.baseBranch, count: status.commitsAheadOfBase }),
        )
        .class(pillClass)
        .children(`${status.baseBranch} +${status.commitsAheadOfBase}`),
  );
};
