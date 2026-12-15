import { Layer, Schema } from "effect"
import { AsyncResult } from "effect/reactivity"
import { Command, Component } from "effect/ui"
import { Html } from "effect/ui/html"
import { Tabs } from "effect/ui/kit"
import type { TerminalInfo } from "@ade/protocol"
import { AdeClient } from "../../services/AdeClient"
import {
  CloseTerminal,
  CreateTerminal,
  RefreshWorktreeTerminals,
  WorktreeTerminals,
} from "../../services/TerminalQueries"
import { RevealSelected } from "../kit/lib/RevealSelected"
import { ResizeHandle, TerminalAlert, TerminalBody, type TerminalDrawerState } from "./TerminalBody"
import {
  KillTerminalButton,
  NewTerminalButton,
  TerminalHeaderActions,
  terminalTabLabels,
  TerminalTabLabel,
} from "./TerminalHeader"
import { TerminalPanelEvents, TerminalPanelMessage, TerminalPanelModel } from "./lib/TerminalPanelModel"

const bodyClass = "flex-1 min-h-0 flex flex-col overflow-hidden py-1 px-2 outline-none"

const resolveActiveTerminal = (
  terminals: ReadonlyArray<TerminalInfo>,
  activeTerminalId: string | null,
  preferredTerminalId: string | null,
): TerminalInfo | undefined => {
  if (activeTerminalId !== null) {
    const match = terminals.find((t) => t.terminalId === activeTerminalId)
    if (match !== undefined) return match
  }
  if (preferredTerminalId !== null) {
    const preferred = terminals.find((t) => t.terminalId === preferredTerminalId)
    if (preferred !== undefined) return preferred
  }
  return terminals[0]
}

/**
 * ```
 * section drawer (Tabs)
 * ├─ ResizeHandle
 * ├─ header header
 * │  ├─ div tab-group
 * │  │  ├─ div tab-list
 * │  │  │  └─ div session-tab (one per terminal)
 * │  │  │     ├─ button session-tab-btn  TerminalTabLabel
 * │  │  │     └─ KillTerminalButton
 * │  │  └─ NewTerminalButton
 * │  └─ TerminalHeaderActions
 * ├─ TerminalAlert (while there is an error)
 * └─ div body  TerminalBody
 * ```
 */
export const TerminalPanelNoDeps = Html.component({
  name: "TerminalPanel",
  props: Schema.Struct({
    cwd: Schema.String,
    title: Schema.String,
    connected: Schema.Boolean,
    height: Schema.Int,
    preferredTerminalId: Schema.NullOr(Schema.String),
  }),
  model: TerminalPanelModel,
  message: TerminalPanelMessage,
  events: TerminalPanelEvents,
  queries: {
    terminals: {
      query: WorktreeTerminals,
      dropPrevious: true,
      args: ({ props }) => props.connected ? { path: props.cwd } : undefined,
      onChange: (result) =>
        AsyncResult.isSuccess(result) && !result.waiting && result.value.length === 0
          ? TerminalPanelMessage.LoadedEmptyTerminals()
          : undefined,
    },
  },
}).make({
  init: () => ({
    activeTerminalId: null,
    autoSpawned: false,
    closingLast: false,
    connection: "connecting",
    exitCodes: {},
    closingIds: [],
    restarting: false,
    clearNonce: 0,
    reconnectNonce: 0,
    error: null,
  }),
  update: {
    LoadedEmptyTerminals: ($) => {
      if ($.model.autoSpawned || $.model.closingLast || $.model.restarting || !$.props.connected) {
        return $.model
      }
      return $.evolve({ autoSpawned: true, error: null }).run(
        CreateTerminal.make({ cwd: $.props.cwd }).pipe(
          Command.match({
            onSuccess: (terminal) => TerminalPanelMessage.SucceededCreateTerminal({ terminal }),
            onFailure: (err) => TerminalPanelMessage.FailedCreateTerminal({ message: err.message }),
          }),
        ),
      )
    },
    ClickedNewTerminal: ($) => {
      if (!$.props.connected) return $.model
      return $.evolve({ error: null, closingLast: false }).run(
        CreateTerminal.make({ cwd: $.props.cwd }).pipe(
          Command.match({
            onSuccess: (terminal) => TerminalPanelMessage.SucceededCreateTerminal({ terminal }),
            onFailure: (err) => TerminalPanelMessage.FailedCreateTerminal({ message: err.message }),
          }),
        ),
      )
    },
    SucceededCreateTerminal: ($, { terminal }) =>
      $.evolve({
        activeTerminalId: terminal.terminalId,
        connection: "connecting",
        restarting: false,
        closingLast: false,
        error: null,
      }).emit(TerminalPanelEvents.SelectedTerminal({ terminalId: terminal.terminalId })),
    FailedCreateTerminal: ($, { message }) =>
      $.evolve({
        restarting: false,
        error: message,
      }),
    SelectedTab: ($, { terminalId }) => {
      const terminals = AsyncResult.isSuccess($.queries.terminals) ? $.queries.terminals.value : []
      const active = resolveActiveTerminal(terminals, $.model.activeTerminalId, $.props.preferredTerminalId)
      if (active?.terminalId === terminalId) return $.model
      return $.evolve({
        activeTerminalId: terminalId,
        connection: "connecting",
        error: null,
      }).emit(TerminalPanelEvents.SelectedTerminal({ terminalId }))
    },
    ClickedCloseTerminal: ($, { terminalId }) => {
      if (!$.props.connected || $.model.closingIds.includes(terminalId)) return $.model
      const terminals = AsyncResult.isSuccess($.queries.terminals) ? $.queries.terminals.value : []
      const active = resolveActiveTerminal(terminals, $.model.activeTerminalId, $.props.preferredTerminalId)
      const remaining = terminals.filter((t) => t.terminalId !== terminalId)
      const index = terminals.findIndex((t) => t.terminalId === terminalId)
      const neighbor = remaining[Math.min(Math.max(0, index), Math.max(0, remaining.length - 1))]
      const switchActive = active?.terminalId === terminalId

      return $.evolve({
        closingIds: (ids) => [...ids, terminalId],
        closingLast: remaining.length === 0,
        activeTerminalId: switchActive ? (neighbor?.terminalId ?? null) : $.model.activeTerminalId,
        connection: switchActive ? "connecting" : $.model.connection,
        error: null,
      }).run(
        CloseTerminal.make({ terminalId, cwd: $.props.cwd }).pipe(
          Command.match({
            onSuccess: () => TerminalPanelMessage.SucceededCloseTerminal({ terminalId }),
            onFailure: (err) => TerminalPanelMessage.FailedCloseTerminal({ terminalId, message: err.message }),
          }),
        ),
      )
    },
    SucceededCloseTerminal: ($, { terminalId }) => {
      const terminals = AsyncResult.isSuccess($.queries.terminals) ? $.queries.terminals.value : []
      const remaining = terminals.filter((t) => t.terminalId !== terminalId)
      if (remaining.length === 0) {
        return $.evolve({
          closingIds: (ids) => ids.filter((id) => id !== terminalId),
          activeTerminalId: null,
        }).emit(
          TerminalPanelEvents.SelectedTerminal({ terminalId: null }),
          TerminalPanelEvents.Closed(),
        )
      }
      const nextActive = resolveActiveTerminal(remaining, $.model.activeTerminalId, $.props.preferredTerminalId)
      const nextId = nextActive?.terminalId ?? remaining[0]!.terminalId
      return $.evolve({
        closingIds: (ids) => ids.filter((id) => id !== terminalId),
        activeTerminalId: nextId,
      }).emit(TerminalPanelEvents.SelectedTerminal({ terminalId: nextId }))
    },
    FailedCloseTerminal: ($, { terminalId, message }) =>
      $.evolve({
        closingIds: (ids) => ids.filter((id) => id !== terminalId),
        closingLast: false,
        restarting: false,
        error: message,
      }),
    ClickedRestartTerminal: ($, { terminalId }) => {
      if (!$.props.connected || $.model.restarting || $.model.closingIds.includes(terminalId)) return $.model
      return $.evolve({
        restarting: true,
        closingIds: (ids) => [...ids, terminalId],
        error: null,
      }).run(
        CloseTerminal.make({ terminalId, cwd: $.props.cwd }).pipe(
          Command.match({
            onSuccess: () => TerminalPanelMessage.CompletedRestartClose({ terminalId }),
            onFailure: (err) => TerminalPanelMessage.FailedCloseTerminal({ terminalId, message: err.message }),
          }),
        ),
      )
    },
    CompletedRestartClose: ($, { terminalId }) =>
      $.evolve({
        closingIds: (ids) => ids.filter((id) => id !== terminalId),
        connection: "connecting",
        error: null,
      }).run(
        CreateTerminal.make({ cwd: $.props.cwd }).pipe(
          Command.match({
            onSuccess: (terminal) => TerminalPanelMessage.SucceededCreateTerminal({ terminal }),
            onFailure: (err) => TerminalPanelMessage.FailedCreateTerminal({ message: err.message }),
          }),
        ),
      ),
    ClickedHideDrawer: ($) => $.emit(TerminalPanelEvents.Closed()),
    ClickedClear: ($) => $.evolve({ clearNonce: (n) => n + 1 }),
    ClickedReconnect: ($) =>
      $.evolve({
        reconnectNonce: (n) => n + 1,
        connection: "connecting",
        error: null,
      }),
    TerminalMounted: ($, { terminalId, event }) => {
      const terminals = AsyncResult.isSuccess($.queries.terminals) ? $.queries.terminals.value : []
      const active = resolveActiveTerminal(terminals, $.model.activeTerminalId, $.props.preferredTerminalId)
      if (active?.terminalId !== terminalId) return $.model
      switch (event._tag) {
        case "Connected":
          return $.evolve({ connection: "connected" })
        case "Disconnected":
          return $.evolve({ connection: "disconnected" })
        case "Exited":
          return $.evolve({
            connection: "exited",
            exitCodes: (codes) => ({ ...codes, [terminalId]: event.exitCode }),
          }).run(RefreshWorktreeTerminals.make({ path: $.props.cwd }))
      }
    },
    DraggedResize: ($, { height }) => $.emit(TerminalPanelEvents.Resized({ height })),
    DismissedError: ($) => $.evolve({ error: null }),
  },
  view: (h, model) => {
    const terminalsResult = h.queries.terminals
    const terminals = AsyncResult.isSuccess(terminalsResult) ? terminalsResult.value : []
    const active = resolveActiveTerminal(terminals, model.activeTerminalId, h.props.preferredTerminalId)
    const state: TerminalDrawerState = {
      model,
      connected: h.props.connected,
      terminalsResult,
      terminals,
      active,
      creating: h.isRunning(CreateTerminal) || model.restarting,
    }
    const tabLabels = terminalTabLabels(terminals)

    return Tabs(h, {
      props: {
        value: active?.terminalId ?? "",
        tabs: terminals.map((term) => ({ value: term.terminalId })),
      },
      onEmit: { Selected: ({ value }) => TerminalPanelMessage.SelectedTab({ terminalId: value }) },
      view: (tabs) =>
        tabs.root(h.section.attr("aria-label", "ターミナル").class("shrink-0 flex flex-col bg-bg border-t border-ui overflow-hidden"))
          .style({ height: `${h.props.height}px` })
          .children(
            ResizeHandle(h),
            h.header.class("shrink-0 flex items-center justify-between gap-2 pb-1 px-2").children(
              h.div.class("flex-1 min-w-0 flex items-center gap-1").children(
                tabs.list(h.div.attr("aria-label", "ターミナル一覧").class("min-w-0 flex items-center gap-0.5 tab-strip")).children(
                  terminals.map((term) => {
                    const isActive = active?.terminalId === term.terminalId
                    const label = tabLabels.get(term.terminalId) ?? term.title
                    return h.div
                      .key(term.terminalId)
                      .class("shrink-0 h-7 flex items-center pr-0.5 rounded-lg", isActive ? "bg-ui" : "hover:bg-bg-2")
                      .onMount(RevealSelected({ selected: isActive, label }))
                      .children(
                        tabs.tab({
                          element: h.button.class("flex items-center gap-1.5 h-full pl-2.5 pr-0.5 rounded-lg text-xs cursor-pointer focus-visible:outline-2 focus-visible:outline-bl", isActive ? "text-tx" : "text-tx-2 hover:text-tx"),
                          value: term.terminalId,
                        }).children(TerminalTabLabel(h, state, term, label)),
                        KillTerminalButton(h, state, term, label),
                      )
                  }),
                ),
                NewTerminalButton(h, state),
              ),
              TerminalHeaderActions(h, state, h.props),
            ),
            model.error !== null && TerminalAlert(h, model.error),
            active === undefined
              ? h.div.class(bodyClass).children(TerminalBody(h, state))
              : tabs.panel({ element: h.div.class(bodyClass), value: active.terminalId })?.children(
                TerminalBody(h, state),
              ),
          ),
    })
  },
})

export const TerminalPanel = TerminalPanelNoDeps.pipe(
  Component.provide(
    Layer.mergeAll(
      WorktreeTerminals.layer,
      CreateTerminal.layer,
      CloseTerminal.layer,
      RefreshWorktreeTerminals.layer,
    ).pipe(Layer.provide(AdeClient.layer)),
  ),
)
