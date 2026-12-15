import type { Html } from "effect/ui/html"
import { Button } from "effect/ui/kit"
import type { GitStatus } from "@ade/protocol"
import { GitDiffPanelMessage } from "./lib/GitDiffPanelModel"
import "./DiffHeader.css"

type H = Html.H<GitDiffPanelMessage>

/**
 * ```
 * header.diff-header
 * ├─ div.diff-header-left   title, BranchPills
 * └─ div.diff-header-right  SummaryStats, Refresh
 * ```
 */
export const DiffHeader = (h: H, options: {
  readonly title: string
  readonly status: GitStatus | null
  readonly connected: boolean
  readonly refreshing: boolean
}) =>
  h.header.class("diff-header").children(
    h.div.class("diff-header-left").children(
      h.h2.class("diff-header-title").children(options.title),
      options.status !== null && BranchPills(h, options.status),
    ),
    h.div.class("diff-header-right").children(
      options.status !== null && SummaryStats(h, options.status),
      Button(h, {
        props: { disabled: !options.connected || options.refreshing },
        onPress: GitDiffPanelMessage.ClickedRefresh(),
      })
        .attr("aria-label", "Refresh git status")
        .class("btn", "btn-secondary", "diff-refresh-btn")
        .children(options.refreshing ? "Refreshing…" : "Refresh"),
    ),
  )

/** The branch (or detached HEAD), its distance from upstream, and its commits ahead of the base branch. */
const BranchPills = (h: H, status: GitStatus) => {
  const branchLabel = status.detached
    ? `HEAD ${status.headOid !== null ? status.headOid.slice(0, 7) : "(detached)"}`
    : (status.branch ?? "HEAD")
  return [
    h.span.class("diff-branch-pill").children(branchLabel),
    status.upstream !== null &&
      (status.ahead > 0 || status.behind > 0) &&
      h.span
        .attr("title", `Upstream ${status.upstream}`)
        .class("diff-info-pill")
        .children(
          [
            status.ahead > 0 ? `↑${status.ahead}` : "",
            status.behind > 0 ? `↓${status.behind}` : "",
          ].filter((s) => s !== "").join(" "),
        ),
    status.baseBranch !== null &&
      status.commitsAheadOfBase > 0 &&
      h.span.class("diff-info-pill").children(
        `+${status.commitsAheadOfBase} commit${status.commitsAheadOfBase === 1 ? "" : "s"} vs ${status.baseBranch}`,
      ),
  ]
}

/** `div.diff-summary-stats`: file count and total lines added and deleted. */
const SummaryStats = (h: H, status: GitStatus) => {
  let totalAdd = 0
  let totalDel = 0
  for (const file of status.files) {
    totalAdd += (file.stagedAdditions ?? 0) + (file.unstagedAdditions ?? 0)
    totalDel += (file.stagedDeletions ?? 0) + (file.unstagedDeletions ?? 0)
  }
  const fileCount = status.totalFiles
  return h.div.class("diff-summary-stats").children(
    h.span(`${fileCount} file${fileCount === 1 ? "" : "s"}`),
    totalAdd > 0 && h.span.class("diff-stat-add").children(`+${totalAdd}`),
    totalDel > 0 && h.span.class("diff-stat-del").children(`-${totalDel}`),
  )
}
