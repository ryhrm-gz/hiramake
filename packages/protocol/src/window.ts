/**
 * What the page and the app's window tell each other. The window's frame is native: the sidebar, and the tabs, the
 * branch's menu and the buttons in its toolbar. The page has the state of all of it. It shows a part by its state, and
 * gets back what the user does with it as an action of that part.
 *
 * The app has the same in Swift (`WindowParts.swift`), and `test/window.test.ts` in `apps/macos` holds both to one file.
 */
import { Schema } from "effect";
import { UiSchema } from "effect/ui";
import { ProviderKind, WorktreeSetupStatus } from "./index";

/** The project's folder itself (`isRoot`) or a worktree of it. */
export const SidebarWorktreeItem = Schema.Struct({
  path: Schema.String,
  label: Schema.String,
  branch: Schema.NullOr(Schema.String),
  /** Its branch has no name of its own yet, so `label` only stands in for one. */
  unnamed: Schema.Boolean,
  isRoot: Schema.Boolean,
  runningCount: Schema.Int,
  approvalCount: Schema.Int,
  setupStatus: Schema.NullOr(WorktreeSetupStatus),
  deleting: Schema.Boolean,
});
export type SidebarWorktreeItem = typeof SidebarWorktreeItem.Type;

export const SidebarProjectItem = Schema.Struct({
  cwd: Schema.String,
  name: Schema.String,
  /** Tells it from another of the same name. */
  disambiguator: Schema.NullOr(Schema.String),
  collapsed: Schema.Boolean,
  creating: Schema.Boolean,
  approvalCount: Schema.Int,
  worktrees: Schema.Array(SidebarWorktreeItem),
});
export type SidebarProjectItem = typeof SidebarProjectItem.Type;

export const SidebarState = Schema.Struct({
  connected: Schema.Boolean,
  projects: Schema.Array(SidebarProjectItem),
  activePath: Schema.NullOr(Schema.String),
  /** Why the last thing asked of the app could not be done, until the user has read it. */
  error: Schema.NullOr(Schema.String),
  addingProject: Schema.Boolean,
  removingProject: Schema.Boolean,
  confirmingRemoval: Schema.Boolean,
});
export type SidebarState = typeof SidebarState.Type;

export const SidebarAction = UiSchema.TaggedEnum({
  ClickedAddProject: {},
  DismissedError: {},
  ToggledProject: { cwd: Schema.String, open: Schema.Boolean },
  ClickedCreateWorktree: { projectCwd: Schema.String },
  ClickedRemoveProject: { cwd: Schema.String },
  SelectedWorktree: { path: Schema.String },
  ClickedRemoveWorktree: { path: Schema.String },
});
export type SidebarAction = typeof SidebarAction.Type;

/** What git says of a worktree in the sidebar. Not part of `SidebarState`, as each worktree's is read on its own. */
export const WorktreeGitState = Schema.Struct({
  path: Schema.String,
  changedFiles: Schema.Int,
  ahead: Schema.Int,
  behind: Schema.Int,
  /** Whether it is on the project's primary branch. */
  isPrimary: Schema.Boolean,
});
export type WorktreeGitState = typeof WorktreeGitState.Type;

/** The tab of one terminal, which has the same id (`terminalId`). There can be many. */
export const TerminalTab = Schema.TemplateLiteral(["terminal-", Schema.Int]);
export type TerminalTab = typeof TerminalTab.Type;

/** What the side panel shows of a worktree. */
export const SidePanelTab = Schema.Union([Schema.Literals(["changes", "files", "history"]), TerminalTab]);
export type SidePanelTab = typeof SidePanelTab.Type;

/** The tabs open in a worktree's side panel. Only without any is none of them active. */
export const SidePanelTabs = Schema.Struct({
  items: Schema.Array(SidePanelTab),
  active: Schema.NullOr(SidePanelTab),
});
export type SidePanelTabs = typeof SidePanelTabs.Type;

export const WorktreeTabItem = Schema.Struct({
  key: Schema.String,
  title: Schema.String,
  /** The provider whose logo the tab shows before its title. */
  provider: Schema.NullOr(ProviderKind),
  running: Schema.Boolean,
  approvals: Schema.Int,
});
export type WorktreeTabItem = typeof WorktreeTabItem.Type;

/** The tabs of the shown worktree. */
export const TabBarState = Schema.Struct({
  path: Schema.String,
  activeKey: Schema.NullOr(Schema.String),
  tabs: Schema.Array(WorktreeTabItem),
  /** The side panel's tabs while it is full, which stand after the threads'. `front`: one of them is the one shown. */
  panel: Schema.NullOr(Schema.Struct({ tabs: SidePanelTabs, front: Schema.Boolean })),
});
export type TabBarState = typeof TabBarState.Type;

export const TabBarAction = UiSchema.TaggedEnum({
  SelectedTab: { key: Schema.String },
  /** `to` is the tab's index once it has moved. */
  MovedTab: { key: Schema.String, to: Schema.Int },
  ClosedTab: { key: Schema.String },
  ClickedNewTab: {},
  ClickedNewTerminal: {},
  /** `null` is the launcher, here and in `ClosedPanelTab`. */
  SelectedPanelTab: { tab: Schema.NullOr(SidePanelTab) },
  ClosedPanelTab: { tab: Schema.NullOr(SidePanelTab) },
});
export type TabBarAction = typeof TabBarAction.Type;

export const BranchMenuItem = Schema.Struct({
  value: Schema.String,
  label: Schema.String,
  /** How much it takes, why it can't be picked, or that it is being done. */
  note: Schema.NullOr(Schema.String),
  disabled: Schema.Boolean,
});
export type BranchMenuItem = typeof BranchMenuItem.Type;

export const BranchMenuState = Schema.Struct({
  /** The uncommitted lines; null until git's status is read, or when it can't be. */
  lines: Schema.NullOr(Schema.Struct({ files: Schema.Int, additions: Schema.Int, deletions: Schema.Int })),
  /** The git operation on its way. */
  running: Schema.NullOr(Schema.String),
  /** Commits to push or to take in while something else is next, as `↑1`. */
  counts: Schema.Array(Schema.String),
  /** The next thing to do, by the item that does it. */
  next: Schema.NullOr(Schema.Struct({ value: Schema.String, label: Schema.String, conflict: Schema.Boolean })),
  git: Schema.Array(BranchMenuItem),
  others: Schema.Array(BranchMenuItem),
});
export type BranchMenuState = typeof BranchMenuState.Type;

export const BranchMenuAction = UiSchema.TaggedEnum({ PickedItem: { value: Schema.String } });
export type BranchMenuAction = typeof BranchMenuAction.Type;

/** The side panel beside the chat, which the page slides in and out: `open` tells where it is going. */
export const SidePanelState = Schema.Struct({
  open: Schema.Boolean,
  /** The width asked for. The window may have no room for it. */
  width: Schema.Int,
  /** Its edge is being dragged, so `width` follows the pointer. */
  resizing: Schema.Boolean,
  tabs: SidePanelTabs,
});
export type SidePanelState = typeof SidePanelState.Type;

export const SidePanelAction = UiSchema.TaggedEnum({
  ClickedNewTerminal: {},
  SelectedTab: { tab: Schema.NullOr(SidePanelTab) },
  ClosedTab: { tab: Schema.NullOr(SidePanelTab) },
});
export type SidePanelAction = typeof SidePanelAction.Type;

/** The buttons at the end of the toolbar. */
export const PanelButtonsState = Schema.Struct({
  open: Schema.Boolean,
  full: Schema.Boolean,
  /** Whether a terminal runs in the worktree. */
  terminalRunning: Schema.Boolean,
});
export type PanelButtonsState = typeof PanelButtonsState.Type;

export const PanelButtonsAction = UiSchema.TaggedEnum({ Toggled: {}, ToggledFull: {} });
export type PanelButtonsAction = typeof PanelButtonsAction.Type;

/** The state of each part, by the name the page and the app know it by. */
export const WindowParts = {
  Sidebar: SidebarState,
  WorktreeGit: WorktreeGitState,
  TabBar: TabBarState,
  BranchMenu: BranchMenuState,
  SidePanel: SidePanelState,
  PanelButtons: PanelButtonsState,
} as const;

/** What the user can do with a part. `WorktreeGit` only shows. */
export const WindowActions = {
  Sidebar: SidebarAction,
  TabBar: TabBarAction,
  BranchMenu: BranchMenuAction,
  SidePanel: SidePanelAction,
  PanelButtons: PanelButtonsAction,
} as const;

/** The page's room at its left, under the sidebar: what `RESERVED_WIDTH` in the page counts on. */
export const MAX_SIDEBAR_WIDTH = 320;
/** The narrowest the side panel and the chat beside it get. */
export const MIN_PANE_WIDTH = 340;
