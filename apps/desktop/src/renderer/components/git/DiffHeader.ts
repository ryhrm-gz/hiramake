import type { Html } from "effect/ui/html";
import type { GitStatus } from "@hiramake/protocol";
import gitBranchSvg from "@tabler/icons/outline/git-branch.svg" with { type: "text" };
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
    /** The files shown; null while they load. */
    readonly entries: ReadonlyArray<DiffFileEntry> | null;
    readonly connected: boolean;
    readonly refreshing: boolean;
    readonly treeOpen: boolean;
  },
) =>
  h.header.class(paneHeaderClass).children(
    h.div
      .class("min-w-0 flex items-center gap-2 text-xs")
      .children(
        ViewPicker(h, options.view, options.status?.baseBranch ?? null),
        options.entries !== null && LineStats(h, totalStats(options.entries)),
        options.status !== null && Branch(h, options.status),
      ),
    h.div.class("shrink-0 flex items-center gap-0.5").children(
      RefreshButton(h, {
        disabled: !options.connected || options.refreshing,
        refreshing: options.refreshing,
        onPress: GitDiffPanelMessage.ClickedRefresh(),
      }),
      TreeToggle(h, { open: options.treeOpen, onPress: GitDiffPanelMessage.ToggledTree() }),
    ),
  );

/** Picks which changes to show, or just names them when there is no base branch to compare with. */
const ViewPicker = (h: H, view: DiffView, baseBranch: string | null) =>
  baseBranch === null
    ? h.h2.class("shrink-0").children("未コミット")
    : selectMenu(h, {
        key: "view",
        label: "表示する変更",
        labelClass: "sr-only",
        fieldClass: "shrink-0 max-w-1/2 -ml-2 flex",
        variant: "quiet",
        value: view,
        options: [
          { value: "uncommitted", label: "未コミット" },
          { value: "branch", label: `${baseBranch} との差分` },
        ],
        onPick: (value) => GitDiffPanelMessage.PickedView({ view: value === "branch" ? "branch" : "uncommitted" }),
      });

/** `span`: the branch (or detached HEAD), its distance from upstream, and its commits ahead of the base branch. */
const Branch = (h: H, status: GitStatus) => {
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
        .attr("title", `${status.baseBranch} より ${status.commitsAheadOfBase} コミット進んでいます`)
        .class(pillClass)
        .children(`${status.baseBranch} +${status.commitsAheadOfBase}`),
  );
};
