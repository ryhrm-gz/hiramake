import { Schema } from "effect";
import { Command, Mount } from "effect/ui";
import { Html } from "effect/ui/html";
import { Button } from "effect/ui/kit";
import { AppLocale, t } from "../../services/AppLanguage";
import { OpenTerminal } from "../../services/TerminalQueries";
import { SelectionComment } from "../comment/SelectionComment";
import { CenterState, LoadingState } from "../kit/CenterState";
import { paneErrorClass } from "../files/lib/styles";
import { buttonClass } from "../kit/lib/styles";
import { terminalScrollbarClass } from "./lib/styles";
import { onPhone } from "../../services/device";
import { AttachTerminal } from "./lib/TerminalMounts";
import { TerminalKeys } from "./TerminalKeys";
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
 * One terminal, in a tab of its own. Its shell starts when the tab is first shown, and runs on while another is. The
 * parent closes the tab, and ends the shell with it.
 *
 * ```
 * section terminal-panel
 * ├─ SelectionComment (while there is a composer)
 * ├─ TerminalNotice (while it could not be opened, or lost its connection)
 * ├─ div body  AttachTerminal, or LoadingState | CenterState until it is opened
 * └─ TerminalKeys (on a phone)
 * ```
 */
export const TerminalPanelNoDeps = Html.component({
  name: "TerminalPanel",
  props: Schema.Struct({
    terminalId: Schema.String,
    cwd: Schema.String,
    /** What its tab is called. */
    title: Schema.String,
    /** The tab whose composer gets the comments on what is selected; null without one. */
    composer: Schema.NullOr(Schema.String),
    connected: Schema.Boolean,
    /** Whether the user can type in it at once. Read when the panel comes into view. */
    takesKeyboard: Schema.Boolean,
  }),
  model: TerminalPanelModel,
  message: TerminalPanelMessage,
  events: TerminalPanelEvents,
  reads: { lang: { provider: AppLocale, optional: true } },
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
    Commented: ($, comment) => $.emit(TerminalPanelEvents.Commented(comment)),
  },
  view: (h, { opened, takesKeyboard, connection, error }) => {
    const tr = t(h.reads.lang);
    const { connected, terminalId, title, composer } = h.props;
    const retry = { disabled: !connected || h.isRunning(OpenTerminal) };
    return h.section
      .attr("aria-label", tr("common.toolTerminal"))
      .class("flex-1 min-h-0 flex flex-col bg-bg overflow-hidden")
      .children(
        composer !== null &&
          SelectionComment(h, {
            key: "comment",
            // A shell goes by the id of its terminal.
            props: { source: { _tag: "Terminal", terminalId, name: terminalId, title }, composer },
            onEmit: { Commented: (comment) => TerminalPanelMessage.Commented(comment) },
          }),
        error !== null
          ? TerminalNotice(h, { ...retry, text: error, action: tr("common.retry") })
          : connection === "disconnected" &&
              TerminalNotice(h, { ...retry, text: tr("terminal.disconnected"), action: tr("run.reconnect") }),
        h.div
          .key("body")
          .class("flex-1 min-h-0 flex flex-col overflow-hidden py-1 pl-2")
          .children(
            opened > 0
              ? h.div
                  .key(`xterm:${opened}`)
                  .class("flex-1 min-h-0 overflow-hidden size-full", terminalScrollbarClass)
                  .onMount(
                    AttachTerminal({ terminalId, takesKeyboard }).pipe(
                      Mount.map((event) => TerminalPanelMessage.TerminalMounted({ event })),
                    ),
                  )
              : error === null &&
                  (connected
                    ? LoadingState(h, tr("terminal.starting"))
                    : CenterState(h, { text: tr("common.waitingForServer") })),
          ),
        opened > 0 && onPhone() && TerminalKeys(h, { terminalId, language: h.reads.lang }),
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
    .class("flex items-center justify-between gap-2", paneErrorClass)
    .children(
      h.span.class("min-w-0").children(text),
      Button(h, { props: { disabled }, onPress: TerminalPanelMessage.ClickedRetry() })
        .class(buttonClass("secondary", "xs"), "shrink-0")
        .children(action),
    );
