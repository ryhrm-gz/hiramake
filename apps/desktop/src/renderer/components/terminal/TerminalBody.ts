import { AsyncResult } from "effect/reactivity"
import { Mount } from "effect/ui"
import type { Html } from "effect/ui/html"
import { Button } from "effect/ui/kit"
import type { TerminalInfo } from "@ade/protocol"
import { type CommandError, failureMessage } from "../../services/Commands"
import { AttachTerminal, AttachTerminalResize, MAX_TERMINAL_HEIGHT, MIN_TERMINAL_HEIGHT } from "./lib/TerminalMounts"
import { TerminalPanelMessage, type TerminalPanelModel } from "./lib/TerminalPanelModel"
import { CloseIcon } from "../icon/glyphs"
import { terminalIconButtonClass } from "./lib/styles"

const centerStateClass = "flex-1 min-h-0 flex items-center justify-center gap-2.5 text-tx-2 text-xs"

type H = Html.H<TerminalPanelMessage>

/** What the drawer's parts read. */
export interface TerminalDrawerState {
  readonly model: TerminalPanelModel
  readonly connected: boolean
  readonly terminalsResult: AsyncResult.AsyncResult<ReadonlyArray<TerminalInfo>, CommandError>
  readonly terminals: ReadonlyArray<TerminalInfo>
  /** The shown terminal: the one picked, the parent's preferred one, or the first. */
  readonly active: TerminalInfo | undefined
  /** A terminal is being created or restarted. */
  readonly creating: boolean
}

/** The drag handle on the drawer's top edge. */
export const ResizeHandle = (h: H) =>
  h.div
    .attr("role", "separator")
    .attr("aria-orientation", "horizontal")
    .attr("aria-label", "ターミナルの高さを調整")
    .class("h-1.25 shrink-0 cursor-ns-resize hover:bg-bl")
    .onMount(
      AttachTerminalResize({
        minHeight: MIN_TERMINAL_HEIGHT,
        maxHeight: MAX_TERMINAL_HEIGHT,
      }).pipe(
        Mount.map((height) => TerminalPanelMessage.DraggedResize({ height })),
      ),
    )

/** `div`: the last action's error, dismissable. */
export const TerminalAlert = (h: H, error: string) =>
  h.div.attr("role", "alert").class("shrink-0 py-1.5 px-3 bg-re-bg border-b border-re-ui text-re-tx text-xs flex items-center justify-between gap-2").children(
    h.span(error),
    Button(h, { onPress: TerminalPanelMessage.DismissedError() })
      .attr("aria-label", "ターミナルのエラーを閉じる")
      .class(terminalIconButtonClass)
      .children(CloseIcon(h)),
  )

/** The xterm of the active terminal, or a centered state while there is none to show. */
export const TerminalBody = (h: H, state: TerminalDrawerState) => {
  const { terminalsResult, active, model } = state
  if (!state.connected && AsyncResult.isInitial(terminalsResult)) {
    return h.div.class(centerStateClass).children("サーバー接続を待機中…")
  }
  return AsyncResult.match(terminalsResult, {
    onInitial: () => h.div.class(centerStateClass).children("ターミナルを起動中…"),
    onFailure: ({ cause }) => h.div.attr("role", "alert").class(centerStateClass).children(failureMessage(cause)),
    onSuccess: () => {
      if (active === undefined) {
        return h.div.class(centerStateClass).children(
          state.creating ? "ターミナルを起動中…" : "アクティブなターミナルがありません。",
        )
      }
      return h.div
        .key(`xterm:${active.terminalId}:${model.reconnectNonce}`)
        .class("flex-1 min-h-0 overflow-hidden size-full")
        .onMount(
          AttachTerminal({
            terminalId: active.terminalId,
            clearNonce: model.clearNonce,
          }).pipe(
            Mount.map((event) => TerminalPanelMessage.TerminalMounted({ terminalId: active.terminalId, event })),
          ),
        )
    },
  })
}
