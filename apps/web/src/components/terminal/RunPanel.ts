import { Schema } from "effect";
import { AsyncResult } from "effect/reactivity";
import { Mount, UiSchema } from "effect/ui";
import { Html } from "effect/ui/html";
import { Button } from "effect/ui/kit";
import { type Language } from "@hiramake/i18n";
import { RunName, terminalNameOf } from "@hiramake/protocol";
import { AppLocale, t } from "../../services/AppLanguage";
import { PassageComment } from "../../services/PassageComments";
import { WorktreeTerminals } from "../../services/TerminalQueries";
import { SelectionComment } from "../comment/SelectionComment";
import { paneErrorClass, paneHeaderClass } from "../files/lib/styles";
import { CenterState, LoadingState } from "../kit/CenterState";
import { buttonClass } from "../kit/lib/styles";
import { selectMenu } from "../kit/SelectMenu";
import { AttachTerminal, TerminalMountEvent } from "./lib/TerminalMounts";
import { isRunning, type Run, runsIn } from "./lib/runs";
import { terminalScrollbarClass } from "./lib/styles";
import { runTitle } from "./lib/terminalNames";

const RunPanelMessage = UiSchema.TaggedEnum({
  PickedRun: { runId: Schema.String },
  ClickedStart: { runId: Schema.String },
  ClickedStop: { terminalId: Schema.String },
  ClickedReconnect: {},
  TerminalMounted: { terminalId: Schema.String, event: TerminalMountEvent },
  Commented: PassageComment.fields,
});
type RunPanelMessage = typeof RunPanelMessage.Type;

type H = Html.H<RunPanelMessage>;

export const RunPanelEvents = UiSchema.TaggedEnum({
  Picked: { runId: Schema.String },
  ClickedStart: { runId: Schema.String },
  ClickedStop: { terminalId: Schema.String },
  /** On what is selected in the output. */
  Commented: PassageComment.fields,
});

/**
 * What one of the repository's run commands prints in a worktree. They start and stop with the button in the toolbar, and
 * go on when this tab is closed. A command that has ended keeps its output until it is started again.
 *
 * ```
 * section run-panel
 * ├─ RunHeader (with more than one to pick from)
 * ├─ EndedNotice | LostConnection (over the output)
 * ├─ SelectionComment (over the output, while there is a composer)
 * └─ Output, or LoadingState | CenterState without a run
 * ```
 */
export const RunPanelNoDeps = Html.component({
  name: "RunPanel",
  props: Schema.Struct({
    /** The folder of the worktree. */
    path: Schema.String,
    connected: Schema.Boolean,
    /** The repository's run commands. */
    commands: Schema.Array(RunName),
    /** The one picked or started last. Without it, the first that runs is shown, or else the first. */
    picked: Schema.NullOr(Schema.String),
    /** Those on their way, by their ids. */
    starting: Schema.Array(Schema.String),
    /** The tab whose composer gets the comments on what is selected; null without one. */
    composer: Schema.NullOr(Schema.String),
  }),
  model: Schema.Struct({
    /** The run of which the connection was lost. */
    lost: Schema.NullOr(Schema.String),
    /** How often the user has connected again. */
    reconnects: Schema.Int,
  }),
  message: RunPanelMessage,
  events: RunPanelEvents,
  reads: { lang: { provider: AppLocale, optional: true } },
  queries: {
    terminals: {
      query: WorktreeTerminals,
      dropPrevious: true,
      args: ({ props }) => (props.connected ? { path: props.path } : undefined),
    },
  },
}).make({
  init: () => ({ lost: null, reconnects: 0 }),
  update: {
    PickedRun: ($, { runId }) => $.emit(RunPanelEvents.Picked({ runId })),
    ClickedStart: ($, { runId }) => $.emit(RunPanelEvents.ClickedStart({ runId })),
    ClickedStop: ($, { terminalId }) => $.emit(RunPanelEvents.ClickedStop({ terminalId })),
    ClickedReconnect: ($) => $.evolve({ lost: null, reconnects: (n) => n + 1 }),
    TerminalMounted: ($, { terminalId, event }) =>
      $.evolve({ lost: event._tag === "Disconnected" ? terminalId : null }),
    Commented: ($, comment) => $.emit(RunPanelEvents.Commented(comment)),
  },
  view: (h, { lost, reconnects }) => {
    const lang = h.reads.lang;
    const tr = t(lang);
    const { connected, commands, picked, starting, composer } = h.props;
    const { terminals } = h.queries;
    const runs = runsIn(commands, AsyncResult.isSuccess(terminals) ? terminals.value : []);
    const run = runs.find(({ runId }) => runId === picked) ?? runs.find(isRunning) ?? runs[0];
    const isStarting = run !== undefined && starting.includes(run.runId);
    return h.section
      .attr("aria-label", tr("common.toolRun"))
      .class("flex-1 min-h-0 flex flex-col bg-bg overflow-hidden")
      .children(
        run !== undefined && runs.length > 1 && RunHeader(h, runs, run, lang),
        ...(run?.terminal != null
          ? [
              lost === run.terminal.terminalId
                ? LostConnection(h, lang)
                : !isRunning(run) && EndedNotice(h, run, { canStart: run.startable && !isStarting }, lang),
              composer !== null &&
                SelectionComment(h, {
                  key: `comment:${run.terminal.terminalId}`,
                  props: {
                    source: {
                      _tag: "Terminal",
                      terminalId: run.terminal.terminalId,
                      name: terminalNameOf({ terminalId: run.terminal.terminalId, run }),
                      title: runTitle(run, lang),
                    },
                    composer,
                  },
                  onEmit: { Commented: (comment) => RunPanelMessage.Commented(comment) },
                }),
              Output(h, run.terminal.terminalId, reconnects),
            ]
          : [
              !connected
                ? CenterState(h, { text: tr("common.waitingForServer") })
                : AsyncResult.isFailure(terminals)
                  ? CenterState(h, { text: tr("run.statusLoadFailed"), alert: true })
                  : !AsyncResult.isSuccess(terminals) || isStarting
                    ? LoadingState(h, tr("common.loading"))
                    : NotStarted(h, run, lang),
            ]),
      );
  },
});

/** Picks the run command that is shown, and stops it. What starts it is below, with how it ended. */
const RunHeader = (h: H, runs: ReadonlyArray<Run>, shown: Run, lang?: Language) => {
  const tr = t(lang);
  return h.header
    .key("header")
    .class(paneHeaderClass, "text-xs")
    .children(
      selectMenu(h, {
        key: "run",
        label: tr("run.selectorLabel"),
        fieldClass: "min-w-0 -ml-2 flex",
        value: shown.runId,
        options: runs.map((run) => ({
          value: run.runId,
          label: isRunning(run) ? tr("run.optionRunning", { name: run.name }) : run.name,
        })),
        onPick: (runId) => RunPanelMessage.PickedRun({ runId }),
      }),
      shown.terminal !== null &&
        isRunning(shown) &&
        Button(h, { onPress: RunPanelMessage.ClickedStop({ terminalId: shown.terminal.terminalId }) })
          .class(buttonClass("secondary", "xs"), "shrink-0")
          .children(tr("common.stop")),
    );
};

const NotStarted = (h: H, run: Run | undefined, lang?: Language) => {
  const tr = t(lang);
  return run === undefined
    ? CenterState(h, {
        heading: tr("run.emptyHeading"),
        text: tr("run.emptyText"),
      })
    : CenterState(h, { text: tr("run.notStarted") }).children(
        StartButton(h, run, { label: tr("common.run"), disabled: false }),
      );
};

const StartButton = (
  h: H,
  { runId }: Run,
  { label, disabled }: { readonly label: string; readonly disabled: boolean },
) =>
  Button(h, { props: { disabled }, onPress: RunPanelMessage.ClickedStart({ runId }) })
    .class(buttonClass("secondary", "xs"), "shrink-0")
    .children(label);

/** How the run ended, with the button to start it again. */
const EndedNotice = (h: H, run: Run, { canStart }: { readonly canStart: boolean }, lang?: Language) => {
  const tr = t(lang);
  const exitCode = run.terminal?.exitCode ?? null;
  return h.div
    .key("ended")
    .attr("role", "status")
    .class(paneHeaderClass, "text-xs text-tx-2")
    .children(
      h.span
        .class("min-w-0", (exitCode ?? 0) !== 0 && "text-re-tx")
        .children(exitCode === null ? tr("run.stopped") : tr("run.exited", { code: exitCode })),
      StartButton(h, run, { label: tr("run.rerun"), disabled: !canStart }),
    );
};

const LostConnection = (h: H, lang?: Language) => {
  const tr = t(lang);
  return h.div
    .key("lost")
    .attr("role", "alert")
    .class("flex items-center justify-between gap-2", paneErrorClass)
    .children(
      h.span.class("min-w-0").children(tr("run.disconnected")),
      Button(h, { onPress: RunPanelMessage.ClickedReconnect() })
        .class(buttonClass("secondary", "xs"), "shrink-0")
        .children(tr("run.reconnect")),
    );
};

/** The terminal the command runs in, which also takes what is typed. */
const Output = (h: H, terminalId: string, reconnects: number) =>
  h.div
    .key(`output:${terminalId}:${reconnects}`)
    .class("flex-1 min-h-0 flex flex-col overflow-hidden py-1 pl-2")
    .children(
      h.div
        .class("flex-1 min-h-0 overflow-hidden size-full", terminalScrollbarClass)
        .onMount(
          AttachTerminal({ terminalId, takesKeyboard: false }).pipe(
            Mount.map((event) => RunPanelMessage.TerminalMounted({ terminalId, event })),
          ),
        ),
    );
