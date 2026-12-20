import { Schema } from "effect";
import { UiSchema } from "effect/ui";
import { WorktreeSetupStatus } from "@hiramake/protocol";

export const SidebarWorktreeItem = Schema.Struct({
  path: Schema.String,
  label: Schema.String,
  branch: Schema.NullOr(Schema.String),
  /** Its branch has no name of its own yet, so `label` only stands in for one. */
  unnamed: Schema.Boolean,
  isRoot: Schema.Boolean,
  runningCount: Schema.Int,
  approvalCount: Schema.Int,
  setupStatus: Schema.optional(Schema.NullOr(WorktreeSetupStatus)),
  deleting: Schema.Boolean,
});
export type SidebarWorktreeItem = typeof SidebarWorktreeItem.Type;

export const SidebarProjectItem = Schema.Struct({
  cwd: Schema.String,
  name: Schema.String,
  disambiguator: Schema.NullOr(Schema.String),
  collapsed: Schema.Boolean,
  creating: Schema.Boolean,
  approvalCount: Schema.Int,
  worktrees: Schema.Array(SidebarWorktreeItem),
});
export type SidebarProjectItem = typeof SidebarProjectItem.Type;

export const SidebarProps = Schema.Struct({
  connected: Schema.Boolean,
  projects: Schema.Array(SidebarProjectItem),
  activePath: Schema.NullOr(Schema.String),
  error: Schema.NullOr(Schema.String),
  addingProject: Schema.Boolean,
  removingProject: Schema.Boolean,
  confirmingRemoval: Schema.Boolean,
});
export type SidebarProps = typeof SidebarProps.Type;

export const SidebarMessage = UiSchema.TaggedEnum({
  ClickedAddProject: {},
  DismissedError: {},
  ClickedSettings: {},
  ToggledProject: { cwd: Schema.String, open: Schema.Boolean },
  ClickedCreateWorktree: { projectCwd: Schema.String },
  ClickedRemoveProject: { cwd: Schema.String },
  SelectedWorktree: { path: Schema.String },
  ClickedRemoveWorktree: { path: Schema.String },
});
export type SidebarMessage = typeof SidebarMessage.Type;

export const SidebarEvents = UiSchema.TaggedEnum({
  ClickedAddProject: {},
  DismissedError: {},
  ClickedSettings: {},
  ToggledProject: { cwd: Schema.String, open: Schema.Boolean },
  ClickedCreateWorktree: { projectCwd: Schema.String },
  ClickedRemoveProject: { cwd: Schema.String },
  SelectedWorktree: { path: Schema.String },
  ClickedRemoveWorktree: { path: Schema.String },
});
export type SidebarEvents = typeof SidebarEvents.Type;
