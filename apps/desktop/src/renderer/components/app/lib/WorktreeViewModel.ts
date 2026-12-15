import { Schema } from "effect"
import { UiSchema } from "effect/ui"
import { ProviderKind } from "@ade/protocol"
import { ThreadStatus } from "../../../state/WorkspaceState"

export const WorktreeTabItem = Schema.Struct({
  key: Schema.String,
  title: Schema.String,
  /** What the tab shows before its title: a provider's logo, "Git" for the diff, or nothing. */
  source: Schema.NullOr(Schema.Union([ProviderKind, Schema.Literal("git")])),
  running: Schema.Boolean,
  approvals: Schema.Int,
})
export type WorktreeTabItem = typeof WorktreeTabItem.Type

export const HistoryThreadItem = Schema.Struct({
  threadId: Schema.String,
  provider: ProviderKind,
  title: Schema.String,
  removedBranch: Schema.NullOr(Schema.String),
  approvalCount: Schema.Int,
  status: ThreadStatus,
})
export type HistoryThreadItem = typeof HistoryThreadItem.Type

export const WorktreeViewProps = Schema.Struct({
  entryPath: Schema.String,
  entryLabel: Schema.String,
  activeKey: Schema.NullOr(Schema.String),
  tabs: Schema.Array(WorktreeTabItem),
  connected: Schema.Boolean,
  diffActive: Schema.Boolean,
  terminalOpen: Schema.Boolean,
  historyOpen: Schema.Boolean,
  historyItems: Schema.Array(HistoryThreadItem),
})
export type WorktreeViewProps = typeof WorktreeViewProps.Type

export const WorktreeViewMessage = UiSchema.TaggedEnum({
  SelectedTab: { key: Schema.String },
  ClosedTab: { key: Schema.String },
  ClickedNewTab: {},
  RequestedHistoryMenu: { open: Schema.Boolean },
  OpenedHistoryThread: { threadId: Schema.String },
  ClickedOpenDiff: {},
  ToggledTerminal: {},
  ClickedOpenInEditor: { path: Schema.String },
  ClickedOpenInTerminal: { path: Schema.String },
  ClickedCopyWorktreePath: { path: Schema.String },
})
export type WorktreeViewMessage = typeof WorktreeViewMessage.Type

export const WorktreeViewEvents = UiSchema.TaggedEnum({
  SelectedTab: { key: Schema.String },
  ClosedTab: { key: Schema.String },
  ClickedNewTab: {},
  RequestedHistoryMenu: { open: Schema.Boolean },
  OpenedHistoryThread: { threadId: Schema.String },
  ClickedOpenDiff: {},
  ToggledTerminal: {},
  ClickedOpenInEditor: { path: Schema.String },
  ClickedOpenInTerminal: { path: Schema.String },
  ClickedCopyWorktreePath: { path: Schema.String },
})
export type WorktreeViewEvents = typeof WorktreeViewEvents.Type
