import { Schema } from "effect"
import { UiSchema } from "effect/ui"
import { Sortable } from "effect/ui/kit"
import { ProviderKind } from "@ade/protocol"
import { ThreadStatus } from "../../../state/WorkspaceState"

export const WorktreeTabItem = Schema.Struct({
  key: Schema.String,
  title: Schema.String,
  /** The provider whose logo the tab shows before its title. */
  provider: Schema.NullOr(ProviderKind),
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
  sidebarOpen: Schema.Boolean,
  sidePanelOpen: Schema.Boolean,
  terminalOpen: Schema.Boolean,
  historyOpen: Schema.Boolean,
  historyItems: Schema.Array(HistoryThreadItem),
})
export type WorktreeViewProps = typeof WorktreeViewProps.Type

export const WorktreeViewModel = Schema.Struct({
  /** The tab being dragged and the index it would land at, which is null while the pointer is off the tab bar. */
  drag: Schema.NullOr(Schema.Struct({ key: Schema.String, to: Schema.NullOr(Schema.Int) })),
})
export type WorktreeViewModel = typeof WorktreeViewModel.Type

export const WorktreeViewMessage = UiSchema.TaggedEnum({
  SelectedTab: { key: Schema.String },
  DraggedTab: { event: Sortable.Event },
  ClosedTab: { key: Schema.String },
  ClickedNewTab: {},
  RequestedHistoryMenu: { open: Schema.Boolean },
  OpenedHistoryThread: { threadId: Schema.String },
  ToggledTerminal: {},
  ClickedOpenInEditor: { path: Schema.String },
  ClickedOpenInTerminal: { path: Schema.String },
  ClickedCopyWorktreePath: { path: Schema.String },
})
export type WorktreeViewMessage = typeof WorktreeViewMessage.Type

export const WorktreeViewEvents = UiSchema.TaggedEnum({
  SelectedTab: { key: Schema.String },
  /** `to` is the tab's index once it has moved. */
  MovedTab: { key: Schema.String, to: Schema.Int },
  ClosedTab: { key: Schema.String },
  ClickedNewTab: {},
  RequestedHistoryMenu: { open: Schema.Boolean },
  OpenedHistoryThread: { threadId: Schema.String },
  ToggledTerminal: {},
  ClickedOpenInEditor: { path: Schema.String },
  ClickedOpenInTerminal: { path: Schema.String },
  ClickedCopyWorktreePath: { path: Schema.String },
})
export type WorktreeViewEvents = typeof WorktreeViewEvents.Type
