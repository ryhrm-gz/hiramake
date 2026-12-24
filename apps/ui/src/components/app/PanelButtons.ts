import { Schema } from "effect";
import { AsyncResult } from "effect/reactivity";
import { Mount, UiSchema } from "effect/ui";
import { Html } from "effect/ui/html";
import { PanelButtonsAction } from "@hiramake/protocol/window";
import { WorktreeTerminals } from "../../services/TerminalQueries";
import { ShowPanelButtons } from "./lib/windowParts";

const PanelButtonsMessage = UiSchema.TaggedEnum({ Acted: { action: PanelButtonsAction } });

/**
 * The buttons at the end of the window's toolbar that open and close the side panel, and make it full. The first is
 * marked while a terminal runs in the worktree, whether or not it is shown.
 */
export const PanelButtonsNoDeps = Html.component({
  name: "PanelButtons",
  props: Schema.Struct({
    open: Schema.Boolean,
    full: Schema.Boolean,
    /** The shown worktree's folder. */
    path: Schema.String,
    connected: Schema.Boolean,
  }),
  model: Schema.Null,
  message: PanelButtonsMessage,
  events: PanelButtonsAction,
  queries: {
    terminals: {
      query: WorktreeTerminals,
      dropPrevious: true,
      args: ({ props }) => (props.connected ? { path: props.path } : undefined),
    },
  },
}).make({
  init: () => null,
  update: { Acted: ($, { action }) => $.emit(action) },
  view: (h) => {
    const { open, full } = h.props;
    const { terminals } = h.queries;
    const terminalRunning =
      AsyncResult.isSuccess(terminals) && terminals.value.some(({ status }) => status === "running");
    return h.div
      .class("hidden")
      .onMount(
        ShowPanelButtons({ state: { open, full, terminalRunning } }).pipe(
          Mount.map((action) => PanelButtonsMessage.Acted({ action })),
        ),
      );
  },
});
