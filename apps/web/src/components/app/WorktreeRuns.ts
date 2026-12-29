import { Schema } from "effect";
import { AsyncResult } from "effect/reactivity";
import { View } from "effect/ui";
import { Html } from "effect/ui/html";
import { WorktreeTerminals } from "../../services/TerminalQueries";
import { ShowWorktreeRuns } from "./lib/windowParts";

/** Tells the window's sidebar which run commands run in a worktree, while any does. */
export const WorktreeRunsNoDeps = Html.component({
  name: "WorktreeRuns",
  props: Schema.Struct({
    path: Schema.String,
    connected: Schema.Boolean,
  }),
  model: Schema.Struct({}),
  message: Schema.Never,
  queries: {
    terminals: {
      query: WorktreeTerminals,
      args: ({ props }) => (props.connected ? { path: props.path } : undefined),
    },
  },
}).make({
  init: () => ({}),
  update: ($) => $.model,
  view: (h) => {
    const result = h.queries.terminals;
    const names = AsyncResult.isSuccess(result)
      ? result.value.flatMap(({ run, status }) => (run !== null && status === "running" ? [run.name] : []))
      : [];
    return names.length === 0
      ? View.text("")
      : h.div.onMount(ShowWorktreeRuns({ state: { path: h.props.path, names } }));
  },
});
