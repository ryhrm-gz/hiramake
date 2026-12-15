import { AsyncResult } from "effect/reactivity"
import { Mount } from "effect/ui"
import type { Html } from "effect/ui/html"
import { Button } from "effect/ui/kit"
import type { TerminalInfo } from "@ade/protocol"
import { type CommandError, failureMessage } from "../../services/Commands"
import { AttachTerminal, AttachTerminalResize, MAX_TERMINAL_HEIGHT, MIN_TERMINAL_HEIGHT } from "./lib/TerminalMounts"
import { TerminalPanelMessage, type TerminalPanelModel } from "./lib/TerminalPanelModel"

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
    .attr("aria-label", "Resize terminal")
    .class("term-resize-handle")
    .onMount(
      AttachTerminalResize({
        minHeight: MIN_TERMINAL_HEIGHT,
        maxHeight: MAX_TERMINAL_HEIGHT,
      }).pipe(
        Mount.map((height) => TerminalPanelMessage.DraggedResize({ height })),
      ),
    )

/** `div.term-alert`: the last action's error, dismissable. */
export const TerminalAlert = (h: H, error: string) =>
  h.div.attr("role", "alert").class("term-alert").children(
    h.span(error),
    Button(h, { onPress: TerminalPanelMessage.DismissedError() })
      .attr("aria-label", "Dismiss terminal error")
      .class("term-icon-btn")
      .children("×"),
  )

/** The xterm of the active terminal, or a centered state while there is none to show. */
export const TerminalBody = (h: H, state: TerminalDrawerState) => {
  const { terminalsResult, active, model } = state
  if (!state.connected && AsyncResult.isInitial(terminalsResult)) {
    return h.div.class("term-center-state").children("Waiting for server connection…")
  }
  return AsyncResult.match(terminalsResult, {
    onInitial: () => h.div.class("term-center-state").children("Starting terminal…"),
    onFailure: ({ cause }) => h.div.attr("role", "alert").class("term-center-state").children(failureMessage(cause)),
    onSuccess: () => {
      if (active === undefined) {
        return h.div.class("term-center-state").children(
          state.creating ? "Starting terminal…" : "No active terminal.",
        )
      }
      return h.div
        .key(`xterm:${active.terminalId}:${model.reconnectNonce}`)
        .class("term-xterm-host")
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
