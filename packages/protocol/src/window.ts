/**
 * What the page and the app's window tell each other. The window's frame is native: the sidebar, the tabs of each pane
 * and the buttons in its toolbar. So are the composers, which the app lays over the page, the popovers with the prompt of a git
 * action and with the form for a comment, the dialog for a new project, and the menus of the page's buttons. The page has
 * the state of all of it. It shows a part by its state, and gets back what the user does with it as an action of that
 * part.
 *
 * The app has the same in Swift (`WindowParts.swift`, `ComposerParts.swift`, `PageBridge.swift` in `packages/swift`),
 * and `packages/swift/test/window.test.ts` holds both to one file.
 */
import { Schema } from "effect";
import { UiSchema } from "effect/ui";
import {
  Attachment,
  ContextUsage,
  FoundThread,
  ProjectRole,
  ProjectThreadStatus,
  ProviderKind,
  RepositoryIcon,
  RunName,
  TerminalStatus,
  UsageLine,
  WorktreeSetupStatus,
} from "./index";

/** The repository's folder itself (`isRoot`), which is its main worktree, or another worktree of it. */
const SidebarWorktreeItem = Schema.Struct({
  path: Schema.String,
  label: Schema.String,
  /** Neither it nor its branch has a name of its own yet, so `label` only stands in for one. */
  unnamed: Schema.Boolean,
  /** A model is making a name to take the place of `label`. */
  naming: Schema.Boolean,
  isRoot: Schema.Boolean,
  /** The threads at work, also those that only wait for one they handed work to. */
  runningCount: Schema.Int,
  approvalCount: Schema.Int,
  /** The threads whose last turn ended without the user having seen it. */
  unreadCount: Schema.Int,
  /** Those of the unread whose turn failed. */
  failedCount: Schema.Int,
  /** Threads were stopped before the user's plan is used up; null while none is. */
  stopped: Schema.NullOr(
    Schema.Struct({
      /** When the first of them goes on by itself; null if none does, or that is not known. */
      resumesAt: Schema.NullOr(Schema.String),
    }),
  ),
  /** Whether the repository has a setup to run in it. */
  hasSetup: Schema.Boolean,
  setupStatus: Schema.NullOr(WorktreeSetupStatus),
  deleting: Schema.Boolean,
  /** How the thread stands that has it in a project. Null for a worktree of the user's own. */
  projectStatus: Schema.NullOr(ProjectThreadStatus),
});

export const SidebarRepositoryItem = Schema.Struct({
  cwd: Schema.String,
  name: Schema.String,
  /** Tells it from another of the same name. */
  disambiguator: Schema.NullOr(Schema.String),
  icon: RepositoryIcon,
  collapsed: Schema.Boolean,
  creating: Schema.Boolean,
  runningCount: Schema.Int,
  approvalCount: Schema.Int,
  unreadCount: Schema.Int,
  failedCount: Schema.Int,
  worktrees: Schema.Array(SidebarWorktreeItem),
});
export type SidebarRepositoryItem = typeof SidebarRepositoryItem.Type;

/** A project, whose row opens the thread of its lead. The worktrees of its other threads are with their repositories. */
export const SidebarProjectItem = Schema.Struct({
  projectId: Schema.String,
  /** The folder of its lead, by which it is picked as a worktree is by its own. */
  path: Schema.String,
  name: Schema.String,
  /** The user has it paused, or it is for the plan's usage. */
  paused: Schema.Boolean,
  deleting: Schema.Boolean,
  /** The threads at work, the lead among them. */
  runningCount: Schema.Int,
  /** What the lead asks for, and the threads that wait for the user. */
  approvalCount: Schema.Int,
  /** These are of the lead alone. */
  unreadCount: Schema.Int,
  failedCount: Schema.Int,
});
export type SidebarProjectItem = typeof SidebarProjectItem.Type;

/** One thread in the sidebar's flat/grouped thread views, across every repository and worktree. */
export const SidebarThreadItem = Schema.Struct({
  threadId: Schema.String,
  title: Schema.String,
  /** A model is making a title to take the place of this one. */
  naming: Schema.Boolean,
  repositoryCwd: Schema.String,
  repositoryName: Schema.String,
  /** The worktree's folder, or the repository's folder if its worktree was removed. */
  worktreePath: Schema.String,
  worktreeLabel: Schema.String,
  /** The project it works for, when it is a member thread. */
  projectName: Schema.NullOr(Schema.String),
  projectStatus: Schema.NullOr(ProjectThreadStatus),
  provider: ProviderKind,
  running: Schema.Boolean,
  approvalCount: Schema.Int,
  unread: Schema.Boolean,
  failed: Schema.Boolean,
  stopped: Schema.NullOr(
    Schema.Struct({
      resumesAt: Schema.NullOr(Schema.String),
    }),
  ),
  /** ISO timestamp of when the thread was last active. */
  lastActiveAt: Schema.String,
  /** True when its worktree was removed since. */
  archived: Schema.Boolean,
});
export type SidebarThreadItem = typeof SidebarThreadItem.Type;

export const SidebarState = Schema.Struct({
  connected: Schema.Boolean,
  projects: Schema.Array(SidebarProjectItem),
  repositories: Schema.Array(SidebarRepositoryItem),
  threads: Schema.Array(SidebarThreadItem),
  activePath: Schema.NullOr(Schema.String),
  activeThreadId: Schema.NullOr(Schema.String),
  /** The standalone "New Thread" composer view is shown. */
  isNewThread: Schema.Boolean,
  /** Why the last thing asked of the app could not be done, until the user has read it. */
  error: Schema.NullOr(Schema.String),
  addingRepository: Schema.Boolean,
  removingRepository: Schema.Boolean,
  confirmingRemoval: Schema.Boolean,
});
export type SidebarState = typeof SidebarState.Type;

export const SidebarAction = UiSchema.TaggedEnum({
  /** Opens the standalone new-thread composer, where the user picks a repository and worktree. */
  ClickedNewThread: {},
  /** Makes a new folder for it. */
  ClickedCreateRepository: {},
  ClickedAddExistingRepository: {},
  DismissedError: {},
  ToggledRepository: { cwd: Schema.String, open: Schema.Boolean },
  ClickedCreateWorktree: { repositoryCwd: Schema.String },
  /** A blank name is the folder's. */
  RenamedRepository: { cwd: Schema.String, name: Schema.String },
  ClickedRemoveRepository: { cwd: Schema.String },
  PickedRepositoryIcon: { cwd: Schema.String, icon: RepositoryIcon },
  ClickedCreateProject: {},
  RenamedProject: { projectId: Schema.String, name: Schema.String },
  ClickedPauseProject: { projectId: Schema.String },
  ClickedResumeProject: { projectId: Schema.String },
  ClickedDeleteProject: { projectId: Schema.String },
  /** Or a project, by the folder of its lead. */
  SelectedWorktree: { path: Schema.String },
  /** Opens the thread directly in its worktree. */
  SelectedThread: { threadId: Schema.String },
  ClickedRemoveWorktree: { path: Schema.String },
  ClickedOpenInEditor: { path: Schema.String },
  ClickedOpenInTerminal: { path: Schema.String },
  ClickedCopyPath: { path: Schema.String },
  ClickedRunSetup: { path: Schema.String },
});
export type SidebarAction = typeof SidebarAction.Type;

/**
 * How far the work in a worktree has come, if that is for the user to act on. `conflicts`: with the base branch, or left
 * by a merge. `changesRequested`: by a reviewer. `mergeable`: the pull request only has to be merged. `removable`: it is
 * merged and has all there is in the worktree.
 */
export const WorktreeStanding = Schema.Literals(["conflicts", "changesRequested", "mergeable", "removable"]);
export type WorktreeStanding = typeof WorktreeStanding.Type;

/** What git and GitHub say of a worktree in the sidebar. Not part of `SidebarState`, as each worktree's is read on its own. */
export const WorktreeGitState = Schema.Struct({
  path: Schema.String,
  changedFiles: Schema.Int,
  ahead: Schema.Int,
  behind: Schema.Int,
  standing: Schema.NullOr(WorktreeStanding),
  /** That of its branch. */
  pullRequest: Schema.NullOr(
    Schema.Struct({
      number: Schema.Int,
      state: Schema.Literals(["open", "draft", "merged"]),
      /** Only while it can still be merged. */
      checksFailed: Schema.Boolean,
    }),
  ),
});
export type WorktreeGitState = typeof WorktreeGitState.Type;

/** The run commands that run in a worktree in the sidebar, by what they are called. Not there while none does. */
export const WorktreeRunsState = Schema.Struct({ path: Schema.String, names: Schema.Array(Schema.String) });
export type WorktreeRunsState = typeof WorktreeRunsState.Type;

/** The tab of one terminal, which has the same id (`terminalId`). There can be many. */
export const TerminalTab = Schema.TemplateLiteral(["terminal-", Schema.Int]);
export type TerminalTab = typeof TerminalTab.Type;

/** The tab of one file: its path in the worktree, with `/` between its parts. There can be many. */
export const FileTab = Schema.TemplateLiteral(["file:", Schema.String]);
export type FileTab = typeof FileTab.Type;

/**
 * What a tab shows of a worktree, where it is not a thread: its changes, pull request, files, past threads, the output
 * of the repository's run commands (`run`), a terminal, or one of its files. Of a project it shows its threads, its
 * memos or its settings. It is also the tab's key.
 */
export const ToolTab = Schema.Union([
  Schema.Literals([
    "changes",
    "pullRequest",
    "files",
    "history",
    "run",
    "projectThreads",
    "projectMemos",
    "projectSettings",
  ]),
  TerminalTab,
  FileTab,
]);
export type ToolTab = typeof ToolTab.Type;

/** What the user can open in a tab of a worktree with its "+", beside the threads. A terminal is a new one each time. */
export const WorktreeToolKind = Schema.Literals(["changes", "pullRequest", "files", "history", "run", "terminal"]);
/** What there is of a project in its place. The only thread there is its lead's. */
export const ProjectToolKind = Schema.Literals(["projectThreads", "projectMemos", "projectSettings"]);
export const ToolKind = Schema.Literals([...WorktreeToolKind.literals, ...ProjectToolKind.literals]);
export type ToolKind = typeof ToolKind.Type;

/** What a file is by its name, by which its icon is picked. `text` is prose, and any that is not known. */
export const FileKind = Schema.Literals(["code", "data", "image", "lock", "settings", "text"]);
export type FileKind = typeof FileKind.Type;

export const PaneTabItem = Schema.Struct({
  key: Schema.String,
  title: Schema.String,
  /** A model is making a title to take the place of this one. */
  naming: Schema.Boolean,
  /** What it shows of the worktree, by which the app picks its icon. Null for a thread, and a composer that starts one. */
  tool: Schema.NullOr(ToolTab),
  /** What kind of file it shows, if it is the tab of one. */
  file: Schema.NullOr(FileKind),
  /** The provider whose logo a thread's tab shows before its title. */
  provider: Schema.NullOr(ProviderKind),
  running: Schema.Boolean,
  approvals: Schema.Int,
  /** Its last turn ended without the user having seen it. */
  unread: Schema.Boolean,
  /** Its last turn failed. */
  failed: Schema.Boolean,
});
export type PaneTabItem = typeof PaneTabItem.Type;

/**
 * One of the panes that the shown worktree's tabs are in, by its id. They lie side by side and one above the other, and
 * the page tells where each is (`PanePlace`).
 */
export const PaneState = Schema.Struct({
  /** The worktree's folder, or the project's. */
  path: Schema.String,
  /** It is of a project: its thread can't be closed, there is no other, and what else can be opened is the project's. */
  project: Schema.Boolean,
  activeKey: Schema.NullOr(Schema.String),
  tabs: Schema.Array(PaneTabItem),
  /** The user is in this one: what is not said of a pane, as a shortcut, is for it. */
  focused: Schema.Boolean,
  /** It begins at the page's top, so its tabs are in the toolbar. Those of any other are drawn at its own top. */
  top: Schema.Boolean,
  /** The worktree has no other. */
  alone: Schema.Boolean,
});
export type PaneState = typeof PaneState.Type;

/** A side of a pane, where a tab that is dropped there gets a pane of its own. */
export const PaneSide = Schema.Literals(["left", "right", "top", "bottom"]);
export type PaneSide = typeof PaneSide.Type;

export const PaneAction = UiSchema.TaggedEnum({
  /** The user goes on in it, in what the app draws of it: the page knows of its own part. */
  Focused: {},
  SelectedTab: { key: Schema.String },
  /** `to` is the tab's index among the pane's once it has moved. */
  MovedTab: { key: Schema.String, to: Schema.Int },
  /** A tab of any pane was dropped on this one: at a `side` of it, or among its tabs (`null`). */
  DroppedTab: { key: Schema.String, side: Schema.NullOr(PaneSide) },
  ClosedTab: { key: Schema.String },
  ClickedNewThread: {},
  /** A composer takes the place of the thread that is shown. */
  ClickedReplaceThread: {},
  PickedTool: { kind: ToolKind },
});
export type PaneAction = typeof PaneAction.Type;

export const GitButtonItem = Schema.Struct({
  value: Schema.String,
  label: Schema.String,
  /** How much it takes, as `↑1`. */
  note: Schema.NullOr(Schema.String),
});
export type GitButtonItem = typeof GitButtonItem.Type;

/** What git can do in the shown worktree. There is none while it can do nothing. */
export const GitButtonState = Schema.Struct({
  /** What a press does, or what is being done while `running`. */
  main: GitButtonItem,
  running: Schema.Boolean,
  /** What else can be picked now. */
  others: Schema.Array(GitButtonItem),
});
export type GitButtonState = typeof GitButtonState.Type;

export const GitButtonAction = UiSchema.TaggedEnum({ PickedItem: { value: Schema.String } });
export type GitButtonAction = typeof GitButtonAction.Type;

/** The buttons at the end of the toolbar. */
export const ToolbarButtonsState = Schema.Struct({
  /** The repository's run commands, and any other that still runs in the worktree. */
  runs: Schema.Array(Schema.Struct({ ...RunName.fields, running: Schema.Boolean })),
});
export type ToolbarButtonsState = typeof ToolbarButtonsState.Type;

export const ToolbarButtonsAction = UiSchema.TaggedEnum({
  /** By its shortcut or the menu: there is no button for it. */
  ToggledTerminal: {},
  /** Starts one of the run commands, or stops it. */
  ToggledRun: { runId: Schema.String },
});
export type ToolbarButtonsAction = typeof ToolbarButtonsAction.Type;

/** A message that is being written. */
export const ComposerDraft = Schema.Struct({
  text: Schema.String,
  /**
   * The last of the app's edits that `text` has. The app shows what is typed at once, and takes a `text` from here only
   * if it has them all: an older one is on its way back from the page.
   */
  edit: Schema.Int,
  /** The passages that were commented on, as `formatQuote` has them in `text`. The app draws each as a chip. */
  quotes: Schema.Array(Schema.String),
  /** How often the page has asked for the message to be sent. The app then does so, as with the send key. */
  submits: Schema.Int,
  attachments: Schema.Array(
    Schema.Struct({
      key: Schema.String,
      name: Schema.String,
      /** The server's copy, or null while the file is on its way there. */
      attachment: Schema.NullOr(Attachment),
    }),
  ),
});
export type ComposerDraft = typeof ComposerDraft.Type;

/** A model on offer. An empty `value` leaves it to the agent. */
export const ComposerModel = Schema.Struct({
  value: Schema.String,
  label: Schema.String,
  /** The name of the model that this one, a default, stands for now. */
  resolved: Schema.NullOr(Schema.String),
});
export type ComposerModel = typeof ComposerModel.Type;

export const ComposerAgent = Schema.Struct({ provider: ProviderKind, models: Schema.Array(ComposerModel) });
export type ComposerAgent = typeof ComposerAgent.Type;

/** A thread by its title, for a message that names it (`formatThreadMention`). */
export const ThreadName = Schema.Struct({ threadId: Schema.String, title: Schema.String, provider: ProviderKind });
export type ThreadName = typeof ThreadName.Type;

/** A terminal or a run command by its title, for a message that names it (`formatTerminalMention`). */
export const TerminalName = Schema.Struct({
  /** What the message calls it (`terminalNameOf`). */
  name: Schema.String,
  title: Schema.String,
  /** Whether the run command is still at work. Null for a terminal with a shell. */
  run: Schema.NullOr(TerminalStatus),
});
export type TerminalName = typeof TerminalName.Type;

/** The levels from the least to the most, after an empty one while the agent decides. */
export const ComposerEffort = Schema.Struct({
  value: Schema.String,
  options: Schema.Array(Schema.Struct({ value: Schema.String, label: Schema.String })),
});
export type ComposerEffort = typeof ComposerEffort.Type;

/** What becomes of a message sent while a turn runs: the turn takes it in, or it waits until that is over. */
export const FollowUp = Schema.Literals(["steer", "queue"]);
export type FollowUp = typeof FollowUp.Type;

/** Where a message is written. Its id is the tab's: the thread's, or that of the tab a thread is started in. */
export const ComposerState = Schema.Struct({
  /** `reply` follows up in a thread; `start` starts one, with a provider to pick. */
  variant: Schema.Literals(["reply", "start"]),
  /** What the thread is in its project; null for any other, and for a new one. */
  role: Schema.NullOr(ProjectRole),
  /** The folder whose files and skills are offered. */
  cwd: Schema.String,
  provider: ProviderKind,
  draft: ComposerDraft,
  /** The `value` of one of the provider's models. */
  model: Schema.String,
  /** The providers to pick a model of: a thread has only its own. */
  agents: Schema.Array(ComposerAgent),
  /** The models that a message can name (`ModelMention`), of every provider. */
  mentionable: Schema.Array(ComposerAgent),
  /** The threads that the draft names. The app asks the server for those to pick from. */
  threads: Schema.Array(ThreadName),
  /** The terminals of the folder that a message can name, and its run commands that were started. */
  terminals: Schema.Array(TerminalName),
  /** Null for a model without levels. */
  effort: Schema.NullOr(ComposerEffort),
  /** The model and the effort can't be changed now. */
  modelFixed: Schema.Boolean,
  /** What the thread takes of the agent's context; null for a new thread, and until the agent has told. */
  context: Schema.NullOr(ContextUsage),
  /** Where the thread is to stop before the user's plan is used up, which the app marks on what is left of that. */
  usageLines: Schema.Array(UsageLine),
  connected: Schema.Boolean,
  /** The message is on its way, and can't be changed. */
  sending: Schema.Boolean,
  /** When the running turn started, which can be interrupted; null while none runs. */
  turnStartedAt: Schema.NullOr(Schema.String),
  interrupting: Schema.Boolean,
});
export type ComposerState = typeof ComposerState.Type;

export const ComposerAction = UiSchema.TaggedEnum({
  Edited: { text: Schema.String, edit: Schema.Int },
  /** The app uploads the file, and tells how that ended by the same key. */
  AddedFile: { key: Schema.String, name: Schema.String },
  UploadedFile: { key: Schema.String, attachment: Attachment },
  FailedUpload: { key: Schema.String, message: Schema.String },
  /** Files that can't be sent, and were not added. */
  RejectedFiles: { message: Schema.String },
  RemovedFile: { key: Schema.String },
  PickedModel: { provider: ProviderKind, value: Schema.String },
  PickedEffort: { value: Schema.String },
  Submitted: { followUp: FollowUp },
  Interrupted: {},
  /** Has the agent compact the conversation now. */
  ClickedCompact: {},
});
export type ComposerAction = typeof ComposerAction.Type;

/** Where something of the page is, in the page's own pixels. */
export const PagePlace = Schema.Struct({
  x: Schema.Finite,
  y: Schema.Finite,
  width: Schema.Finite,
  height: Schema.Finite,
});
export type PagePlace = typeof PagePlace.Type;

/** Where the pane of the same id is: all of it, with the room at its top that its tabs are drawn in. */
export const PanePlace = PagePlace;
export type PanePlace = typeof PanePlace.Type;

/**
 * The room the page keeps for the composer of the same id, in its own pixels. The app says how high it has to be
 * (`--composer-height`), and lays the composer there.
 */
export const ComposerPlace = Schema.Struct({
  ...PagePlace.fields,
  /** The page shows something over all of it, such as an enlarged image. */
  covered: Schema.Boolean,
  /** The thread's pane that the room is in: an enlarged image of the message covers it, and files are dropped on it. */
  pane: PagePlace,
});
export type ComposerPlace = typeof ComposerPlace.Type;

/** The prompt of a git action in the timeline, which the app shows in a popover at the button that opened it. */
export const GitPromptState = Schema.Struct({ text: Schema.String, button: PagePlace });
export type GitPromptState = typeof GitPromptState.Type;

export const GitPromptAction = UiSchema.TaggedEnum({ Closed: {} });
export type GitPromptAction = typeof GitPromptAction.Type;

/** The form for a comment on a passage of the page, which the app shows in a popover at the passage's end. */
export const CommentFormState = Schema.Struct({
  passage: Schema.String,
  end: PagePlace,
  /** Nothing is in the composer yet. Else the comment can only be added to what is there. */
  canSend: Schema.Boolean,
});
export type CommentFormState = typeof CommentFormState.Type;

/** The page has nothing of a comment until it is submitted. */
export const CommentFormAction = UiSchema.TaggedEnum({
  Closed: {},
  /** `send`: at once. */
  Submitted: { comment: Schema.String, send: Schema.Boolean },
});
export type CommentFormAction = typeof CommentFormAction.Type;

/** The form for a new project, which the app shows in a dialog over the window for as long as the page has it. */
export const ProjectFormState = Schema.Struct({
  /** The app takes these two only as the dialog opens: from then on it has what is typed first. */
  name: Schema.String,
  goal: Schema.String,
  repositories: Schema.Array(
    Schema.Struct({
      repositoryId: Schema.String,
      name: Schema.String,
      /** Its folder, as it is shown. */
      folder: Schema.String,
      picked: Schema.Boolean,
    }),
  ),
  /** What the lead runs with, as in a composer. */
  provider: ProviderKind,
  model: Schema.String,
  agents: Schema.Array(ComposerAgent),
  effort: Schema.NullOr(ComposerEffort),
  connected: Schema.Boolean,
  /** The project is on its way, and nothing can be changed. */
  creating: Schema.Boolean,
  /** Why it could not be made. */
  error: Schema.NullOr(Schema.String),
});
export type ProjectFormState = typeof ProjectFormState.Type;

export const ProjectFormAction = UiSchema.TaggedEnum({
  Edited: { name: Schema.String, goal: Schema.String },
  ToggledRepository: { repositoryId: Schema.String, picked: Schema.Boolean },
  /** One that is not on the list yet, which is picked once it is. */
  ClickedAddRepository: {},
  PickedModel: { provider: ProviderKind, value: Schema.String },
  PickedEffort: { value: Schema.String },
  Submitted: {},
  /** What is filled in stays for the next time. */
  Closed: {},
});
export type ProjectFormAction = typeof ProjectFormAction.Type;

export const MenuItemIcon = Schema.Literals(["plus", "folder", "folderPlus", "gitBranch", "home"]);
export type MenuItemIcon = typeof MenuItemIcon.Type;

export const MenuItem = Schema.Struct({
  value: Schema.String,
  label: Schema.String,
  /** Shown in place of the label, with where it runs and whether it is at work. */
  thread: Schema.NullOr(FoundThread),
  icon: Schema.NullOr(MenuItemIcon),
  /** It has the check mark. */
  picked: Schema.Boolean,
  /** One that is not is only there to be read. */
  enabled: Schema.Boolean,
});
export type MenuItem = typeof MenuItem.Type;

/** What a menu of the page has in it. */
export const MenuContent = Schema.Struct({
  /** With a line between them. */
  groups: Schema.Array(Schema.Array(MenuItem)),
  /** Null for one as wide as its longest item asks for. */
  width: Schema.NullOr(Schema.Int),
  /** The side of the button it opens on, if there is room. */
  side: Schema.Literals(["top", "bottom"]),
});
export type MenuContent = typeof MenuContent.Type;

/** The open menu of a button in the page, which the app shows there. It stays where it opened. */
export const MenuState = Schema.Struct({ ...MenuContent.fields, button: PagePlace });
export type MenuState = typeof MenuState.Type;

/** Either closes it. */
export const MenuAction = UiSchema.TaggedEnum({ Closed: {}, Picked: { value: Schema.String } });
export type MenuAction = typeof MenuAction.Type;

/** What the page would lose if it were gone now: no draft is kept for the next start. */
export const DraftsState = Schema.Struct({
  /** Something is in the composer of a tab, also of one that is not shown. */
  written: Schema.Boolean,
});
export type DraftsState = typeof DraftsState.Type;

/** The state of each part, by the name the page and the app know it by. */
export const WindowParts = {
  Sidebar: SidebarState,
  WorktreeGit: WorktreeGitState,
  WorktreeRuns: WorktreeRunsState,
  Pane: PaneState,
  PanePlace,
  GitButton: GitButtonState,
  ToolbarButtons: ToolbarButtonsState,
  Composer: ComposerState,
  ComposerPlace,
  GitPrompt: GitPromptState,
  CommentForm: CommentFormState,
  ProjectForm: ProjectFormState,
  Menu: MenuState,
  Drafts: DraftsState,
} as const;

/** What the user can do with a part. `WorktreeGit`, `WorktreeRuns`, `PanePlace`, `ComposerPlace` and `Drafts` only tell. */
export const WindowActions = {
  Sidebar: SidebarAction,
  Pane: PaneAction,
  GitButton: GitButtonAction,
  ToolbarButtons: ToolbarButtonsAction,
  Composer: ComposerAction,
  GitPrompt: GitPromptAction,
  CommentForm: CommentFormAction,
  ProjectForm: ProjectFormAction,
  Menu: MenuAction,
} as const;

/**
 * The WKWebView bridge contract between the page (`apps/web`) and the native apps (`PageBridge.swift` in
 * `packages/swift`). `packages/swift/test/window.test.ts` checks that Swift uses the same names.
 */
export const WindowBridge = {
  /** CustomEvent dispatched on `window` for native → page actions. */
  actionEvent: "hiramake-window-action",
  /** `window.webkit.messageHandlers` names for page → native messages. */
  handlers: {
    frame: "frame",
    keyboard: "keyboard",
  },
  /** `document.documentElement.dataset` keys set by the native app. */
  dataset: {
    device: "device",
    language: "language",
    inFront: "inFront",
    windowVisible: "windowVisible",
    openThread: "openThread",
    openPullRequest: "openPullRequest",
  },
  /** Value of `dataset.device` when hosted in the iOS app. */
  phoneDevice: "phone",
  /** CSS custom properties on `document.documentElement` for native overlays and chrome. */
  cssVars: {
    composerHeight: "--composer-height",
    usageWidth: "--usage-width",
    sidebarWidth: "--sidebar-width",
    sidebarDuration: "--sidebar-duration",
    toolbarHeight: "--toolbar-height",
  },
} as const;
