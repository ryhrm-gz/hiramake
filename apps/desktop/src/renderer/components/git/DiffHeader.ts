import type { Html } from "effect/ui/html"
import type { GitStatus } from "@ade/protocol"
import gitBranchSvg from "iconoir/icons/regular/git-branch.svg" with { type: "text" }
import { paneHeaderClass } from "../files/lib/styles"
import { RefreshButton, TreeToggle } from "../files/PaneActions"
import { defineIcon } from "../icon/Icon"
import { LineStats } from "./ChangeMark"
import { GitDiffPanelMessage } from "./lib/GitDiffPanelModel"

const BranchIcon = defineIcon(gitBranchSvg, { size: 14 })

const pillClass = "shrink-0 text-2xs tabular-nums text-tx-2"

type H = Html.H<GitDiffPanelMessage>

/**
 * ```
 * header
 * ├─ div summary  "未コミット", LineStats, Branch
 * └─ div actions  RefreshButton, TreeToggle
 * ```
 */
export const DiffHeader = (h: H, options: {
  readonly status: GitStatus | null
  readonly connected: boolean
  readonly refreshing: boolean
  readonly treeOpen: boolean
}) =>
  h.header.class(paneHeaderClass).children(
    h.div.class("min-w-0 flex items-center gap-2 text-xs").children(
      h.h2.class("shrink-0").children("未コミット"),
      options.status !== null && LineStats(h, totalStats(options.status)),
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
  )

const totalStats = (status: GitStatus) => {
  let additions = 0
  let deletions = 0
  for (const file of status.files) {
    additions += (file.stagedAdditions ?? 0) + (file.unstagedAdditions ?? 0)
    deletions += (file.stagedDeletions ?? 0) + (file.unstagedDeletions ?? 0)
  }
  return { additions, deletions }
}

/** `span`: the branch (or detached HEAD), its distance from upstream, and its commits ahead of the base branch. */
const Branch = (h: H, status: GitStatus) => {
  const label = status.detached
    ? `HEAD ${status.headOid !== null ? status.headOid.slice(0, 7) : "(detached)"}`
    : (status.branch ?? "HEAD")
  return h.span.class("min-w-0 flex items-center gap-2").children(
    h.span.class("min-w-0 flex items-center gap-1 text-tx-2").children(
      BranchIcon(h),
      h.span.attr("title", label).class("min-w-0 truncate").children(label),
    ),
    status.upstream !== null &&
      (status.ahead > 0 || status.behind > 0) &&
      h.span
        .attr("title", `Upstream: ${status.upstream}`)
        .class(pillClass)
        .children(
          [
            status.ahead > 0 ? `↑${status.ahead}` : "",
            status.behind > 0 ? `↓${status.behind}` : "",
          ].filter((s) => s !== "").join(" "),
        ),
    status.baseBranch !== null &&
      status.commitsAheadOfBase > 0 &&
      h.span
        .attr("title", `${status.baseBranch} より ${status.commitsAheadOfBase} コミット進んでいます`)
        .class(pillClass)
        .children(`${status.baseBranch} +${status.commitsAheadOfBase}`),
  )
}
