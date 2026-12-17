import { Schema } from "effect"
import { UiSchema } from "effect/ui"
import { WorktreeUse } from "@ade/protocol"
import { OpenTabs } from "../../../state/OpenTabs"
import { Preferences } from "../../../state/Preferences"
import { SidePanelTab } from "./SidePanelModel"

/** What git is doing in a worktree for the user: one thing at a time. */
export const GitWork = Schema.Literals(["commit", "push", "merge"])
export type GitWork = typeof GitWork.Type

export const AppModel = Schema.Struct({
  selectedWorktree: Schema.NullOr(Schema.String),
  /** Workspace seq a just-created project or worktree arrives at. */
  pendingSeq: Schema.NullOr(Schema.Int),
  preferences: Preferences,
  showSettings: Schema.Boolean,
  ...OpenTabs.fields,
  creatingWorktrees: Schema.Array(Schema.String),
  removingWorktrees: Schema.Array(Schema.String),
  /** The worktrees with a commit, a push or a merge on its way. */
  gitWork: Schema.Record(Schema.String, GitWork),
  collapsedProjects: Schema.Array(Schema.String),
  /** The worktrees whose terminal drawer is open. */
  terminalDrawers: Schema.Array(Schema.String),
  terminalHeight: Schema.Int,
  activeTerminals: Schema.Record(Schema.String, Schema.String),
  sidebarOpen: Schema.Boolean,
  /** Whether the pointer holds the closed sidebar out over the main pane. It still does outside the window. */
  sidebarPeeking: Schema.Boolean,
  sidePanelOpen: Schema.Boolean,
  /** Whether the pointer holds the closed side panel out over the main pane, as `sidebarPeeking` does. */
  sidePanelPeeking: Schema.Boolean,
  /** Whether the side panel is on screen: it still is while it slides out. */
  sidePanelShown: Schema.Boolean,
  sidePanelTab: SidePanelTab,
  sidePanelWidth: Schema.Int,
  error: Schema.NullOr(Schema.String),
})
export type AppModel = typeof AppModel.Type

export const AppMessage = UiSchema.TaggedEnum({
  ClickedAddProject: {},
  CompletedPickDirectory: { path: Schema.NullOr(Schema.String) },
  SucceededAddProject: { cwd: Schema.String, seq: Schema.Int },
  FailedAddProject: { message: Schema.String },
  ClickedRemoveProject: { cwd: Schema.String },
  SucceededRemoveProject: { cwd: Schema.String },
  FailedRemoveProject: { message: Schema.String },
  ToggledProject: { cwd: Schema.String, open: Schema.Boolean },
  ClickedCreateWorktree: { projectCwd: Schema.String },
  SucceededCreateWorktree: { projectCwd: Schema.String, path: Schema.String, seq: Schema.Int },
  FailedCreateWorktree: { projectCwd: Schema.String, message: Schema.String },
  ClickedRemoveWorktree: { path: Schema.String },
  CompletedConfirmRemoveWorktree: { path: Schema.String, confirmed: Schema.Boolean },
  SucceededRemoveWorktree: { path: Schema.String, branchError: Schema.NullOr(Schema.String) },
  /** A worktree that was to go with its last tab is still there, because it has been used. */
  KeptWorktree: { path: Schema.String, use: WorktreeUse },
  FailedRemoveWorktree: { path: Schema.String, message: Schema.String },
  SelectedWorktree: { path: Schema.String },
  SelectedTab: { key: Schema.String },
  MovedTab: { key: Schema.String, to: Schema.Int },
  ClosedTab: { key: Schema.String },
  ClickedNewTab: {},
  ClickedOpenInEditor: { path: Schema.String },
  SucceededOpenInEditor: {},
  FailedOpenInEditor: { message: Schema.String },
  ClickedOpenInTerminal: { path: Schema.String },
  SucceededOpenInTerminal: {},
  FailedOpenInTerminal: { message: Schema.String },
  ClickedCopyWorktreePath: { path: Schema.String },
  SucceededCopyWorktreePath: { path: Schema.String },
  FailedCopyWorktreePath: { message: Schema.String },
  ClickedCommit: { path: Schema.String },
  SucceededCommit: { path: Schema.String, message: Schema.String },
  FailedCommit: { path: Schema.String, message: Schema.String },
  ClickedPush: { path: Schema.String },
  SucceededPush: { path: Schema.String, remote: Schema.String, branch: Schema.String },
  FailedPush: { path: Schema.String, message: Schema.String },
  ClickedMerge: { path: Schema.String },
  SucceededMerge: { path: Schema.String, branch: Schema.String, baseBranch: Schema.String },
  FailedMerge: { path: Schema.String, message: Schema.String },
  OpenedHistoryThread: { threadId: Schema.String },
  ClickedDeleteThread: { threadId: Schema.String },
  CompletedConfirmDeleteThread: { threadId: Schema.String, confirmed: Schema.Boolean },
  SucceededDeleteThread: {},
  FailedDeleteThread: { message: Schema.String },
  StartedNewThread: { tabId: Schema.String, threadId: Schema.String },
  ClickedSettings: {},
  ClosedSettings: {},
  ChangedPreferences: { preferences: Preferences },
  ToggledTerminal: {},
  ClosedTerminalDrawer: { path: Schema.String },
  ResizedTerminalDrawer: { height: Schema.Int },
  SelectedTerminal: { path: Schema.String, terminalId: Schema.NullOr(Schema.String) },
  ToggledSidebar: {},
  EnteredSidebarEdge: {},
  LeftSidebar: {},
  ToggledSidePanel: {},
  EnteredSidePanelEdge: {},
  LeftSidePanel: {},
  /** Opens the panel on the tab, if it is not out. */
  SelectedSidePanelTab: { tab: SidePanelTab },
  ResizedSidePanel: { width: Schema.Int },
  ClosedSidePanel: {},
  DismissedSidebarError: {},
  FocusedWindow: {},
})
export type AppMessage = typeof AppMessage.Type
