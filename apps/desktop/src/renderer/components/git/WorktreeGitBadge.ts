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
        .class("font-mono text-3xs font-bold py-px px-1.25 rounded-full bg-bl-bg-2 text-bl-tx leading-[1.3]")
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
          .attr("title", upstream !== null ? `Upstream ${upstream}` : "Upstream ahead/behind")
          .class("font-mono text-3xs font-semibold text-tx-2 tracking-[-0.02em]")
          .children(abText),
      count > 0 &&
        h.span
          .attr("data-testid", "git-changes-badge")
          .attr("aria-label", `${count} changed file${count === 1 ? "" : "s"}`)
          .attr("title", `${count} changed file${count === 1 ? "" : "s"}`)
          .class("font-mono text-3xs font-semibold py-px px-1.25 rounded-full bg-ui border border-ui-2 text-tx leading-[1.3]")
          .children(String(count)),
    )
  },
})

export const WorktreeGitBadge = WorktreeGitBadgeNoDeps.pipe(
  Component.provide(WorktreeGitStatus.layer.pipe(Layer.provide(AdeClient.layer))),
)
