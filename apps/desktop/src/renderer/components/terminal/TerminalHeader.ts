import type { Html } from "effect/ui/html"
import { Button } from "effect/ui/kit"
import type { TerminalInfo } from "@ade/protocol"
import { withTip } from "../kit/Tip"
import type { TerminalDrawerState } from "./TerminalBody"
import { TerminalPanelMessage } from "./lib/TerminalPanelModel"

type H = Html.H<TerminalPanelMessage>

/** Numbers repeated titles, so two "zsh" tabs read "zsh" and "zsh 2". */
export const terminalTabLabels = (terminals: ReadonlyArray<TerminalInfo>): ReadonlyMap<string, string> => {
  const titleCounts = new Map<string, number>()
  const labels = new Map<string, string>()
  for (const term of terminals) {
    const next = (titleCounts.get(term.title) ?? 0) + 1
    titleCounts.set(term.title, next)
    labels.set(term.terminalId, next === 1 ? term.title : `${term.title} ${next}`)
  }
  return labels
}

/** A tab's status dot and label. */
export const TerminalTabLabel = (h: H, state: TerminalDrawerState, term: TerminalInfo, label: string) => {
  const isActive = state.active?.terminalId === term.terminalId
  const isExited = term.status === "exited" || (isActive && state.model.connection === "exited")
  const isDisconnected = !isExited && isActive && state.model.connection === "disconnected"
  const dotClass = isExited
    ? "term-dot-exited"
    : isDisconnected
    ? "term-dot-disconnected"
    : "term-dot-running"
  return [
    h.span.attr("aria-hidden", "true").class("term-status-dot", dotClass),
    h.span(label),
  ]
}

export const KillTerminalButton = (h: H, state: TerminalDrawerState, term: TerminalInfo, label: string) =>
  withTip(h, {
    key: `kill:${term.terminalId}`,
    label: `Kill ${label}`,
    side: "top",
    trigger: Button(h, {
      props: { disabled: !state.connected || state.model.closingIds.includes(term.terminalId) },
      onPress: TerminalPanelMessage.ClickedCloseTerminal({ terminalId: term.terminalId }),
    })
      .attr("aria-label", `Kill terminal ${label}`)
      .class("term-icon-btn")
      .children("×"),
  })

export const NewTerminalButton = (h: H, state: TerminalDrawerState) =>
  withTip(h, {
    key: "new",
    label: "New terminal",
    side: "top",
    trigger: Button(h, {
      props: { disabled: !state.connected || state.creating },
      onPress: TerminalPanelMessage.ClickedNewTerminal(),
    })
      .attr("aria-label", "New terminal")
      .class("term-icon-btn")
      .children("+"),
  })

/**
 * ```
 * div.term-header-right
 * ├─ span.term-cwd-label
 * ├─ StatusBadge
 * ├─ button "Clear"
 * └─ button "⌄"  hide the drawer
 * ```
 */
export const TerminalHeaderActions = (h: H, state: TerminalDrawerState, props: {
  readonly cwd: string
  readonly title: string
}) =>
  h.div.class("term-header-right").children(
    h.span.attr("title", props.cwd).class("term-cwd-label").children(props.title),
    StatusBadge(h, state),
    withTip(h, {
      key: "clear",
      label: "Clear terminal (Cmd+K)",
      side: "top",
      describesTrigger: true,
      trigger: Button(h, {
        props: { disabled: state.active === undefined },
        onPress: TerminalPanelMessage.ClickedClear(),
      })
        .attr("aria-label", "Clear terminal")
        .class("btn", "btn-secondary", "term-action-btn")
        .children("Clear"),
    }),
    withTip(h, {
      key: "hide",
      label: "Hide terminal (Ctrl+` / Cmd+J)",
      side: "top",
      describesTrigger: true,
      trigger: Button(h, { onPress: TerminalPanelMessage.ClickedHideDrawer() })
        .attr("aria-label", "Hide terminal")
        .class("term-icon-btn")
        .children("⌄"),
    }),
  )

/** The active terminal's state: running, connecting, exited with Restart, or disconnected with Reconnect. */
const StatusBadge = (h: H, state: TerminalDrawerState) => {
  const { active, model } = state
  if (active === undefined) return null
  const exited = active.status === "exited" || model.connection === "exited"
  if (exited) {
    const exitCode = model.exitCodes[active.terminalId] ?? active.exitCode
    return [
      h.span.class("badge").children(exitCode === null ? "exited" : `exited (${exitCode})`),
      Button(h, {
        props: { disabled: !state.connected || state.creating },
        onPress: TerminalPanelMessage.ClickedRestartTerminal({ terminalId: active.terminalId }),
      })
        .class("btn", "btn-secondary", "term-action-btn")
        .children("Restart"),
    ]
  }
  if (model.connection === "disconnected") {
    return [
      h.span.class("badge", "badge-approval").children("disconnected"),
      Button(h, { props: { disabled: !state.connected }, onPress: TerminalPanelMessage.ClickedReconnect() })
        .class("btn", "btn-secondary", "term-action-btn")
        .children("Reconnect"),
    ]
  }
  if (model.connection === "connected") {
    return h.span.class("badge", "badge-idle").children("running")
  }
  return h.span.class("badge", "badge-running").children("connecting")
}
