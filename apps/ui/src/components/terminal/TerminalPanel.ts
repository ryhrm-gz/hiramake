import { Schema } from "effect";
import { Command, Mount } from "effect/ui";
import { Html } from "effect/ui/html";
import { Button } from "effect/ui/kit";
import { OpenTerminal } from "../../services/TerminalQueries";
import { CenterState, LoadingState } from "../kit/CenterState";
import { buttonClass } from "../kit/lib/styles";
import { AttachTerminal } from "./lib/TerminalMounts";
import { TerminalPanelEvents, TerminalPanelMessage, TerminalPanelModel } from "./lib/TerminalPanelModel";

type H = Html.H<TerminalPanelMessage>;

const openTerminal = (props: { readonly terminalId: string; readonly cwd: string }, takesKeyboard: boolean) =>
  OpenTerminal.make({ terminalId: props.terminalId, cwd: props.cwd }).pipe(
    Command.match({
      onSuccess: () => TerminalPanelMessage.SucceededOpenTerminal({ takesKeyboard }),
      onFailure: (err) => TerminalPanelMessage.FailedOpenTerminal({ message: err.message }),
    }),
  );

/**
 * xterm's scrollbar as a thin pill: the slider keeps its 14px to be grabbed by, and is only filled inside its border.
 * xterm sets its `background` in a stylesheet of its own, which would undo the clip.
 */
const scrollbarClass =
  "[&_.slider]:rounded-full [&_.slider]:border-4 [&_.slider]:border-transparent [&_.slider]:bg-clip-padding!";

/**
 * One terminal, in a tab of its own. Its shell starts when the tab is first shown, and runs on while another is. The
 * parent closes the tab, and ends the shell with it.
 *
 * ```
 * section terminal-panel
 * ├─ TerminalNotice (while it could not be opened, or lost its connection)
 * └─ div body  AttachTerminal, or LoadingState | CenterState until it is opened
 * ```
 */
export const TerminalPanelNoDeps = Html.component({
  name: "TerminalPanel",
  props: Schema.Struct({
    terminalId: Schema.String,
    cwd: Schema.String,
    connected: Schema.Boolean,
    /** Whether the user can type in it at once. Read when the panel comes into view. */
    takesKeyboard: Schema.Boolean,
  }),
  model: TerminalPanelModel,
  message: TerminalPanelMessage,
  events: TerminalPanelEvents,
}).make({
  init: ($) => {
    const closed = $.set({ opened: 0, takesKeyboard: false, connection: "connecting", error: null });
    return $.props.connected ? closed.run(openTerminal($.props, $.props.takesKeyboard)) : closed;
  },
  onPropsChange: (props, prev) => (props.connected && !prev.connected ? TerminalPanelMessage.FoundServer() : undefined),
  update: {
    // A server that was started again has no shell for the tab any more, so it gets a new one. The user may be typing
    // elsewhere.
    FoundServer: ($) =>
      $.model.connection === "connected" ? $.model : $.evolve({ error: null }).run(openTerminal($.props, false)),
    SucceededOpenTerminal: ($, { takesKeyboard }) =>
      $.evolve({ opened: (n) => n + 1, takesKeyboard, connection: "connecting", error: null }),
    FailedOpenTerminal: ($, { message }) => $.evolve({ error: message }),
    ClickedRetry: ($) => $.evolve({ error: null }).run(openTerminal($.props, true)),
    TerminalMounted: ($, { event }) => {
      switch (event._tag) {
        case "Connected":
          return $.evolve({ connection: "connected" });
        case "Disconnected":
          return $.evolve({ connection: "disconnected" });
        case "Exited":
          return $.emit(TerminalPanelEvents.Exited());
      }
    },
  },
  view: (h, { opened, takesKeyboard, connection, error }) => {
    const { connected, terminalId } = h.props;
    const retry = { disabled: !connected || h.isRunning(OpenTerminal) };
    return h.section
      .attr("aria-label", "ターミナル")
      .class("flex-1 min-h-0 flex flex-col bg-bg overflow-hidden")
      .children(
        error !== null
          ? TerminalNotice(h, { ...retry, text: error, action: "もう一度試す" })
          : connection === "disconnected" &&
              TerminalNotice(h, { ...retry, text: "ターミナルとの接続が切れました。", action: "再接続" }),
        h.div
          .key("body")
          .class("flex-1 min-h-0 flex flex-col overflow-hidden py-1 pl-2")
          .children(
            opened > 0
              ? h.div
                  .key(`xterm:${opened}`)
                  .class("flex-1 min-h-0 overflow-hidden size-full", scrollbarClass)
                  .onMount(
                    AttachTerminal({ terminalId, takesKeyboard }).pipe(
                      Mount.map((event) => TerminalPanelMessage.TerminalMounted({ event })),
                    ),
                  )
              : error === null &&
                  (connected
                    ? LoadingState(h, "ターミナルを起動中…")
                    : CenterState(h, { text: "サーバー接続を待機中…" })),
          ),
      );
  },
});

/** What is wrong with the terminal, and the button to open it again. */
const TerminalNotice = (
  h: H,
  { text, action, disabled }: { readonly text: string; readonly action: string; readonly disabled: boolean },
) =>
  h.div
    .key("notice")
    .attr("role", "alert")
    .class(
      "shrink-0 flex items-center justify-between gap-2 px-3 py-1.5 border-b border-re-ui bg-re-bg text-xs text-re-tx",
    )
    .children(
      h.span.class("min-w-0").children(text),
      Button(h, { props: { disabled }, onPress: TerminalPanelMessage.ClickedRetry() })
        .class(buttonClass("secondary", "xs"), "shrink-0")
        .children(action),
    );
