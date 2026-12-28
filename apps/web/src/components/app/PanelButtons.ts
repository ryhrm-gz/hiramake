import { Schema } from "effect";
import { AsyncResult } from "effect/reactivity";
import { Mount, UiSchema } from "effect/ui";
import { Html } from "effect/ui/html";
import { RunName, type TerminalInfo } from "@hiramake/protocol";
import { PanelButtonsAction } from "@hiramake/protocol/window";
import { WorktreeTerminals } from "../../services/TerminalQueries";
import { isRunning, runsIn } from "../terminal/lib/runs";
import { ShowPanelButtons } from "./lib/windowParts";

const PanelButtonsMessage = UiSchema.TaggedEnum({ Acted: { action: PanelButtonsAction } });

const known = (terminals: AsyncResult.AsyncResult<ReadonlyArray<TerminalInfo>, unknown>) =>
  AsyncResult.isSuccess(terminals) ? terminals.value : [];

export const PanelButtonsEvents = UiSchema.TaggedEnum({
  Toggled: {},
  ToggledFull: {},
  ToggledTerminal: {},
  ClickedStartRun: { runId: Schema.String },
  ClickedStopRun: { terminalId: Schema.String },
});

/**
 * The buttons at the end of the window's toolbar that open and close the side panel, and make it full, after
 * the one that starts and stops the project's run commands, if it has any. The panel's is marked while a terminal runs
 * in the worktree, whether or not it is shown.
 */
export const PanelButtonsNoDeps = Html.component({
  name: "PanelButtons",
  props: Schema.Struct({
    open: Schema.Boolean,
    full: Schema.Boolean,
    /** The shown worktree's folder. */
    path: Schema.String,
    connected: Schema.Boolean,
    /** The project's run commands. */
    commands: Schema.Array(RunName),
  }),
  model: Schema.Null,
  message: PanelButtonsMessage,
  events: PanelButtonsEvents,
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
        return $.emit(PanelButtonsEvents.ClickedStopRun({ terminalId: run.terminal.terminalId }));
      }
      return run?.startable === true ? $.emit(PanelButtonsEvents.ClickedStartRun({ runId })) : $.model;
    },
  },
  view: (h) => {
    const { open, full, commands } = h.props;
    const terminals = known(h.queries.terminals);
    const terminalRunning = terminals.some(({ run, status }) => run === null && status === "running");
    // One goes on when its command is taken out of the settings.
    const runs = runsIn(commands, terminals)
      .filter((run) => run.startable || isRunning(run))
      .map((run) => ({ runId: run.runId, name: run.name, running: isRunning(run) }));
    return h.div
      .class("hidden")
      .onMount(
        ShowPanelButtons({ state: { open, full, terminalRunning, runs } }).pipe(
          Mount.map((action) => PanelButtonsMessage.Acted({ action })),
        ),
      );
  },
});
