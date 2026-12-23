import { Layer, Schema } from "effect";
import { AsyncResult } from "effect/reactivity";
import { Component, View } from "effect/ui";
import { Html } from "effect/ui/html";
import { HiramakeClient } from "../../services/HiramakeClient";
import { WorktreeGitStatus } from "../../services/GitQueries";
import { ChangedFilesBadge } from "./ChangeMark";

export const WorktreeGitBadgeNoDeps = Html.component({
  name: "WorktreeGitBadge",
  props: Schema.Struct({
    path: Schema.String,
    connected: Schema.Boolean,
  }),
  model: Schema.Struct({}),
  message: Schema.Never,
  queries: {
    status: {
      query: WorktreeGitStatus,
      args: ({ props }) => (props.connected ? { path: props.path } : undefined),
    },
  },
}).make({
  init: () => ({}),
  update: ($) => $.model,
  view: (h) => {
    const result = h.queries.status;
    if (!AsyncResult.isSuccess(result)) return View.text("");
    const { totalFiles: count, ahead, behind, upstream } = result.value;
    if (count === 0 && ahead === 0 && behind === 0) return View.text("");
    const abText = [ahead > 0 ? `↑${ahead}` : "", behind > 0 ? `↓${behind}` : ""]
      .filter((part) => part !== "")
      .join(" ");

    return h.span.class("inline-flex items-center gap-1 shrink-0").children(
      abText !== "" &&
        h.span
          .attr("data-testid", "git-ahead-behind")
          .attr("title", upstream !== null ? `Upstream: ${upstream}` : "Upstream との差分")
          .class("text-2xs tabular-nums text-tx-2")
          .children(abText),
      ChangedFilesBadge(h, count),
    );
  },
});

export const WorktreeGitBadge = WorktreeGitBadgeNoDeps.pipe(
  Component.provide(WorktreeGitStatus.layer.pipe(Layer.provide(HiramakeClient.layer))),
);
