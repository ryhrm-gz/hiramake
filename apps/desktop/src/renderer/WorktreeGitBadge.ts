import * as stylex from "@stylexjs/stylex"
import { Layer, Schema } from "effect"
import { AsyncResult } from "effect/reactivity"
import { Component, View } from "effect/ui"
import { Html } from "effect/ui/html"
import { AdeClient } from "./AdeClient"
import { WorktreeGitStatus } from "./GitQueries"
import { colors, fonts } from "./tokens.stylex"

const styles = stylex.create({
  sidebarWrap: {
    display: "inline-flex",
    alignItems: "center",
    gap: 4,
    flexShrink: 0,
  },
  aheadBehind: {
    fontFamily: fonts.mono,
    fontSize: 10,
    fontWeight: 600,
    color: colors.textSecondary,
    letterSpacing: "-0.02em",
  },
  sidebarCount: {
    fontFamily: fonts.mono,
    fontSize: 10,
    fontWeight: 600,
    paddingBlock: 1,
    paddingInline: 5,
    borderRadius: 999,
    backgroundColor: colors.bgElevated,
    borderWidth: 1,
    borderStyle: "solid",
    borderColor: colors.border,
    color: colors.textPrimary,
    lineHeight: 1.3,
  },
  tabCount: {
    fontFamily: fonts.mono,
    fontSize: 10,
    fontWeight: 700,
    paddingBlock: 1,
    paddingInline: 5,
    borderRadius: 999,
    backgroundColor: colors.runningBg,
    color: colors.runningText,
    lineHeight: 1.3,
  },
})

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
        .attrs(stylex.attrs(styles.tabCount))
        .children(String(count))
    }

    if (count === 0 && ahead === 0 && behind === 0) return View.text("")
    const abText = [ahead > 0 ? `↑${ahead}` : "", behind > 0 ? `↓${behind}` : ""]
      .filter((part) => part !== "")
      .join(" ")

    return h.span.attrs(stylex.attrs(styles.sidebarWrap)).children(
      abText !== "" &&
        h.span
          .attr("data-testid", "git-ahead-behind")
          .attr("title", upstream !== null ? `Upstream ${upstream}` : "Upstream ahead/behind")
          .attrs(stylex.attrs(styles.aheadBehind))
          .children(abText),
      count > 0 &&
        h.span
          .attr("data-testid", "git-changes-badge")
          .attr("aria-label", `${count} changed file${count === 1 ? "" : "s"}`)
          .attr("title", `${count} changed file${count === 1 ? "" : "s"}`)
          .attrs(stylex.attrs(styles.sidebarCount))
          .children(String(count)),
    )
  },
})

export const WorktreeGitBadge = WorktreeGitBadgeNoDeps.pipe(
  Component.provide(WorktreeGitStatus.layer.pipe(Layer.provide(AdeClient.layer))),
)
