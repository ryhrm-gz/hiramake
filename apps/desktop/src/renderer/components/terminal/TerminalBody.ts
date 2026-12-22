import { AsyncResult } from "effect/reactivity";
import { Mount } from "effect/ui";
import type { Html } from "effect/ui/html";
import { Button } from "effect/ui/kit";
import type { TerminalInfo } from "@hiramake/protocol";
import { type CommandError, failureMessage } from "../../services/Commands";
import { AttachTerminal } from "./lib/TerminalMounts";
import { TerminalPanelMessage, type TerminalPanelModel } from "./lib/TerminalPanelModel";
import { CloseIcon } from "../icon/glyphs";
import { terminalIconButtonClass } from "./lib/styles";

const centerStateClass = "flex-1 min-h-0 flex items-center justify-center gap-2.5 text-tx-2 text-xs";

type H = Html.H<TerminalPanelMessage>;

/** What the panel's parts read. */
export interface TerminalPanelState {
  readonly model: TerminalPanelModel;
  readonly connected: boolean;
  readonly terminalsResult: AsyncResult.AsyncResult<ReadonlyArray<TerminalInfo>, CommandError>;
  readonly terminals: ReadonlyArray<TerminalInfo>;
  /** The shown terminal: the one picked, the parent's preferred one, or the first. */
  readonly active: TerminalInfo | undefined;
  /** A terminal is being created, or takes the place of one that had ended. */
  readonly creating: boolean;
}

/** `div`: the last action's error, dismissable. */
export const TerminalAlert = (h: H, error: string) =>
  h.div
    .attr("role", "alert")
    .class(
      "shrink-0 py-1.5 px-3 bg-re-bg border-b border-re-ui text-re-tx text-xs flex items-center justify-between gap-2",
    )
    .children(
      h.span(error),
      Button(h, { onPress: TerminalPanelMessage.DismissedError() })
        .attr("aria-label", "ターミナルのエラーを閉じる")
        .class(terminalIconButtonClass)
        .children(CloseIcon(h)),
    );

/** The xterm of the active terminal, or a centered state while there is none to show. */
export const TerminalBody = (h: H, state: TerminalPanelState) => {
  const { terminalsResult, active, model } = state;
  if (!state.connected && AsyncResult.isInitial(terminalsResult)) {
    return h.div.class(centerStateClass).children("サーバー接続を待機中…");
  }
  return AsyncResult.match(terminalsResult, {
    onInitial: () => h.div.class(centerStateClass).children("ターミナルを起動中…"),
    onFailure: ({ cause }) => h.div.attr("role", "alert").class(centerStateClass).children(failureMessage(cause)),
    onSuccess: () => {
      if (active === undefined) {
        // The last terminal was closed and the drawer slides out: a message would only flash by.
        if (model.closingLast) return null;
        return h.div
          .class(centerStateClass)
          .children(state.creating ? "ターミナルを起動中…" : "アクティブなターミナルがありません。");
      }
      return h.div
        .key(`xterm:${active.terminalId}:${model.reconnectNonce}`)
        .class("flex-1 min-h-0 overflow-hidden size-full")
        .onMount(
          AttachTerminal({ terminalId: active.terminalId }).pipe(
            Mount.map((event) => TerminalPanelMessage.TerminalMounted({ terminalId: active.terminalId, event })),
          ),
        );
    },
  });
};
