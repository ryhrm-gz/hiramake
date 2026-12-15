import { Schema } from "effect"
import { UiSchema } from "effect/ui"
import { TerminalInfo } from "@ade/protocol"
import { TerminalMountEvent } from "./TerminalMounts"

const ConnectionStatus = Schema.Literals(["connecting", "connected", "disconnected", "exited"])

export const TerminalPanelModel = Schema.Struct({
  activeTerminalId: Schema.NullOr(Schema.String),
  autoSpawned: Schema.Boolean,
  closingLast: Schema.Boolean,
  connection: ConnectionStatus,
  exitCodes: Schema.Record(Schema.String, Schema.NullOr(Schema.Int)),
  closingIds: Schema.Array(Schema.String),
  restarting: Schema.Boolean,
  clearNonce: Schema.Int,
  reconnectNonce: Schema.Int,
  error: Schema.NullOr(Schema.String),
})
export type TerminalPanelModel = typeof TerminalPanelModel.Type

export const TerminalPanelMessage = UiSchema.TaggedEnum({
  LoadedEmptyTerminals: {},
  ClickedNewTerminal: {},
  SucceededCreateTerminal: { terminal: TerminalInfo },
  FailedCreateTerminal: { message: Schema.String },
  SelectedTab: { terminalId: Schema.String },
  ClickedCloseTerminal: { terminalId: Schema.String },
  SucceededCloseTerminal: { terminalId: Schema.String },
  FailedCloseTerminal: { terminalId: Schema.String, message: Schema.String },
  ClickedRestartTerminal: { terminalId: Schema.String },
  CompletedRestartClose: { terminalId: Schema.String },
  ClickedHideDrawer: {},
  ClickedClear: {},
  ClickedReconnect: {},
  TerminalMounted: { terminalId: Schema.String, event: TerminalMountEvent },
  DraggedResize: { height: Schema.Int },
  DismissedError: {},
})

export const TerminalPanelEvents = UiSchema.TaggedEnum({
  Closed: {},
  Resized: { height: Schema.Int },
  SelectedTerminal: { terminalId: Schema.NullOr(Schema.String) },
})
export type TerminalPanelMessage = typeof TerminalPanelMessage.Type
