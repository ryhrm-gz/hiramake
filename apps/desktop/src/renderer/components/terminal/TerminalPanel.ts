import { Layer, Schema } from "effect";
import { AsyncResult } from "effect/reactivity";
import { Command, Component } from "effect/ui";
import { Html } from "effect/ui/html";
import { Tabs } from "effect/ui/kit";
import type { TerminalInfo } from "@hiramake/protocol";
import { HiramakeClient } from "../../services/HiramakeClient";
import { CloseTerminal, CreateTerminal, WorktreeTerminals } from "../../services/TerminalQueries";
import { RevealSelected } from "../kit/lib/RevealSelected";
import { TerminalAlert, TerminalBody, type TerminalPanelState } from "./TerminalBody";
import {
  KillTerminalButton,
  NewTerminalButton,
  TerminalHeaderActions,
  terminalTabLabels,
  TerminalTabLabel,
} from "./TerminalHeader";
import { TerminalPanelEvents, TerminalPanelMessage, TerminalPanelModel } from "./lib/TerminalPanelModel";

const bodyClass = "flex-1 min-h-0 flex flex-col overflow-hidden py-1 px-2 outline-none";

const resolveActiveTerminal = (
  terminals: ReadonlyArray<TerminalInfo>,
  activeTerminalId: string | null,
  preferredTerminalId: string | null,
): TerminalInfo | undefined => {
  if (activeTerminalId !== null) {
    const match = terminals.find((t) => t.terminalId === activeTerminalId);
    if (match !== undefined) return match;
  }
  if (preferredTerminalId !== null) {
    const preferred = terminals.find((t) => t.terminalId === preferredTerminalId);
    if (preferred !== undefined) return preferred;
  }
  return terminals[0];
};

const createTerminal = (cwd: string) =>
  CreateTerminal.make({ cwd }).pipe(
    Command.match({
      onSuccess: (terminal) => TerminalPanelMessage.SucceededCreateTerminal({ terminal }),
      onFailure: (err) => TerminalPanelMessage.FailedCreateTerminal({ message: err.message }),
    }),
  );

const closeTerminal = (cwd: string, terminalId: string) =>
  CloseTerminal.make({ terminalId, cwd }).pipe(
    Command.match({
      onSuccess: () => TerminalPanelMessage.SucceededCloseTerminal({ terminalId }),
      onFailure: (err) => TerminalPanelMessage.FailedCloseTerminal({ terminalId, message: err.message }),
    }),
  );

/** The Model while a tab closes, because it was closed or its shell ended: its neighbor is shown in its place. */
const closingTab = (
  model: TerminalPanelModel,
  terminals: ReadonlyArray<TerminalInfo>,
  active: TerminalInfo | undefined,
  terminalId: string,
): Partial<TerminalPanelModel> => {
  const remaining = terminals.filter((t) => t.terminalId !== terminalId);
  const index = terminals.findIndex((t) => t.terminalId === terminalId);
  const neighbor = remaining[Math.min(Math.max(0, index), Math.max(0, remaining.length - 1))];
  const switchActive = active?.terminalId === terminalId;
  return {
    closingIds: [...model.closingIds, terminalId],
    closingLast: remaining.length === 0,
    activeTerminalId: switchActive ? (neighbor?.terminalId ?? null) : model.activeTerminalId,
    connection: switchActive ? "connecting" : model.connection,
    error: null,
  };
};

/**
 * ```
 * section terminal-panel (Tabs)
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
    connected: Schema.Boolean,
    preferredTerminalId: Schema.NullOr(Schema.String),
  }),
  model: TerminalPanelModel,
  message: TerminalPanelMessage,
  events: TerminalPanelEvents,
  queries: {
    terminals: {
      query: WorktreeTerminals,
      dropPrevious: true,
      args: ({ props }) => (props.connected ? { path: props.cwd } : undefined),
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
    closingIds: [],
    replacing: false,
    reconnectNonce: 0,
    error: null,
  }),
  update: {
    LoadedEmptyTerminals: ($) => {
      if ($.model.autoSpawned || $.model.closingLast || $.model.replacing || !$.props.connected) {
        return $.model;
      }
      return $.evolve({ autoSpawned: true, error: null }).run(createTerminal($.props.cwd));
    },
    ClickedNewTerminal: ($) => {
      if (!$.props.connected) return $.model;
      return $.evolve({ error: null, closingLast: false }).run(createTerminal($.props.cwd));
    },
    SucceededCreateTerminal: ($, { terminal }) =>
      $.evolve({
        activeTerminalId: terminal.terminalId,
        connection: "connecting",
        replacing: false,
        closingLast: false,
        error: null,
      }).emit(TerminalPanelEvents.SelectedTerminal({ terminalId: terminal.terminalId })),
    FailedCreateTerminal: ($, { message }) =>
      $.evolve({
        replacing: false,
        error: message,
      }),
    SelectedTab: ($, { terminalId }) => {
      const terminals = AsyncResult.isSuccess($.queries.terminals) ? $.queries.terminals.value : [];
      const active = resolveActiveTerminal(terminals, $.model.activeTerminalId, $.props.preferredTerminalId);
      if (active?.terminalId === terminalId) return $.model;
      return $.evolve({
        activeTerminalId: terminalId,
        connection: "connecting",
        error: null,
      }).emit(TerminalPanelEvents.SelectedTerminal({ terminalId }));
    },
    ClickedCloseTerminal: ($, { terminalId }) => {
      if (!$.props.connected || $.model.closingIds.includes(terminalId)) return $.model;
      const terminals = AsyncResult.isSuccess($.queries.terminals) ? $.queries.terminals.value : [];
      const active = resolveActiveTerminal(terminals, $.model.activeTerminalId, $.props.preferredTerminalId);
      return $.evolve(closingTab($.model, terminals, active, terminalId)).run(closeTerminal($.props.cwd, terminalId));
    },
    SucceededCloseTerminal: ($, { terminalId }) => {
      const terminals = AsyncResult.isSuccess($.queries.terminals) ? $.queries.terminals.value : [];
      const remaining = terminals.filter((t) => t.terminalId !== terminalId);
      if (remaining.length === 0) {
        return $.evolve({
          closingIds: (ids) => ids.filter((id) => id !== terminalId),
          activeTerminalId: null,
        }).emit(TerminalPanelEvents.SelectedTerminal({ terminalId: null }), TerminalPanelEvents.Closed());
      }
      const nextActive = resolveActiveTerminal(remaining, $.model.activeTerminalId, $.props.preferredTerminalId);
      const nextId = nextActive?.terminalId ?? remaining[0]!.terminalId;
      return $.evolve({
        closingIds: (ids) => ids.filter((id) => id !== terminalId),
        activeTerminalId: nextId,
      }).emit(TerminalPanelEvents.SelectedTerminal({ terminalId: nextId }));
    },
    FailedCloseTerminal: ($, { terminalId, message }) =>
      $.evolve({
        closingIds: (ids) => ids.filter((id) => id !== terminalId),
        closingLast: false,
        replacing: false,
        error: message,
      }),
    SucceededCloseReplaced: ($, { terminalId }) =>
      $.evolve({
        closingIds: (ids) => ids.filter((id) => id !== terminalId),
        connection: "connecting",
        error: null,
      }).run(createTerminal($.props.cwd)),
    ClickedHideDrawer: ($) => $.emit(TerminalPanelEvents.Closed()),
    ClickedReconnect: ($) =>
      $.evolve({
        reconnectNonce: (n) => n + 1,
        connection: "connecting",
        error: null,
      }),
    TerminalMounted: ($, { terminalId, event }) => {
      const terminals = AsyncResult.isSuccess($.queries.terminals) ? $.queries.terminals.value : [];
      const active = resolveActiveTerminal(terminals, $.model.activeTerminalId, $.props.preferredTerminalId);
      if (active?.terminalId !== terminalId) return $.model;
      switch (event._tag) {
        case "Connected":
          return $.evolve({ connection: "connected" });
        case "Disconnected":
          return $.evolve({ connection: "disconnected" });
        case "Exited":
        case "FoundExited": {
          if ($.model.closingIds.includes(terminalId)) return $.model;
          // Closing the drawer as it opens would leave no way to a terminal, so a new one takes the dead one's place.
          if (event._tag === "FoundExited" && terminals.length === 1) {
            return $.evolve({ replacing: true, closingIds: [terminalId], error: null }).run(
              CloseTerminal.make({ terminalId, cwd: $.props.cwd }).pipe(
                Command.match({
                  onSuccess: () => TerminalPanelMessage.SucceededCloseReplaced({ terminalId }),
                  onFailure: (err) => TerminalPanelMessage.FailedCloseTerminal({ terminalId, message: err.message }),
                }),
              ),
            );
          }
          return $.evolve(closingTab($.model, terminals, active, terminalId)).run(
            closeTerminal($.props.cwd, terminalId),
          );
        }
      }
    },
    DismissedError: ($) => $.evolve({ error: null }),
  },
  view: (h, model) => {
    const terminalsResult = h.queries.terminals;
    const terminals = AsyncResult.isSuccess(terminalsResult) ? terminalsResult.value : [];
    const active = resolveActiveTerminal(terminals, model.activeTerminalId, h.props.preferredTerminalId);
    const state: TerminalPanelState = {
      model,
      connected: h.props.connected,
      terminalsResult,
      terminals,
      active,
      creating: h.isRunning(CreateTerminal) || model.replacing,
    };
    const tabLabels = terminalTabLabels(terminals);

    return Tabs(h, {
      props: {
        value: active?.terminalId ?? "",
        tabs: terminals.map((term) => ({ value: term.terminalId })),
      },
      onEmit: { Selected: ({ value }) => TerminalPanelMessage.SelectedTab({ terminalId: value }) },
      view: (tabs) =>
        tabs
          .root(h.section.attr("aria-label", "ターミナル").class("flex-1 min-h-0 flex flex-col bg-bg overflow-hidden"))
          .children(
            h.header.class("shrink-0 flex items-center justify-between gap-2 pb-1 px-2").children(
              h.div.class("flex-1 min-w-0 flex items-center gap-1").children(
                tabs
                  .list(h.div.attr("aria-label", "ターミナル一覧").class("min-w-0 flex items-center gap-0.5 tab-strip"))
                  .children(
                    terminals.map((term) => {
                      const isActive = active?.terminalId === term.terminalId;
                      const label = tabLabels.get(term.terminalId) ?? term.title;
                      return h.div
                        .key(term.terminalId)
                        .class("shrink-0 h-7 flex items-center pr-0.5 rounded-lg", isActive ? "bg-ui" : "hover:bg-bg-2")
                        .onMount(RevealSelected({ selected: isActive, label }))
                        .children(
                          tabs
                            .tab({
                              element: h.button.class(
                                "flex items-center gap-1.5 h-full pl-2.5 pr-0.5 rounded-lg text-xs cursor-pointer focus-visible:outline-2 focus-visible:outline-bl",
                                isActive ? "text-tx" : "text-tx-2 hover:text-tx",
                              ),
                              value: term.terminalId,
                            })
                            .children(TerminalTabLabel(h, state, term, label)),
                          KillTerminalButton(h, state, term, label),
                        );
                    }),
                  ),
                NewTerminalButton(h, state),
              ),
              TerminalHeaderActions(h, state),
            ),
            model.error !== null && TerminalAlert(h, model.error),
            active === undefined
              ? h.div.class(bodyClass).children(TerminalBody(h, state))
              : tabs
                  .panel({ element: h.div.class(bodyClass), value: active.terminalId })
                  ?.children(TerminalBody(h, state)),
          ),
    });
  },
});

export const TerminalPanel = TerminalPanelNoDeps.pipe(
  Component.provide(
    Layer.mergeAll(WorktreeTerminals.layer, CreateTerminal.layer, CloseTerminal.layer).pipe(
      Layer.provide(HiramakeClient.layer),
    ),
  ),
);
