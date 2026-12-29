import { Schema } from "effect";
import { AsyncResult } from "effect/reactivity";
import { Mount, UiSchema } from "effect/ui";
import { Html } from "effect/ui/html";
import { RunName, type TerminalInfo } from "@hiramake/protocol";
import { ToolbarButtonsAction } from "@hiramake/protocol/window";
import { WorktreeTerminals } from "../../services/TerminalQueries";
import { isRunning, runsIn } from "../terminal/lib/runs";
import { ShowToolbarButtons } from "./lib/windowParts";

const ToolbarButtonsMessage = UiSchema.TaggedEnum({ Acted: { action: ToolbarButtonsAction } });

const known = (terminals: AsyncResult.AsyncResult<ReadonlyArray<TerminalInfo>, unknown>) =>
  AsyncResult.isSuccess(terminals) ? terminals.value : [];

export const ToolbarButtonsEvents = UiSchema.TaggedEnum({
  ToggledTerminal: {},
  ClickedStartRun: { runId: Schema.String },
  ClickedStopRun: { terminalId: Schema.String },
});

/**
 * The button at the end of the window's toolbar that starts and stops the repository's run commands, if it has any. The
 * app's shortcut for the terminal comes by here too.
 */
export const ToolbarButtonsNoDeps = Html.component({
  name: "ToolbarButtons",
  props: Schema.Struct({
    /** The shown worktree's folder. */
    path: Schema.String,
    connected: Schema.Boolean,
    /** The repository's run commands. */
    commands: Schema.Array(RunName),
  }),
  model: Schema.Null,
  message: ToolbarButtonsMessage,
  events: ToolbarButtonsEvents,
  queries: {
    terminals: {
      query: WorktreeTerminals,
      dropPrevious: true,
      args: ({ props }) => (props.connected ? { path: props.path } : undefined),
    },
  },
}).make({
  init: () => null,
  update: {
    Acted: ($, { action }) => {
      if (action._tag !== "ToggledRun") return $.emit(action);
      const { runId } = action;
      const run = runsIn($.props.commands, known($.queries.terminals)).find((item) => item.runId === runId);
      if (run?.terminal?.status === "running") {
        return $.emit(ToolbarButtonsEvents.ClickedStopRun({ terminalId: run.terminal.terminalId }));
      }
      return run?.startable === true ? $.emit(ToolbarButtonsEvents.ClickedStartRun({ runId })) : $.model;
    },
  },
  view: (h) => {
    const { commands } = h.props;
    // One goes on when its command is taken out of the settings.
    const runs = runsIn(commands, known(h.queries.terminals))
      .filter((run) => run.startable || isRunning(run))
      .map((run) => ({ runId: run.runId, name: run.name, running: isRunning(run) }));
    return h.div
      .class("hidden")
      .onMount(
        ShowToolbarButtons({ state: { runs } }).pipe(Mount.map((action) => ToolbarButtonsMessage.Acted({ action }))),
      );
  },
});
