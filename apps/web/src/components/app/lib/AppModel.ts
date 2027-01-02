import { Schema } from "effect";
import { UiSchema } from "effect/ui";
import { RepositoryIcon, WorktreeUse } from "@hiramake/protocol";
import { PaneAction, TerminalTab } from "@hiramake/protocol/window";
import { PullRequestMerge } from "../../../services/PullRequestQueries";
import { PassageComment } from "../../../services/PassageComments";
import { defaultLayout, Layout } from "../../../state/Layout";
import { noOpenTabs, OpenTabs } from "../../../state/OpenTabs";
import { LineRange } from "../../files/lib/fileReferences";
import { FileTarget } from "../../files/lib/FilePanelModel";
import { FilesLocation } from "../../files/lib/FilesPanelModel";
import { ChangesTarget, TurnPlace } from "../../git/lib/GitDiffPanelModel";
import { GitOperation } from "../../git/lib/gitOperations";
import { ForwardedReply } from "../../thread/lib/forwarding";

export const AppModel = Schema.Struct({
  /** The folder of the worktree or the project that is shown. */
  selectedPath: Schema.NullOr(Schema.String),
  /** The screen that the sidebar's "New Thread" opens. It stays while hidden, with its draft and what it is sending. */
  newThread: Schema.NullOr(
    Schema.Struct({
      tabId: Schema.String,
      repositoryCwd: Schema.NullOr(Schema.String),
      /** Null means create a new worktree on send. */
      worktreePath: Schema.NullOr(Schema.String),
    }),
  ),
  /** Whether that screen is shown in place of the panes. */
  showingNewThread: Schema.Boolean,
  /** The folder of the repository last used, which that screen begins with. */
  lastRepositoryCwd: Schema.NullOr(Schema.String),
  /** Whether the repository that is being added is for that screen. */
  addingRepositoryForNewThread: Schema.Boolean,
  /** Workspace seq a just-created repository, worktree or project arrives at. */
  pendingSeq: Schema.NullOr(Schema.Int),
  ...OpenTabs.fields,
  ...Layout.fields,
  /** The dialog for a new project is open. */
  creatingProject: Schema.Boolean,
  /** Its form goes by this number until the project is made, so what is written in it stays once it is closed. */
  projectForm: Schema.Int,
  /** The folder of the repository that was added last from that form. */
  addedForProject: Schema.NullOr(Schema.String),
  /** The ids of the projects that are being deleted. */
  deletingProjects: Schema.Array(Schema.String),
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
  /** Where the user is in the list of each worktree's files. */
  filesLocations: Schema.Record(Schema.String, FilesLocation),
  /** The lines that each worktree's open files were last opened at, by their paths. */
  fileTargets: Schema.Record(Schema.String, Schema.Record(Schema.String, FileTarget)),
  /** What the changes of each worktree were last opened at. */
  changesTargets: Schema.Record(Schema.String, ChangesTarget),
  /** Whether a terminal that comes into view does so for the user to type in it, and not with another worktree. */
  terminalTakesKeyboard: Schema.Boolean,
  /** Whether the user has the app's window before them. */
  windowInFront: Schema.Boolean,
  /** Whether the app's window is visible (false when closed or miniaturized). */
  windowVisible: Schema.Boolean,
  /** Active pane DOM is unmounted after the window stays hidden so WebKit can reclaim memory while keeping drafts. */
  suspended: Schema.Boolean,
  error: Schema.NullOr(Schema.String),
});
export type AppModel = typeof AppModel.Type;

/** What the App starts from, with what was saved for it. */
export const initialModel = (openTabs: OpenTabs = noOpenTabs, layout: Layout = defaultLayout): AppModel => ({
  selectedPath: null,
  newThread: null,
  showingNewThread: false,
  lastRepositoryCwd: null,
  addingRepositoryForNewThread: false,
  pendingSeq: null,
  ...openTabs,
  ...layout,
  creatingProject: false,
  projectForm: 0,
  addedForProject: null,
  deletingProjects: [],
  creatingWorktrees: [],
  removingWorktrees: [],
  runningSetups: [],
  dismissedSetupErrors: [],
  gitOperations: {},
  lastTerminals: {},
  pickedRuns: {},
  filesLocations: {},
  fileTargets: {},
  changesTargets: {},
  terminalTakesKeyboard: false,
  windowInFront: false,
  windowVisible: true,
  suspended: false,
  error: null,
});

export const AppMessage = UiSchema.TaggedEnum({
  ClickedCreateRepository: {},
  CompletedPickNewFolder: { path: Schema.NullOr(Schema.String) },
  ClickedAddExistingRepository: {},
  CompletedPickDirectory: { path: Schema.NullOr(Schema.String) },
  /** The picked folder has no repository of its own. */
  FoundFolderWithoutGit: { cwd: Schema.String, outerRepository: Schema.NullOr(Schema.String) },
  CompletedConfirmInitGit: { cwd: Schema.String, confirmed: Schema.Boolean },
  SucceededAddRepository: { cwd: Schema.String, seq: Schema.Int },
  FailedAddRepository: { message: Schema.String },
  ClickedRemoveRepository: { cwd: Schema.String },
  CompletedConfirmRemoveRepository: { cwd: Schema.String, confirmed: Schema.Boolean },
  SucceededRemoveRepository: { cwd: Schema.String },
  FailedRemoveRepository: { message: Schema.String },
  RenamedRepository: { cwd: Schema.String, name: Schema.String },
  SucceededRenameRepository: {},
  FailedRenameRepository: { message: Schema.String },
  ToggledRepository: { cwd: Schema.String, open: Schema.Boolean },
  PickedRepositoryIcon: { cwd: Schema.String, icon: RepositoryIcon },
  SucceededChangeRepositoryIcon: {},
  FailedChangeRepositoryIcon: { message: Schema.String },
  ClickedCreateWorktree: { repositoryCwd: Schema.String },
  SucceededCreateWorktree: { repositoryCwd: Schema.String, path: Schema.String, seq: Schema.Int },
  FailedCreateWorktree: { repositoryCwd: Schema.String, message: Schema.String },
  ClickedRemoveWorktree: { path: Schema.String },
  CompletedConfirmRemoveWorktree: { path: Schema.String, confirmed: Schema.Boolean },
  /** The worktree is still there. */
  FailedTeardown: { path: Schema.String, message: Schema.String, output: Schema.String },
  CompletedConfirmSkipTeardown: { path: Schema.String, confirmed: Schema.Boolean },
  SucceededRemoveWorktree: { path: Schema.String, branchError: Schema.NullOr(Schema.String) },
  /** A worktree that was to go with its last tab is still there, because it has been used. */
  KeptWorktree: { path: Schema.String, use: WorktreeUse },
  FailedRemoveWorktree: { path: Schema.String, message: Schema.String },
  ClickedCreateProject: {},
  ClosedProjectForm: {},
  CreatedProject: { folder: Schema.String, seq: Schema.Int },
  RenamedProject: { projectId: Schema.String, name: Schema.String },
  ClickedPauseProject: { projectId: Schema.String },
  ClickedResumeProject: { projectId: Schema.String },
  /** What was asked of a project is done, or on its way: `/events` tells what came of it. */
  SucceededProjectCommand: {},
  FailedProjectCommand: { message: Schema.String },
  ClickedDeleteProject: { projectId: Schema.String },
  CompletedConfirmDeleteProject: { projectId: Schema.String, confirmed: Schema.Boolean },
  SucceededDeleteProject: { projectId: Schema.String, folder: Schema.String },
  FailedDeleteProject: { projectId: Schema.String, message: Schema.String },
  /** Or a project, by the folder of its lead. */
  SelectedWorktree: { path: Schema.String },
  /** Opens the standalone New Thread screen from the sidebar. */
  ClickedSidebarNewThread: {},
  /** Opens a thread directly from the sidebar's thread list. */
  SelectedSidebarThread: { threadId: Schema.String },
  PickedNewThreadRepository: { cwd: Schema.String },
  PickedNewThreadWorktree: { path: Schema.NullOr(Schema.String) },
  ClickedAddRepositoryFromNewThread: {},
  /** What the user did with the pane `pane` of the shown worktree, or with its tabs. */
  ActedInPane: { pane: Schema.String, action: PaneAction },
  /** The edge between two panes is dragged: the part before it takes `share` of the room that both have. */
  ResizedPanes: { path: Schema.Array(Schema.Int), index: Schema.Int, share: Schema.Finite },
  /** The edge was let go. */
  FinishedResizing: {},
  ClickedOpenInEditor: { path: Schema.String },
  SucceededOpenInEditor: {},
  FailedOpenInEditor: { message: Schema.String },
  ClickedOpenInTerminal: { path: Schema.String },
  SucceededOpenInTerminal: {},
  FailedOpenInTerminal: { message: Schema.String },
  ClickedCopyWorktreePath: { path: Schema.String },
  SucceededCopyWorktreePath: { path: Schema.String },
  FailedCopyWorktreePath: { message: Schema.String },
  /** A file of the worktree at `path` is to be shown in its tab, at `lines` of it if any are meant. */
  OpenedFile: { path: Schema.String, file: Schema.String, lines: Schema.NullOr(LineRange) },
  /** The worktree's changes are to be shown at those of the thread's turn, or at a file of them. */
  OpenedChanges: { path: Schema.String, threadId: Schema.String, ...TurnPlace.fields },
  /** Another folder is to be shown in the list of the worktree's files. */
  EnteredFolder: { path: Schema.String, folder: Schema.String },
  /** The list is to show the file, in its folder. */
  ShownFileInList: { path: Schema.String, file: Schema.String },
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
  /** One that a message or a project names, in whatever worktree it is. */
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
  /** On what one of the worktree's tools shows: a diff, a terminal, or the output of a run command. */
  CommentedInTool: { path: Schema.String, comment: PassageComment },
  StartedNewThread: {
    tabId: Schema.String,
    threadId: Schema.String,
    path: Schema.String,
    draftLeft: Schema.Boolean,
  },
  /** The composer says itself why. */
  FailedStartGitAction: { tabId: Schema.String },
  ToggledTerminal: {},
  PickedRun: { path: Schema.String, runId: Schema.String },
  ClickedStartRun: { path: Schema.String, runId: Schema.String },
  SucceededStartRun: {},
  ClickedStopRun: { path: Schema.String, terminalId: Schema.String },
  SucceededStopRun: {},
  FailedRun: { message: Schema.String },
  FailedCloseTerminal: { path: Schema.String, tab: TerminalTab, message: Schema.String },
  SucceededCloseTerminal: {},
  DismissedSidebarError: {},
  /** The workspace is there for the first time since the app started. */
  LoadedWorkspace: {},
  FocusedWindow: {},
  ChangedWindowInFront: { inFront: Schema.Boolean },
  ChangedWindowVisible: { visible: Schema.Boolean },
  SuspendedHiddenWindow: {},
  /** The user has a thread before them of which they had not seen the last turn end. */
  SawUnreadThread: { threadId: Schema.String },
  SucceededMarkThreadRead: {},
  FailedMarkThreadRead: {},
});
export type AppMessage = typeof AppMessage.Type;
