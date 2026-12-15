import { Layer, Schema } from "effect"
import { AsyncResult } from "effect/reactivity"
import { Component, View } from "effect/ui"
import { Html } from "effect/ui/html"
import { AdeClient } from "../../services/AdeClient"
import { WorktreeGitStatus } from "../../services/GitQueries"

export const WorktreeGitBadgeNoDeps = Html.component({
  name: "WorktreeGitBadge",
  props: Schema.Struct({
    path: Schema.String,
    connected: Schema.Boolean,
    variant: Schema.Literals(["sidebar", "tabAction"]),
  }),
  model: Schema.Struct({}),
  message: Schema.Never,
  queries: {
    status: {
      query: WorktreeGitStatus,
      args: ({ props }) => props.connected ? { path: props.path } : undefined,
    },
  },
}).make({
  init: () => ({}),
  update: ($) => $.model,
  view: (h) => {
    const result = h.queries.status
    if (!AsyncResult.isSuccess(result)) return View.text("")
    const { totalFiles, ahead, behind, upstream } = result.value
    const count = totalFiles

    if (h.props.variant === "tabAction") {
      if (count === 0) return View.text("")
      return h.span
        .attr("data-testid", "tab-git-changes-badge")
        .class("text-2xs tabular-nums")
        .children(String(count))
    }

    if (count === 0 && ahead === 0 && behind === 0) return View.text("")
    const abText = [ahead > 0 ? `↑${ahead}` : "", behind > 0 ? `↓${behind}` : ""]
      .filter((part) => part !== "")
      .join(" ")

    return h.span.class("inline-flex items-center gap-1 shrink-0").children(
      abText !== "" &&
        h.span
          .attr("data-testid", "git-ahead-behind")
          .attr("title", upstream !== null ? `Upstream: ${upstream}` : "Upstream との差分")
          .class("text-2xs tabular-nums text-tx-2")
          .children(abText),
      count > 0 &&
        h.span
          .attr("data-testid", "git-changes-badge")
          .attr("aria-label", `変更ファイル ${count} 件`)
          .attr("title", `変更ファイル ${count} 件`)
          .class("inline-flex items-center justify-center min-w-4 h-4 px-1 rounded-full border border-ui-3 text-3xs tabular-nums text-tx-2")
          .children(String(count)),
    )
  },
})

export const WorktreeGitBadge = WorktreeGitBadgeNoDeps.pipe(
  Component.provide(WorktreeGitStatus.layer.pipe(Layer.provide(AdeClient.layer))),
)
