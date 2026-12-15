import { Schema } from "effect"
import { UiSchema } from "effect/ui"

export const ConnectionStatus = Schema.Literals(["connecting", "offline", "reconnecting", "connected"])
export type ConnectionStatus = typeof ConnectionStatus.Type

export const SidebarWorktreeItem = Schema.Struct({
  path: Schema.String,
  label: Schema.String,
  isRoot: Schema.Boolean,
  runningCount: Schema.Int,
  approvalCount: Schema.Int,
  deleting: Schema.Boolean,
})
export type SidebarWorktreeItem = typeof SidebarWorktreeItem.Type

export const SidebarProjectItem = Schema.Struct({
  cwd: Schema.String,
  name: Schema.String,
  disambiguator: Schema.NullOr(Schema.String),
  collapsed: Schema.Boolean,
  creating: Schema.Boolean,
  approvalCount: Schema.Int,
  worktrees: Schema.Array(SidebarWorktreeItem),
})
export type SidebarProjectItem = typeof SidebarProjectItem.Type

export const SidebarProps = Schema.Struct({
  connectionStatus: ConnectionStatus,
  connected: Schema.Boolean,
  projects: Schema.Array(SidebarProjectItem),
  activePath: Schema.NullOr(Schema.String),
  showSettings: Schema.Boolean,
  error: Schema.NullOr(Schema.String),
  addingProject: Schema.Boolean,
  removingProject: Schema.Boolean,
  confirmingRemoval: Schema.Boolean,
})
export type SidebarProps = typeof SidebarProps.Type

export const SidebarMessage = UiSchema.TaggedEnum({
  ClickedAddProject: {},
  DismissedError: {},
  ClickedSettings: {},
  ToggledProject: { cwd: Schema.String, open: Schema.Boolean },
  ClickedCreateWorktree: { projectCwd: Schema.String },
  ClickedRemoveProject: { cwd: Schema.String },
  SelectedWorktree: { path: Schema.String },
  ClickedRemoveWorktree: { path: Schema.String },
})
export type SidebarMessage = typeof SidebarMessage.Type

export const SidebarEvents = UiSchema.TaggedEnum({
  ClickedAddProject: {},
  DismissedError: {},
  ClickedSettings: {},
  ToggledProject: { cwd: Schema.String, open: Schema.Boolean },
  ClickedCreateWorktree: { projectCwd: Schema.String },
  ClickedRemoveProject: { cwd: Schema.String },
  SelectedWorktree: { path: Schema.String },
  ClickedRemoveWorktree: { path: Schema.String },
})
export type SidebarEvents = typeof SidebarEvents.Type
