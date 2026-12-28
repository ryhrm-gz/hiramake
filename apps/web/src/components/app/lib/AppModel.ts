import { Schema } from "effect";
import { UiSchema } from "effect/ui";
import { ProjectIcon, WorktreeUse } from "@hiramake/protocol";
import { SidePanelTab, TerminalTab } from "@hiramake/protocol/window";
import { PullRequestMerge } from "../../../services/PullRequestQueries";
import { PassageComment } from "../../../services/PassageComments";
import { defaultLayout, Layout } from "../../../state/Layout";
import { noOpenTabs, OpenTabs } from "../../../state/OpenTabs";
import { GitOperation } from "../../git/lib/gitOperations";
import { ForwardedReply } from "../../thread/lib/forwarding";

export const AppModel = Schema.Struct({
  selectedWorktree: Schema.NullOr(Schema.String),
  /** Workspace seq a just-created project or worktree arrives at. */
  pendingSeq: Schema.NullOr(Schema.Int),
  ...OpenTabs.fields,
  ...Layout.fields,
  creatingWorktrees: Schema.Array(Schema.String),
  removingWorktrees: Schema.Array(Schema.String),
  /** Worktree paths whose manual setup rerun request is in flight. */
  runningSetups: Schema.Array(Schema.String),
  /** Worktree paths whose failed setup banner was dismissed by the user. */
  dismissedSetupErrors: Schema.Array(Schema.String),
  /**
   * The git operation on its way in each worktree: a push or a merge until it is over, what an agent does until it is
   * sent. From then on the thread says it is at work. `tabId` is the composer that starts a thread for it, if one does.
   */
  gitOperations: Schema.Record(
    Schema.String,
    Schema.Struct({ operation: GitOperation, tabId: Schema.NullOr(Schema.String) }),
  ),
  /** The terminal last shown in each worktree, which the shortcuts bring back. */
  lastTerminals: Schema.Record(Schema.String, TerminalTab),
  /** The run command picked or started last in each worktree, whose output is shown. */
  pickedRuns: Schema.Record(Schema.String, Schema.String),
  /** While the side panel is full: whether one of its tabs is shown, and not a thread's. */
  sidePanelInFront: Schema.Boolean,
  /** Whether the side panel is on screen: it still is while it slides out. */
  sidePanelShown: Schema.Boolean,
  /** Whether a terminal that comes into view does so for the user to type in it, and not with another worktree. */
  terminalTakesKeyboard: Schema.Boolean,
  /** Whether the user has the app's window before them. */
  windowInFront: Schema.Boolean,
  error: Schema.NullOr(Schema.String),
});
export type AppModel = typeof AppModel.Type;

/** What the App starts from, with what was saved for it. */
export const initialModel = (openTabs: OpenTabs = noOpenTabs, layout: Layout = defaultLayout): AppModel => ({
  selectedWorktree: null,
  pendingSeq: null,
  ...openTabs,
  ...layout,
  creatingWorktrees: [],
  removingWorktrees: [],
  runningSetups: [],
  dismissedSetupErrors: [],
  gitOperations: {},
  lastTerminals: {},
  pickedRuns: {},
  sidePanelInFront: true,
  sidePanelShown: layout.sidePanelOpen,
  terminalTakesKeyboard: false,
  windowInFront: false,
  error: null,
});

export const AppMessage = UiSchema.TaggedEnum({
  ClickedCreateProject: {},
  CompletedPickNewFolder: { path: Schema.NullOr(Schema.String) },
  ClickedAddExistingProject: {},
  CompletedPickDirectory: { path: Schema.NullOr(Schema.String) },
  /** The picked folder has no repository of its own. */
  FoundFolderWithoutGit: { cwd: Schema.String, outerRepository: Schema.NullOr(Schema.String) },
  CompletedConfirmInitGit: { cwd: Schema.String, confirmed: Schema.Boolean },
  SucceededAddProject: { cwd: Schema.String, seq: Schema.Int },
  FailedAddProject: { message: Schema.String },
  ClickedRemoveProject: { cwd: Schema.String },
  CompletedConfirmRemoveProject: { cwd: Schema.String, confirmed: Schema.Boolean },
  SucceededRemoveProject: { cwd: Schema.String },
  FailedRemoveProject: { message: Schema.String },
  RenamedProject: { cwd: Schema.String, name: Schema.String },
  SucceededRenameProject: {},
  FailedRenameProject: { message: Schema.String },
  ToggledProject: { cwd: Schema.String, open: Schema.Boolean },
  PickedProjectIcon: { cwd: Schema.String, icon: ProjectIcon },
  SucceededChangeProjectIcon: {},
  FailedChangeProjectIcon: { message: Schema.String },
  ClickedCreateWorktree: { projectCwd: Schema.String },
  SucceededCreateWorktree: { projectCwd: Schema.String, path: Schema.String, seq: Schema.Int },
  FailedCreateWorktree: { projectCwd: Schema.String, message: Schema.String },
  ClickedRemoveWorktree: { path: Schema.String },
  CompletedConfirmRemoveWorktree: { path: Schema.String, confirmed: Schema.Boolean },
  /** The worktree is still there. */
  FailedTeardown: { path: Schema.String, message: Schema.String, output: Schema.String },
  CompletedConfirmSkipTeardown: { path: Schema.String, confirmed: Schema.Boolean },
  SucceededRemoveWorktree: { path: Schema.String, branchError: Schema.NullOr(Schema.String) },
  /** A worktree that was to go with its last tab is still there, because it has been used. */
  KeptWorktree: { path: Schema.String, use: WorktreeUse },
  FailedRemoveWorktree: { path: Schema.String, message: Schema.String },
  SelectedWorktree: { path: Schema.String },
  SelectedTab: { key: Schema.String },
  MovedTab: { key: Schema.String, to: Schema.Int },
  ClosedTab: { key: Schema.String },
  ClickedNewTab: {},
  ClickedReplaceThread: {},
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
  /** Of `mergePullRequest`, with which one is meant. */
  PickedMergePullRequest: { path: Schema.String, merge: PullRequestMerge },
  CompletedConfirmMergePullRequest: { path: Schema.String, merge: PullRequestMerge, confirmed: Schema.Boolean },
  SucceededMergePullRequest: { path: Schema.String, merge: PullRequestMerge, merged: Schema.Boolean },
  SucceededSendGitAction: { path: Schema.String },
  SucceededPush: { path: Schema.String, remote: Schema.String, branch: Schema.String },
  SucceededMerge: { path: Schema.String, branch: Schema.String, baseBranch: Schema.String },
  SucceededMergeFromBase: { path: Schema.String, branch: Schema.String, baseBranch: Schema.String },
  FailedGitOperation: { path: Schema.String, message: Schema.String },
  ClickedRunWorktreeSetup: { path: Schema.String },
  SucceededRunWorktreeSetup: { path: Schema.String },
  FailedRunWorktreeSetup: { path: Schema.String, message: Schema.String },
  DismissedWorktreeSetupBanner: { path: Schema.String },
  OpenedHistoryThread: { threadId: Schema.String },
  /** One that a message names, in whatever worktree it is. */
  OpenedMentionedThread: { threadId: Schema.String },
  ForwardedReply: ForwardedReply.fields,
  /** From outside the page, in whatever worktree the thread is. */
  PickedNotifiedThread: { threadId: Schema.String },
  /** From a notification: the one of the worktree at `path`. */
  PickedNotifiedPullRequest: { path: Schema.String },
  ClickedDeleteThread: { threadId: Schema.String },
  CompletedConfirmDeleteThread: { threadId: Schema.String, confirmed: Schema.Boolean },
  SucceededDeleteThread: {},
  FailedDeleteThread: { message: Schema.String },
  /** On a diff in the worktree's side panel. */
  CommentedOnChanges: { path: Schema.String, comment: PassageComment },
  StartedNewThread: { tabId: Schema.String, threadId: Schema.String, draftLeft: Schema.Boolean },
  /** The composer says itself why. */
  FailedStartGitAction: { tabId: Schema.String },
  ToggledTerminal: {},
  PickedRun: { path: Schema.String, runId: Schema.String },
  ClickedStartRun: { path: Schema.String, runId: Schema.String },
  SucceededStartRun: {},
  ClickedStopRun: { path: Schema.String, terminalId: Schema.String },
  SucceededStopRun: {},
  FailedRun: { message: Schema.String },
  ClickedNewTerminal: {},
  FailedCloseTerminal: { path: Schema.String, tab: TerminalTab, message: Schema.String },
  SucceededCloseTerminal: {},
  ToggledSidePanel: {},
  ToggledFullSidePanel: {},
  /** Shows the tab, and opens it, and the panel, if they are not. `null` is the launcher. */
  SelectedSidePanelTab: { tab: Schema.NullOr(SidePanelTab) },
  ClosedSidePanelTab: { path: Schema.String, tab: Schema.NullOr(SidePanelTab) },
  ResizedSidePanel: { width: Schema.Int },
  /** The edge of the side panel was let go. */
  FinishedResizing: {},
  ClosedSidePanel: {},
  DismissedSidebarError: {},
  /** The workspace is there for the first time since the app started. */
  LoadedWorkspace: {},
  FocusedWindow: {},
  ChangedWindowInFront: { inFront: Schema.Boolean },
  /** The user has a thread before them of which they had not seen the last turn end. */
  SawUnreadThread: { threadId: Schema.String },
  SucceededMarkThreadRead: {},
  FailedMarkThreadRead: {},
});
export type AppMessage = typeof AppMessage.Type;
