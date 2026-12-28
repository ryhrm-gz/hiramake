import { Schema } from "effect";
import { AsyncResult } from "effect/reactivity";
import { Mount, UiSchema } from "effect/ui";
import { Html } from "effect/ui/html";
import { Button } from "effect/ui/kit";
import { RunName } from "@hiramake/protocol";
import { WorktreeTerminals } from "../../services/TerminalQueries";
import { paneErrorClass, paneHeaderClass } from "../files/lib/styles";
import { CenterState, LoadingState } from "../kit/CenterState";
import { buttonClass } from "../kit/lib/styles";
import { selectMenu } from "../kit/SelectMenu";
import { AttachTerminal, TerminalMountEvent } from "./lib/TerminalMounts";
import { isRunning, type Run, runsIn } from "./lib/runs";
import { terminalScrollbarClass } from "./lib/styles";

const RunPanelMessage = UiSchema.TaggedEnum({
  PickedRun: { runId: Schema.String },
  ClickedStart: { runId: Schema.String },
  ClickedStop: { terminalId: Schema.String },
  ClickedReconnect: {},
  TerminalMounted: { terminalId: Schema.String, event: TerminalMountEvent },
});
type RunPanelMessage = typeof RunPanelMessage.Type;

type H = Html.H<RunPanelMessage>;

export const RunPanelEvents = UiSchema.TaggedEnum({
  Picked: { runId: Schema.String },
  ClickedStart: { runId: Schema.String },
  ClickedStop: { terminalId: Schema.String },
});

/**
 * What one of the project's run commands prints in a worktree. They start and stop with the button in the toolbar, and
 * go on when this tab is closed. A command that has ended keeps its output until it is started again.
 *
 * ```
 * section run-panel
 * ├─ RunHeader (with more than one to pick from)
 * ├─ EndedNotice | LostConnection (over the output)
 * └─ Output, or LoadingState | CenterState without a run
 * ```
 */
export const RunPanelNoDeps = Html.component({
  name: "RunPanel",
  props: Schema.Struct({
    /** The folder of the worktree. */
    path: Schema.String,
    connected: Schema.Boolean,
    /** The project's run commands. */
    commands: Schema.Array(RunName),
    /** The one picked or started last. Without it, the first that runs is shown, or else the first. */
    picked: Schema.NullOr(Schema.String),
    /** Those on their way, by their ids. */
    starting: Schema.Array(Schema.String),
  }),
  model: Schema.Struct({
    /** The run of which the connection was lost. */
    lost: Schema.NullOr(Schema.String),
    /** How often the user has connected again. */
    reconnects: Schema.Int,
  }),
  message: RunPanelMessage,
  events: RunPanelEvents,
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
  },
  view: (h, { lost, reconnects }) => {
    const { connected, commands, picked, starting } = h.props;
    const { terminals } = h.queries;
    const runs = runsIn(commands, AsyncResult.isSuccess(terminals) ? terminals.value : []);
    const run = runs.find(({ runId }) => runId === picked) ?? runs.find(isRunning) ?? runs[0];
    const isStarting = run !== undefined && starting.includes(run.runId);
    return h.section
      .attr("aria-label", "実行")
      .class("flex-1 min-h-0 flex flex-col bg-bg overflow-hidden")
      .children(
        run !== undefined && runs.length > 1 && RunHeader(h, runs, run),
        ...(run?.terminal != null
          ? [
              lost === run.terminal.terminalId
                ? LostConnection(h)
                : !isRunning(run) && EndedNotice(h, run, { canStart: run.startable && !isStarting }),
              Output(h, run.terminal.terminalId, reconnects),
            ]
          : [
              !connected
                ? CenterState(h, { text: "サーバー接続を待機中…" })
                : AsyncResult.isFailure(terminals)
                  ? CenterState(h, { text: "実行の状態を取得できませんでした。", alert: true })
                  : !AsyncResult.isSuccess(terminals) || isStarting
                    ? LoadingState(h, "読み込み中…")
                    : NotStarted(h, run),
            ]),
      );
  },
});

/** Picks the run command that is shown, and stops it. What starts it is below, with how it ended. */
const RunHeader = (h: H, runs: ReadonlyArray<Run>, shown: Run) =>
  h.header
    .key("header")
    .class(paneHeaderClass, "text-xs")
    .children(
      selectMenu(h, {
        key: "run",
        label: "表示する実行コマンド",
        labelClass: "sr-only",
        fieldClass: "min-w-0 -ml-2 flex",
        value: shown.runId,
        options: runs.map((run) => ({ value: run.runId, label: isRunning(run) ? `${run.name}（実行中）` : run.name })),
        onPick: (runId) => RunPanelMessage.PickedRun({ runId }),
      }),
      shown.terminal !== null &&
        isRunning(shown) &&
        Button(h, { onPress: RunPanelMessage.ClickedStop({ terminalId: shown.terminal.terminalId }) })
          .class(buttonClass("secondary", "xs"), "shrink-0")
          .children("停止"),
    );

const NotStarted = (h: H, run: Run | undefined) =>
  run === undefined
    ? CenterState(h, {
        heading: "実行コマンドが設定されていません",
        text: "設定の「プロジェクト」で、開発サーバーの起動などのコマンドを設定できます。",
      })
    : CenterState(h, { text: "実行コマンドはまだ実行されていません。" }).children(
        StartButton(h, run, { label: "実行", disabled: false }),
      );

const StartButton = (
  h: H,
  { runId }: Run,
  { label, disabled }: { readonly label: string; readonly disabled: boolean },
) =>
  Button(h, { props: { disabled }, onPress: RunPanelMessage.ClickedStart({ runId }) })
    .class(buttonClass("secondary", "xs"), "shrink-0")
    .children(label);

/** How the run ended, with the button to start it again. */
const EndedNotice = (h: H, run: Run, { canStart }: { readonly canStart: boolean }) => {
  const exitCode = run.terminal?.exitCode ?? null;
  return h.div
    .key("ended")
    .attr("role", "status")
    .class(paneHeaderClass, "text-xs text-tx-2")
    .children(
      h.span
        .class("min-w-0", (exitCode ?? 0) !== 0 && "text-re-tx")
        .children(exitCode === null ? "停止しました" : `終了しました（終了コード ${exitCode}）`),
      StartButton(h, run, { label: "再実行", disabled: !canStart }),
    );
};

const LostConnection = (h: H) =>
  h.div
    .key("lost")
    .attr("role", "alert")
    .class("flex items-center justify-between gap-2", paneErrorClass)
    .children(
      h.span.class("min-w-0").children("出力との接続が切れました。"),
      Button(h, { onPress: RunPanelMessage.ClickedReconnect() })
        .class(buttonClass("secondary", "xs"), "shrink-0")
        .children("再接続"),
    );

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
