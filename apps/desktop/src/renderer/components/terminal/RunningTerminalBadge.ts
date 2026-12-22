import { Schema } from "effect";
import { AsyncResult } from "effect/reactivity";
import { View } from "effect/ui";
import { Html } from "effect/ui/html";
import { WorktreeTerminals } from "../../services/TerminalQueries";

/**
 * A green dot while a terminal runs in the worktree, whether or not its drawer is open. It sits in the top right
 * corner of the nearest positioned element.
 */
export const RunningTerminalBadgeNoDeps = Html.component({
  name: "RunningTerminalBadge",
  props: Schema.Struct({
    path: Schema.String,
    connected: Schema.Boolean,
  }),
  model: Schema.Struct({}),
  message: Schema.Never,
  queries: {
    terminals: {
      query: WorktreeTerminals,
      dropPrevious: true,
      args: ({ props }) => (props.connected ? { path: props.path } : undefined),
    },
  },
}).make({
  init: () => ({}),
  update: ($) => $.model,
  view: (h) => {
    const result = h.queries.terminals;
    const running = AsyncResult.isSuccess(result) && result.value.some(({ status }) => status === "running");
    if (!running) return View.text("");
    return h.span
      .attr("role", "img")
      .attr("aria-label", "実行中のターミナルあり")
      .class("absolute top-0.5 right-0.5 size-1.5 rounded-full bg-gr pointer-events-none");
  },
});
