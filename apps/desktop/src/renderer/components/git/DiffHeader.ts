import type { Html } from "effect/ui/html"
import { Button } from "effect/ui/kit"
import type { GitStatus } from "@ade/protocol"
import { GitDiffPanelMessage } from "./lib/GitDiffPanelModel"
import { buttonClass } from "../kit/lib/styles"

const infoPillClass = "font-mono text-2xs py-0.5 px-1.75 rounded-full bg-bg-2 border border-ui text-tx-2"

type H = Html.H<GitDiffPanelMessage>

/**
 * ```
 * header
 * ├─ div header-left   title, BranchPills
 * └─ div header-right  SummaryStats, Refresh
 * ```
 */
export const DiffHeader = (h: H, options: {
  readonly title: string
  readonly status: GitStatus | null
  readonly connected: boolean
  readonly refreshing: boolean
}) =>
  h.header.class("shrink-0 flex items-center justify-between gap-3 py-2.5 px-4 border-b border-ui bg-bg").children(
    h.div.class("min-w-0 flex items-center flex-wrap gap-2").children(
      h.h2.class("text-base font-semibold truncate").children(options.title),
      options.status !== null && BranchPills(h, options.status),
    ),
    h.div.class("shrink-0 flex items-center gap-2.5").children(
      options.status !== null && SummaryStats(h, options.status),
      Button(h, {
        props: { disabled: !options.connected || options.refreshing },
        onPress: GitDiffPanelMessage.ClickedRefresh(),
      })
        .attr("aria-label", "Refresh git status")
        .class(buttonClass("secondary", "sm"))
        .children(options.refreshing ? "Refreshing…" : "Refresh"),
    ),
  )

/** The branch (or detached HEAD), its distance from upstream, and its commits ahead of the base branch. */
const BranchPills = (h: H, status: GitStatus) => {
  const branchLabel = status.detached
    ? `HEAD ${status.headOid !== null ? status.headOid.slice(0, 7) : "(detached)"}`
    : (status.branch ?? "HEAD")
  return [
    h.span.class("font-mono text-2xs font-semibold py-0.5 px-1.75 rounded-md bg-ui border border-ui-2 text-tx").children(branchLabel),
    status.upstream !== null &&
      (status.ahead > 0 || status.behind > 0) &&
      h.span
        .attr("title", `Upstream ${status.upstream}`)
        .class(infoPillClass)
        .children(
          [
            status.ahead > 0 ? `↑${status.ahead}` : "",
            status.behind > 0 ? `↓${status.behind}` : "",
          ].filter((s) => s !== "").join(" "),
        ),
    status.baseBranch !== null &&
      status.commitsAheadOfBase > 0 &&
      h.span.class(infoPillClass).children(
        `+${status.commitsAheadOfBase} commit${status.commitsAheadOfBase === 1 ? "" : "s"} vs ${status.baseBranch}`,
      ),
  ]
}

/** `div`: file count and total lines added and deleted. */
const SummaryStats = (h: H, status: GitStatus) => {
  let totalAdd = 0
  let totalDel = 0
  for (const file of status.files) {
    totalAdd += (file.stagedAdditions ?? 0) + (file.unstagedAdditions ?? 0)
    totalDel += (file.stagedDeletions ?? 0) + (file.unstagedDeletions ?? 0)
  }
  const fileCount = status.totalFiles
  return h.div.class("flex items-center gap-1.5 font-mono text-xs text-tx-2").children(
    h.span(`${fileCount} file${fileCount === 1 ? "" : "s"}`),
    totalAdd > 0 && h.span.class("text-gr-tx").children(`+${totalAdd}`),
    totalDel > 0 && h.span.class("text-re-tx").children(`-${totalDel}`),
  )
}
