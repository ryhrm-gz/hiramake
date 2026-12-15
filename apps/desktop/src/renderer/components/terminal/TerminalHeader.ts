import type { Html } from "effect/ui/html"
import { Button } from "effect/ui/kit"
import type { TerminalInfo } from "@ade/protocol"
import { withTip } from "../kit/Tip"
import type { TerminalDrawerState } from "./TerminalBody"
import { TerminalPanelMessage } from "./lib/TerminalPanelModel"
import { badgeClass, buttonClass } from "../kit/lib/styles"
import { CloseIcon, PlusIcon } from "../icon/glyphs"
import { defineIcon } from "../icon/Icon"
import { terminalIconButtonClass } from "./lib/styles"
import navArrowDownSvg from "iconoir/icons/regular/nav-arrow-down.svg" with { type: "text" }

const ChevronDownIcon = defineIcon(navArrowDownSvg)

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
    ? "bg-tx-3"
    : isDisconnected
    ? "bg-ye"
    : "bg-gr"
  return [
    h.span.attr("aria-hidden", "true").class("size-1.5 rounded-full shrink-0", dotClass),
    h.span(label),
  ]
}

export const KillTerminalButton = (h: H, state: TerminalDrawerState, term: TerminalInfo, label: string) =>
  withTip(h, {
    key: `kill:${term.terminalId}`,
    label: `${label} を終了`,
    side: "top",
    trigger: Button(h, {
      props: { disabled: !state.connected || state.model.closingIds.includes(term.terminalId) },
      onPress: TerminalPanelMessage.ClickedCloseTerminal({ terminalId: term.terminalId }),
    })
      .attr("aria-label", `ターミナル ${label} を終了`)
      .class(terminalIconButtonClass)
      .children(CloseIcon(h)),
  })

export const NewTerminalButton = (h: H, state: TerminalDrawerState) =>
  withTip(h, {
    key: "new",
    label: "新しいターミナル",
    side: "top",
    trigger: Button(h, {
      props: { disabled: !state.connected || state.creating },
      onPress: TerminalPanelMessage.ClickedNewTerminal(),
    })
      .attr("aria-label", "新しいターミナル")
      .class(terminalIconButtonClass)
      .children(PlusIcon(h)),
  })

/**
 * ```
 * div header-right
 * ├─ span cwd-label
 * ├─ StatusBadge
 * ├─ button "Clear"
 * └─ button  hide the drawer
 * ```
 */
export const TerminalHeaderActions = (h: H, state: TerminalDrawerState, props: {
  readonly cwd: string
  readonly title: string
}) =>
  h.div.class("shrink-0 flex items-center gap-1.5").children(
    h.span.attr("title", props.cwd).class("text-2xs text-tx-2 max-w-50 truncate").children(props.title),
    StatusBadge(h, state),
    withTip(h, {
      key: "clear",
      label: "ターミナルをクリア (Cmd+K)",
      side: "top",
      describesTrigger: true,
      trigger: Button(h, {
        props: { disabled: state.active === undefined },
        onPress: TerminalPanelMessage.ClickedClear(),
      })
        .attr("aria-label", "ターミナルをクリア")
        .class(buttonClass("secondary", "xs"), "h-6")
        .children("クリア"),
    }),
    withTip(h, {
      key: "hide",
      label: "ターミナルを隠す (Ctrl+` / Cmd+J)",
      side: "top",
      describesTrigger: true,
      trigger: Button(h, { onPress: TerminalPanelMessage.ClickedHideDrawer() })
        .attr("aria-label", "ターミナルを隠す")
        .class(terminalIconButtonClass)
        .children(ChevronDownIcon(h)),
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
      h.span.class(badgeClass()).children(exitCode === null ? "終了" : `終了 (${exitCode})`),
      Button(h, {
        props: { disabled: !state.connected || state.creating },
        onPress: TerminalPanelMessage.ClickedRestartTerminal({ terminalId: active.terminalId }),
      })
        .class(buttonClass("secondary", "xs"), "h-6")
        .children("再起動"),
    ]
  }
  if (model.connection === "disconnected") {
    return [
      h.span.class(badgeClass("approval")).children("切断"),
      Button(h, { props: { disabled: !state.connected }, onPress: TerminalPanelMessage.ClickedReconnect() })
        .class(buttonClass("secondary", "xs"), "h-6")
        .children("再接続"),
    ]
  }
  if (model.connection === "connected") {
    return h.span.class(badgeClass("idle")).children("実行中")
  }
  return h.span.class(badgeClass("running")).children("接続中")
}
