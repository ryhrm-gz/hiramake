import { Schema } from "effect";
import { UiSchema } from "effect/ui";
import { WorktreeUse } from "@hiramake/protocol";
import { Layout, SidePanelTab } from "../../../state/Layout";
import { OpenTabs } from "../../../state/OpenTabs";
import { SendKey } from "../../../state/SendKey";
import { GitOperation } from "../../git/lib/gitOperations";

export const AppModel = Schema.Struct({
  selectedWorktree: Schema.NullOr(Schema.String),
  /** Workspace seq a just-created project or worktree arrives at. */
  pendingSeq: Schema.NullOr(Schema.Int),
  sendKey: SendKey,
  ...OpenTabs.fields,
  ...Layout.fields,
  creatingWorktrees: Schema.Array(Schema.String),
  removingWorktrees: Schema.Array(Schema.String),
  /** Worktree paths whose manual setup rerun request is in flight. */
  runningSetups: Schema.Array(Schema.String),
  /** Worktree paths whose failed setup banner was dismissed by the user. */
  dismissedSetupErrors: Schema.Array(Schema.String),
  /**
   * The git operation on its way in each worktree: a push or a merge until it is over, what an agent does until its
   * thread is started. From then on the thread says it is at work.
   */
  gitOperations: Schema.Record(Schema.String, GitOperation),
  activeTerminals: Schema.Record(Schema.String, Schema.String),
  /** Whether the pointer holds the closed sidebar out over the main pane. It still does outside the window. */
  sidebarPeeking: Schema.Boolean,
  /** Whether the pointer holds the closed side panel out over the main pane, as `sidebarPeeking` does. */
  sidePanelPeeking: Schema.Boolean,
  /** Whether the side panel is on screen: it still is while it slides out. */
  sidePanelShown: Schema.Boolean,
  error: Schema.NullOr(Schema.String),
});
export type AppModel = typeof AppModel.Type;

export const AppMessage = UiSchema.TaggedEnum({
  ClickedAddProject: {},
  CompletedPickDirectory: { path: Schema.NullOr(Schema.String) },
  SucceededAddProject: { cwd: Schema.String, seq: Schema.Int },
  FailedAddProject: { message: Schema.String },
  ClickedRemoveProject: { cwd: Schema.String },
  CompletedConfirmRemoveProject: { cwd: Schema.String, confirmed: Schema.Boolean },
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
  PickedGitOperation: { path: Schema.String, operation: GitOperation },
  StartedGitAction: { path: Schema.String, threadId: Schema.String },
  SucceededPush: { path: Schema.String, remote: Schema.String, branch: Schema.String },
  SucceededMerge: { path: Schema.String, branch: Schema.String, baseBranch: Schema.String },
  SucceededMergeFromBase: { path: Schema.String, branch: Schema.String, baseBranch: Schema.String },
  FailedGitOperation: { path: Schema.String, message: Schema.String },
  ClickedRunWorktreeSetup: { path: Schema.String },
  SucceededRunWorktreeSetup: { path: Schema.String },
  FailedRunWorktreeSetup: { path: Schema.String, message: Schema.String },
  DismissedWorktreeSetupBanner: { path: Schema.String },
  OpenedHistoryThread: { threadId: Schema.String },
  /** From outside the page, in whatever worktree the thread is. */
  PickedNotifiedThread: { threadId: Schema.String },
  ClickedDeleteThread: { threadId: Schema.String },
  CompletedConfirmDeleteThread: { threadId: Schema.String, confirmed: Schema.Boolean },
  SucceededDeleteThread: {},
  FailedDeleteThread: { message: Schema.String },
  StartedNewThread: { tabId: Schema.String, threadId: Schema.String },
  ClickedSettings: {},
  /** Another window of the app has saved them. */
  ChangedSendKey: { sendKey: SendKey },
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
  /** The edge of the side panel or the terminal drawer was let go. */
  FinishedResizing: {},
  ClosedSidePanel: {},
  DismissedSidebarError: {},
  FocusedWindow: {},
});
export type AppMessage = typeof AppMessage.Type;
