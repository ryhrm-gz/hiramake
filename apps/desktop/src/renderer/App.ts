import * as stylex from "@stylexjs/stylex"
import { Cause, Layer, Option, Schema } from "effect"
import { AsyncResult } from "effect/reactivity"
import { Command, Component, UiSchema } from "effect/ui"
import { Html, HtmlSubscription } from "effect/ui/html"
import { normalizeCwd } from "@ade/protocol"
import { AdeClient } from "./AdeClient"
import { AdeEvents } from "./AdeEvents"
import {
  AddProject,
  CommandError,
  ConfirmRemoveWorktree,
  CopyText,
  CreateWorktree,
  OpenInEditor,
  OpenInTerminal,
  PickDirectory,
  RemoveProject,
  RemoveWorktree,
} from "./Commands"
import { GitDiffPanelNoDeps } from "./GitDiffPanel"
import { RefreshAllWorktreeGit, RefreshWorktreeGit, WorktreeGitDiff, WorktreeGitStatus } from "./GitQueries"
import { LiveWorkspace } from "./LiveWorkspace"
import { NewThreadPanel } from "./NewThreadPanel"
import { ProviderModels } from "./ProviderQueries"
import { SettingsPanel } from "./SettingsPanel"
import { badgeToneStyle, sharedStyles } from "./sharedStyles"
import {
  DEFAULT_TERMINAL_HEIGHT,
  MAX_TERMINAL_HEIGHT,
  MIN_TERMINAL_HEIGHT,
  TerminalPanelNoDeps,
} from "./TerminalPanel"
import { CloseTerminal, CreateTerminal, RefreshWorktreeTerminals, WorktreeTerminals } from "./TerminalQueries"
import { ThreadPanel } from "./ThreadPanel"
import { colors, fonts } from "./tokens.stylex"
import { WorktreeGitBadgeNoDeps } from "./WorktreeGitBadge"
import {
  archivedWorktreeOf,
  basenameOf,
  catalogForProvider,
  findWorktree,
  historyForWorktree,
  isThreadArchived,
  isThreadVisible,
  orderedProjects,
  orderedVisibleThreads,
  projectDisambiguator,
  projectPendingApprovalCount,
  providerLabel,
  threadsForProject,
  threadsForWorktree,
  threadTitle,
  type WorkspaceState,
  type WorktreeEntry,
  worktreeLabel,
  worktreesForProject,
} from "./WorkspaceState"

const styles = stylex.create({
  shell: {
    display: "flex",
    height: "100%",
    overflow: "hidden",
    backgroundColor: colors.bgApp,
    color: colors.textPrimary,
    fontFamily: fonts.sans,
    fontSize: 14,
    lineHeight: 1.5,
  },
  sidebar: {
    width: 290,
    flexShrink: 0,
    display: "flex",
    flexDirection: "column",
    backgroundColor: colors.bgSidebar,
    borderRightWidth: 1,
    borderRightStyle: "solid",
    borderRightColor: colors.border,
    overflow: "hidden",
  },
  sidebarHeader: {
    display: "flex",
    alignItems: "center",
    justifyContent: "space-between",
    paddingBlock: 14,
    paddingInline: 16,
    borderBottomWidth: 1,
    borderBottomStyle: "solid",
    borderBottomColor: colors.border,
  },
  brand: {
    margin: 0,
    fontSize: 16,
    fontWeight: 700,
    letterSpacing: "0.02em",
  },
  connBadge: {
    fontSize: 11,
    fontWeight: 600,
    paddingBlock: 2,
    paddingInline: 8,
    borderRadius: 999,
    borderWidth: 1,
    borderStyle: "solid",
    borderColor: "transparent",
  },
  connConnected: {
    color: colors.success,
    backgroundColor: colors.successBg,
    borderColor: colors.successBorder,
  },
  connConnecting: {
    color: colors.warning,
    backgroundColor: colors.warningBg,
    borderColor: colors.warningBorder,
  },
  connOffline: {
    color: colors.danger,
    backgroundColor: colors.dangerBg,
    borderColor: colors.dangerBorder,
  },
  projectsBar: {
    display: "flex",
    alignItems: "center",
    justifyContent: "space-between",
    gap: 8,
    paddingBlock: 10,
    paddingInline: 14,
    borderBottomWidth: 1,
    borderBottomStyle: "solid",
    borderBottomColor: colors.border,
  },
  projectsTitle: {
    fontSize: 11,
    fontWeight: 700,
    textTransform: "uppercase",
    letterSpacing: "0.05em",
    color: colors.textSecondary,
  },
  addProjectBtn: {
    paddingBlock: 4,
    paddingInline: 10,
    fontSize: 12,
  },
  sidebarAlert: {
    marginTop: 8,
    marginInline: 8,
    marginBottom: 0,
    paddingBlock: 6,
    paddingInline: 10,
    borderRadius: 6,
    backgroundColor: colors.dangerBgSoft,
    borderWidth: 1,
    borderStyle: "solid",
    borderColor: colors.dangerBorderStrong,
    color: colors.dangerText,
    fontSize: 12,
    display: "flex",
    alignItems: "center",
    justifyContent: "space-between",
    gap: 8,
  },
  btnClose: {
    backgroundColor: "transparent",
    borderWidth: 0,
    borderStyle: "none",
    color: "inherit",
    fontSize: 14,
    lineHeight: 1,
    cursor: "pointer",
    paddingBlock: 0,
    paddingInline: 4,
  },
  projectTree: {
    flex: 1,
    overflowY: "auto",
    padding: 8,
    display: "flex",
    flexDirection: "column",
    gap: 8,
  },
  treeEmpty: {
    marginBlock: 12,
    marginInline: 8,
    fontSize: 12,
    color: colors.textMuted,
  },
  projectGroup: {
    display: "flex",
    flexDirection: "column",
    gap: 2,
  },
  projectRow: {
    display: "flex",
    alignItems: "center",
    gap: 4,
  },
  projectToggleBtn: {
    flex: 1,
    minWidth: 0,
    textAlign: "left",
    backgroundColor: { default: "transparent", ":hover": colors.bgSurface },
    color: colors.textPrimary,
    borderWidth: 1,
    borderStyle: "solid",
    borderColor: "transparent",
    borderRadius: 6,
    paddingBlock: 6,
    paddingInline: 8,
    cursor: "pointer",
    display: "flex",
    alignItems: "center",
    gap: 6,
    outlineWidth: { default: null, ":focus-visible": 2 },
    outlineStyle: { default: null, ":focus-visible": "solid" },
    outlineColor: { default: null, ":focus-visible": colors.borderFocus },
    outlineOffset: { default: null, ":focus-visible": 1 },
  },
  projectChevron: {
    flexShrink: 0,
    width: 12,
    fontSize: 11,
    color: colors.textMuted,
  },
  projectLabelGroup: {
    flex: 1,
    minWidth: 0,
    display: "flex",
    flexDirection: "column",
  },
  projectName: {
    fontWeight: 600,
    fontSize: 13,
    overflow: "hidden",
    textOverflow: "ellipsis",
    whiteSpace: "nowrap",
  },
  projectPathHint: {
    fontSize: 10,
    color: colors.textMuted,
    overflow: "hidden",
    textOverflow: "ellipsis",
    whiteSpace: "nowrap",
  },
  projectActions: {
    display: "flex",
    alignItems: "center",
    gap: 2,
    flexShrink: 0,
  },
  iconBtn: {
    width: 24,
    height: 24,
    padding: 0,
    display: "inline-flex",
    alignItems: "center",
    justifyContent: "center",
    borderRadius: 6,
    borderWidth: 1,
    borderStyle: "solid",
    borderColor: "transparent",
    backgroundColor: { default: "transparent", ":hover:enabled": colors.bgSurface },
    color: colors.textSecondary,
    fontFamily: "inherit",
    fontSize: 14,
    lineHeight: 1,
    cursor: { default: "pointer", ":disabled": "not-allowed" },
    opacity: { default: null, ":disabled": 0.45 },
    outlineWidth: { default: null, ":focus-visible": 2 },
    outlineStyle: { default: null, ":focus-visible": "solid" },
    outlineColor: { default: null, ":focus-visible": colors.borderFocus },
    outlineOffset: { default: null, ":focus-visible": 1 },
  },
  iconBtnActive: {
    backgroundColor: colors.bgSurface,
    borderColor: colors.borderFocus,
    color: colors.textPrimary,
  },
  worktreeList: {
    display: "flex",
    flexDirection: "column",
    gap: 2,
    paddingLeft: 18,
  },
  worktreeRow: {
    display: "flex",
    alignItems: "center",
    gap: 2,
  },
  worktreeDeleteBtn: {
    flexShrink: 0,
    opacity: {
      default: 0,
      [stylex.when.ancestor(":hover")]: 1,
      ":focus-visible": 1,
      ":disabled": 0.45,
    },
  },
  worktreeItem: {
    flex: 1,
    minWidth: 0,
    textAlign: "left",
    backgroundColor: { default: "transparent", ":hover": colors.bgSurface },
    color: colors.textPrimary,
    borderWidth: 1,
    borderStyle: "solid",
    borderColor: "transparent",
    borderRadius: 8,
    paddingBlock: 6,
    paddingInline: 9,
    cursor: "pointer",
    display: "flex",
    alignItems: "center",
    gap: 6,
    fontFamily: "inherit",
    fontSize: 13,
    outlineWidth: { default: null, ":focus-visible": 2 },
    outlineStyle: { default: null, ":focus-visible": "solid" },
    outlineColor: { default: null, ":focus-visible": colors.borderFocus },
    outlineOffset: { default: null, ":focus-visible": 1 },
  },
  worktreeItemActive: {
    backgroundColor: colors.bgSurface,
    borderColor: colors.borderFocus,
  },
  worktreeName: {
    minWidth: 0,
    overflow: "hidden",
    textOverflow: "ellipsis",
    whiteSpace: "nowrap",
  },
  worktreeStar: {
    flexShrink: 0,
    fontSize: 11,
    color: colors.textMuted,
  },
  worktreeMeta: {
    marginLeft: "auto",
    flexShrink: 0,
    display: "flex",
    alignItems: "center",
    gap: 4,
  },
  sidebarFooter: {
    paddingBlock: 8,
    paddingInline: 8,
    borderTopWidth: 1,
    borderTopStyle: "solid",
    borderTopColor: colors.border,
  },
  footerBtn: {
    width: "100%",
    textAlign: "left",
    backgroundColor: { default: "transparent", ":hover": colors.bgSurface },
    color: colors.textSecondary,
    borderWidth: 1,
    borderStyle: "solid",
    borderColor: "transparent",
    borderRadius: 6,
    paddingBlock: 6,
    paddingInline: 8,
    cursor: "pointer",
    fontFamily: "inherit",
    fontSize: 13,
  },
  footerBtnActive: {
    backgroundColor: colors.bgSurface,
    borderColor: colors.borderFocus,
    color: colors.textPrimary,
  },
  mainPane: {
    flex: 1,
    minWidth: 0,
    display: "flex",
    flexDirection: "column",
    overflow: "hidden",
  },
  tabBar: {
    position: "relative",
    flexShrink: 0,
    display: "flex",
    alignItems: "stretch",
    gap: 2,
    paddingInline: 8,
    backgroundColor: colors.bgSidebar,
    borderBottomWidth: 1,
    borderBottomStyle: "solid",
    borderBottomColor: colors.border,
  },
  tabList: {
    flex: 1,
    minWidth: 0,
    display: "flex",
    alignItems: "stretch",
    gap: 2,
    overflowX: "auto",
  },
  tab: {
    flexShrink: 0,
    maxWidth: 240,
    display: "flex",
    alignItems: "center",
    gap: 2,
    borderBottomWidth: 2,
    borderBottomStyle: "solid",
    borderBottomColor: "transparent",
  },
  tabActive: {
    borderBottomColor: colors.textPrimary,
  },
  tabBtn: {
    minWidth: 0,
    display: "flex",
    alignItems: "center",
    gap: 6,
    paddingBlock: 9,
    paddingLeft: 10,
    paddingRight: 2,
    backgroundColor: "transparent",
    borderWidth: 0,
    borderStyle: "none",
    color: { default: colors.textSecondary, ":hover": colors.textPrimary },
    fontFamily: "inherit",
    fontSize: 13,
    cursor: "pointer",
    outlineWidth: { default: null, ":focus-visible": 2 },
    outlineStyle: { default: null, ":focus-visible": "solid" },
    outlineColor: { default: null, ":focus-visible": colors.borderFocus },
  },
  tabBtnActive: {
    color: colors.textPrimary,
  },
  tabTitle: {
    minWidth: 0,
    overflow: "hidden",
    textOverflow: "ellipsis",
    whiteSpace: "nowrap",
  },
  tabProvider: {
    flexShrink: 0,
    fontSize: 10,
    fontWeight: 700,
    color: colors.textMuted,
  },
  tabRunningDot: {
    flexShrink: 0,
    width: 7,
    height: 7,
    borderRadius: 999,
    backgroundColor: colors.runningText,
  },
  tabApprovalDot: {
    flexShrink: 0,
    width: 7,
    height: 7,
    borderRadius: 999,
    backgroundColor: colors.warning,
  },
  tabClose: {
    width: 20,
    height: 20,
    fontSize: 13,
    color: colors.textMuted,
  },
  tabBarActions: {
    flexShrink: 0,
    display: "flex",
    alignItems: "center",
    gap: 4,
    paddingLeft: 6,
  },
  tabActionBtn: {
    height: 24,
    paddingBlock: 0,
    paddingInline: 8,
    display: "inline-flex",
    alignItems: "center",
    justifyContent: "center",
    gap: 5,
    borderRadius: 6,
    borderWidth: 1,
    borderStyle: "solid",
    borderColor: "transparent",
    backgroundColor: { default: "transparent", ":hover:enabled": colors.bgSurface },
    color: colors.textSecondary,
    fontFamily: "inherit",
    fontSize: 12,
    fontWeight: 500,
    lineHeight: 1,
    cursor: { default: "pointer", ":disabled": "not-allowed" },
    opacity: { default: null, ":disabled": 0.45 },
    outlineWidth: { default: null, ":focus-visible": 2 },
    outlineStyle: { default: null, ":focus-visible": "solid" },
    outlineColor: { default: null, ":focus-visible": colors.borderFocus },
    outlineOffset: { default: null, ":focus-visible": 1 },
  },
  tabActionDivider: {
    width: 1,
    height: 16,
    backgroundColor: colors.border,
    marginInline: 2,
  },
  historyMenu: {
    position: "absolute",
    top: "100%",
    right: 8,
    zIndex: 10,
    width: 380,
    maxHeight: 420,
    overflowY: "auto",
    marginTop: 4,
    padding: 6,
    display: "flex",
    flexDirection: "column",
    gap: 2,
    backgroundColor: colors.bgElevated,
    borderWidth: 1,
    borderStyle: "solid",
    borderColor: colors.border,
    borderRadius: 10,
    boxShadow: "0 12px 32px rgba(0, 0, 0, 0.45)",
  },
  historyHeading: {
    marginBlock: 4,
    marginInline: 8,
    fontSize: 11,
    fontWeight: 700,
    textTransform: "uppercase",
    letterSpacing: "0.05em",
    color: colors.textMuted,
  },
  historyItem: {
    width: "100%",
    textAlign: "left",
    display: "flex",
    alignItems: "center",
    gap: 8,
    paddingBlock: 7,
    paddingInline: 8,
    backgroundColor: { default: "transparent", ":hover": colors.bgSurface },
    color: colors.textPrimary,
    borderWidth: 0,
    borderStyle: "none",
    borderRadius: 6,
    fontFamily: "inherit",
    fontSize: 13,
    cursor: "pointer",
  },
  historyTitle: {
    flex: 1,
    minWidth: 0,
    overflow: "hidden",
    textOverflow: "ellipsis",
    whiteSpace: "nowrap",
  },
  historyNote: {
    flexShrink: 0,
    fontSize: 11,
    color: colors.textMuted,
  },
  historyEmpty: {
    marginBlock: 8,
    marginInline: 8,
    fontSize: 12,
    color: colors.textMuted,
  },
  tabContent: {
    flex: 1,
    minHeight: 0,
    display: "flex",
    flexDirection: "column",
    overflow: "hidden",
  },
  emptyState: {
    flex: 1,
    display: "flex",
    flexDirection: "column",
    alignItems: "center",
    justifyContent: "center",
    padding: 32,
    textAlign: "center",
    color: colors.textSecondary,
  },
  emptyStateHeading: {
    marginTop: 0,
    marginInline: 0,
    marginBottom: 8,
    fontSize: 18,
    color: colors.textPrimary,
  },
  emptyStateText: {
    margin: 0,
    maxWidth: 420,
  },
  emptyStateAction: {
    marginTop: 16,
  },
})

const connToneStyles = {
  connected: styles.connConnected,
  connecting: styles.connConnecting,
  reconnecting: styles.connConnecting,
  offline: styles.connOffline,
} as const

export const DIFF_TAB_KEY = "diff"

/** A tab in a worktree: an open thread, a composer that starts one, or the git diff view. */
const Tab = Schema.Union([
  Schema.TaggedStruct("Thread", { threadId: Schema.String }),
  Schema.TaggedStruct("NewThread", { id: Schema.String }),
  Schema.TaggedStruct("Diff", {}),
])
type Tab = typeof Tab.Type

const WorktreeTabs = Schema.Struct({
  items: Schema.Array(Tab),
  active: Schema.NullOr(Schema.String),
})
type WorktreeTabs = typeof WorktreeTabs.Type

type TabsByWorktree = { readonly [path: string]: WorktreeTabs }

export const tabKey = (tab: Tab): string => {
  switch (tab._tag) {
    case "Thread":
      return tab.threadId
    case "NewThread":
      return tab.id
    case "Diff":
      return DIFF_TAB_KEY
  }
}

/** The composer a worktree shows before any tab is opened in it. */
export const autoTabId = (path: string): string => `auto:${path}`

/** A worktree with no tabs shows one new-thread tab, so every worktree opens to something. */
export const effectiveTabs = (tabs: TabsByWorktree, path: string): WorktreeTabs => {
  const stored = tabs[path]
  if (stored !== undefined && stored.items.length > 0) return stored
  return { items: [{ _tag: "NewThread", id: autoTabId(path) }], active: autoTabId(path) }
}

const activeTabOf = (tabs: WorktreeTabs): Tab | undefined =>
  tabs.items.find((tab) => tabKey(tab) === tabs.active) ?? tabs.items[0]

const setTabs = (tabs: TabsByWorktree, path: string, next: WorktreeTabs): TabsByWorktree => ({
  ...tabs,
  [path]: next,
})

type ResolvedMain =
  | { readonly _tag: "Worktree"; readonly entry: WorktreeEntry }
  | { readonly _tag: "Settings" }
  | { readonly _tag: "Loading" }
  | { readonly _tag: "Empty" }

interface SelectionModel {
  readonly selectedWorktree: string | null
  readonly pendingSeq: number | null
}

/**
 * The selected worktree, or — before the user picks one — the worktree of the most
 * recent thread, then the first project. While a just-created project or worktree
 * hasn't arrived over the event stream yet, it is Loading rather than a fallback.
 */
const resolveWorktree = (
  model: SelectionModel,
  workspace: WorkspaceState,
): WorktreeEntry | "loading" | null => {
  if (model.selectedWorktree !== null) {
    const selected = findWorktree(workspace, model.selectedWorktree)
    if (selected !== undefined) return selected
    if (model.pendingSeq !== null && workspace.lastSeq < model.pendingSeq) return "loading"
  }
  const recent = orderedVisibleThreads(workspace)[0]
  if (recent !== undefined) {
    const entry = findWorktree(workspace, recent.cwd)
    if (entry !== undefined) return entry
  }
  const first = orderedProjects(workspace)[0]
  return first === undefined ? null : (worktreesForProject(workspace, first.cwd)[0] ?? null)
}

const resolveMain = (
  model: SelectionModel & { readonly showSettings: boolean },
  workspace: WorkspaceState,
): ResolvedMain => {
  if (model.showSettings) return { _tag: "Settings" }
  const entry = resolveWorktree(model, workspace)
  if (entry === "loading") return { _tag: "Loading" }
  if (entry === null) return { _tag: "Empty" }
  return { _tag: "Worktree", entry }
}

const currentWorktreePath = (
  model: SelectionModel,
  workspaceResult: AsyncResult.AsyncResult<WorkspaceState, never>,
): string | null => {
  if (!AsyncResult.isSuccess(workspaceResult)) return model.selectedWorktree
  const entry = resolveWorktree(model, workspaceResult.value)
  return entry === "loading" || entry === null ? model.selectedWorktree : entry.path
}

/** Stores the shown worktree's tabs, so a composer's draft outlives switching away from it. */
const materialize = (tabs: TabsByWorktree, path: string | null): TabsByWorktree =>
  path === null || (tabs[path]?.items.length ?? 0) > 0 ? tabs : setTabs(tabs, path, effectiveTabs(tabs, path))

export const AppMessage = UiSchema.TaggedEnum({
  ClickedAddProject: {},
  CompletedPickDirectory: { path: Schema.NullOr(Schema.String) },
  SucceededAddProject: { cwd: Schema.String, seq: Schema.Int },
  FailedAddProject: { message: Schema.String },
  ClickedRemoveProject: { cwd: Schema.String },
  SucceededRemoveProject: { cwd: Schema.String },
  FailedRemoveProject: { message: Schema.String },
  ToggledProject: { cwd: Schema.String },
  ClickedCreateWorktree: { projectCwd: Schema.String },
  SucceededCreateWorktree: { projectCwd: Schema.String, path: Schema.String, seq: Schema.Int },
  FailedCreateWorktree: { projectCwd: Schema.String, message: Schema.String },
  ClickedRemoveWorktree: { path: Schema.String },
  CompletedConfirmRemoveWorktree: { path: Schema.String, confirmed: Schema.Boolean },
  SucceededRemoveWorktree: { path: Schema.String, branchError: Schema.NullOr(Schema.String) },
  FailedRemoveWorktree: { path: Schema.String, message: Schema.String },
  SelectedWorktree: { path: Schema.String },
  SelectedTab: { key: Schema.String },
  ClosedTab: { key: Schema.String },
  ClickedNewTab: {},
  ClickedOpenDiff: {},
  ClickedOpenInEditor: { path: Schema.String },
  SucceededOpenInEditor: {},
  FailedOpenInEditor: { message: Schema.String },
  ClickedOpenInTerminal: { path: Schema.String },
  SucceededOpenInTerminal: {},
  FailedOpenInTerminal: { message: Schema.String },
  ClickedCopyWorktreePath: { path: Schema.String },
  SucceededCopyWorktreePath: { path: Schema.String },
  FailedCopyWorktreePath: { message: Schema.String },
  ToggledHistory: {},
  OpenedHistoryThread: { threadId: Schema.String },
  StartedNewThread: { tabId: Schema.String, threadId: Schema.String },
  ClickedSettings: {},
  ClosedSettings: {},
  ToggledTerminal: {},
  ClosedTerminalDrawer: {},
  ResizedTerminalDrawer: { height: Schema.Int },
  SelectedTerminal: { path: Schema.String, terminalId: Schema.NullOr(Schema.String) },
  DismissedSidebarError: {},
  FocusedWindow: {},
})

const renderEmptyState = (
  h: Html.H<typeof AppMessage.Type>,
  heading: string,
  description: string,
  isAlert = false,
) =>
  h.div
    .attr("role", isAlert ? "alert" : undefined)
    .attrs(stylex.attrs(styles.emptyState))
    .children(
      h.h2.attrs(stylex.attrs(styles.emptyStateHeading)).children(heading),
      h.p.attrs(stylex.attrs(styles.emptyStateText)).children(description),
    )

const approvalsLabel = (count: number) => `${count} approval${count > 1 ? "s" : ""}`

const failureMessage = (cause: Cause.Cause<CommandError>): string =>
  Option.match(Cause.findErrorOption(cause), {
    onSome: (err) => err.message,
    onNone: () => Cause.pretty(cause),
  })

export const AppNoDeps = Html.component({
  name: "App",
  model: Schema.Struct({
    selectedWorktree: Schema.NullOr(Schema.String),
    /** Workspace seq a just-created project or worktree arrives at. */
    pendingSeq: Schema.NullOr(Schema.Int),
    showSettings: Schema.Boolean,
    tabs: Schema.Record(Schema.String, WorktreeTabs),
    nextTabId: Schema.Int,
    historyOpen: Schema.Boolean,
    creatingWorktrees: Schema.Array(Schema.String),
    removingWorktrees: Schema.Array(Schema.String),
    collapsedProjects: Schema.Array(Schema.String),
    copiedPath: Schema.NullOr(Schema.String),
    terminalOpen: Schema.Boolean,
    terminalHeight: Schema.Int,
    activeTerminals: Schema.Record(Schema.String, Schema.String),
    error: Schema.NullOr(Schema.String),
  }),
  message: AppMessage,
  queries: {
    workspace: { query: LiveWorkspace, args: () => ({}) },
    providerModels: { query: ProviderModels, args: () => ({}) },
  },
  // Every open tab of every worktree stays bound, so drafts and running turns survive switching.
  children: ($) => {
    const workspaceResult = $.queries.workspace
    if (!AsyncResult.isSuccess(workspaceResult)) {
      return {
        panels: Component.childMany(ThreadPanel, {
          keys: [],
          props: () => {
            throw new Error("unreachable")
          },
        }),
        newThreads: Component.childMany(NewThreadPanel, {
          keys: [],
          props: () => {
            throw new Error("unreachable")
          },
        }),
        diffs: Component.childMany(GitDiffPanelNoDeps, {
          keys: [],
          props: () => {
            throw new Error("unreachable")
          },
        }),
      }
    }
    const workspace = workspaceResult.value
    const connected = !workspaceResult.waiting
    const providerModelsResult = $.queries.providerModels
    const providerCatalog = AsyncResult.isSuccess(providerModelsResult)
      ? providerModelsResult.value.providers
      : undefined
    const modelsLoading = AsyncResult.isInitial(providerModelsResult) || providerModelsResult.waiting
    const current = resolveWorktree($.model, workspace)
    const tabsByPath: Record<string, WorktreeTabs> = { ...$.model.tabs }
    if (current !== null && current !== "loading") {
      tabsByPath[current.path] = effectiveTabs($.model.tabs, current.path)
    }
    const threadKeys: Array<string> = []
    const composers = new Map<string, WorktreeEntry>()
    const diffPanels = new Map<string, { readonly entry: WorktreeEntry; readonly active: boolean }>()
    for (const [path, worktreeTabs] of Object.entries(tabsByPath)) {
      const entry = findWorktree(workspace, path)
      if (entry === undefined) continue
      const isCurrentWorktree = current !== null && current !== "loading" && current.path === entry.path
      const activeTab = activeTabOf(worktreeTabs)
      for (const tab of worktreeTabs.items) {
        if (tab._tag === "Thread") {
          const thread = workspace.threads.get(tab.threadId)
          if (thread !== undefined && isThreadVisible(workspace, thread)) threadKeys.push(tab.threadId)
        } else if (tab._tag === "NewThread") {
          composers.set(tab.id, entry)
        } else {
          diffPanels.set(entry.path, {
            entry,
            active: !$.model.showSettings && isCurrentWorktree && activeTab?._tag === "Diff",
          })
        }
      }
    }
    return {
      panels: Component.childMany(ThreadPanel, {
        keys: threadKeys,
        props: (id) => {
          const thread = workspace.threads.get(id)!
          return {
            thread,
            connected,
            archived: isThreadArchived(workspace, thread),
            agentSettings: workspace.settings.agents[thread.provider],
            providerCatalog: catalogForProvider(providerCatalog, thread.provider) ?? null,
            modelsLoading,
          }
        },
      }),
      newThreads: Component.childMany(NewThreadPanel, {
        keys: Array.from(composers.keys()),
        props: (id) => {
          const entry = composers.get(id)!
          return {
            cwd: entry.path,
            title: `${basenameOf(entry.projectCwd)} · ${worktreeLabel(entry)}`,
            connected,
            agentsSettings: workspace.settings.agents,
            ...(providerCatalog !== undefined ? { providerCatalog } : {}),
            modelsLoading,
          }
        },
        onEmit: {
          Started: ({ threadId }, tabId) => AppMessage.StartedNewThread({ tabId, threadId }),
        },
      }),
      diffs: Component.childMany(GitDiffPanelNoDeps, {
        keys: Array.from(diffPanels.keys()),
        props: (path) => {
          const info = diffPanels.get(path)!
          return {
            path: info.entry.path,
            title: `${basenameOf(info.entry.projectCwd)} · ${worktreeLabel(info.entry)}`,
            connected,
            active: info.active,
          }
        },
      }),
    }
  },
}).make({
  init: () => ({
    selectedWorktree: null,
    pendingSeq: null,
    showSettings: false,
    tabs: {},
    nextTabId: 1,
    historyOpen: false,
    creatingWorktrees: [],
    removingWorktrees: [],
    collapsedProjects: [],
    copiedPath: null,
    terminalOpen: false,
    terminalHeight: DEFAULT_TERMINAL_HEIGHT,
    activeTerminals: {},
    error: null,
  }),
  subscriptions: ({ model, queries }) => {
    const workspace = AsyncResult.isSuccess(queries.workspace) ? queries.workspace.value : null
    const inWorktree = workspace !== null && resolveMain(model, workspace)._tag === "Worktree"
    return [
      AsyncResult.isSuccess(queries.workspace) &&
        !queries.workspace.waiting &&
        HtmlSubscription.onWindow("focus", AppMessage.FocusedWindow()),
      inWorktree &&
        HtmlSubscription.shortcuts([
          { key: "`", ctrl: true, whileTyping: true, message: AppMessage.ToggledTerminal() },
          { key: "j", meta: true, shift: false, whileTyping: true, message: AppMessage.ToggledTerminal() },
        ]),
    ]
  },
  update: {
    ClickedAddProject: ($) => {
      const workspaceResult = $.queries.workspace
      if (!AsyncResult.isSuccess(workspaceResult) || workspaceResult.waiting) {
        return $.model
      }
      return $.evolve({ error: null }).run(
        Command.map(PickDirectory.make(), (path) => AppMessage.CompletedPickDirectory({ path })),
      )
    },
    CompletedPickDirectory: ($, { path }) => {
      if (path === null) return $.model
      return $.evolve({ error: null }).run(
        AddProject.make({ cwd: path }).pipe(
          Command.match({
            onSuccess: ({ cwd, seq }) => AppMessage.SucceededAddProject({ cwd, seq }),
            onFailure: (err) => AppMessage.FailedAddProject({ message: err.message }),
          }),
        ),
      )
    },
    SucceededAddProject: ($, { cwd, seq }) => {
      const normalized = normalizeCwd(cwd) || cwd
      const current = currentWorktreePath($.model, $.queries.workspace)
      return $.evolve({
        tabs: (tabs) => materialize(tabs, current),
        selectedWorktree: normalized,
        pendingSeq: seq,
        showSettings: false,
        historyOpen: false,
        collapsedProjects: (list) => list.filter((item) => item !== normalized),
        error: null,
      })
    },
    FailedAddProject: ($, { message }) => $.evolve({ error: message }),
    ClickedRemoveProject: ($, { cwd }) => {
      const workspaceResult = $.queries.workspace
      if (!AsyncResult.isSuccess(workspaceResult) || workspaceResult.waiting) {
        return $.model
      }
      return $.evolve({ error: null }).run(
        RemoveProject.make({ cwd }).pipe(
          Command.match({
            onSuccess: (res) => AppMessage.SucceededRemoveProject({ cwd: res.cwd }),
            onFailure: (err) => AppMessage.FailedRemoveProject({ message: err.message }),
          }),
        ),
      )
    },
    SucceededRemoveProject: ($, { cwd }) => {
      const normalized = normalizeCwd(cwd) || cwd
      const workspaceResult = $.queries.workspace
      const belongsToProject = (path: string) => {
        if (normalizeCwd(path) === normalized) return true
        return AsyncResult.isSuccess(workspaceResult) &&
          workspaceResult.value.worktrees.get(normalizeCwd(path))?.projectCwd === normalized
      }
      const selected = $.model.selectedWorktree
      return $.evolve({
        collapsedProjects: (list) => list.filter((item) => item !== normalized),
        tabs: (tabs) => Object.fromEntries(Object.entries(tabs).filter(([path]) => !belongsToProject(path))),
        activeTerminals: (map) => Object.fromEntries(Object.entries(map).filter(([path]) => !belongsToProject(path))),
        selectedWorktree: selected !== null && belongsToProject(selected) ? null : selected,
        pendingSeq: null,
        historyOpen: false,
        error: null,
      })
    },
    FailedRemoveProject: ($, { message }) => $.evolve({ error: message }),
    ToggledProject: ($, { cwd }) => {
      const normalized = normalizeCwd(cwd) || cwd
      return $.evolve({
        collapsedProjects: (list) =>
          list.includes(normalized) ? list.filter((item) => item !== normalized) : [...list, normalized],
      })
    },
    ClickedCreateWorktree: ($, { projectCwd }) => {
      const workspaceResult = $.queries.workspace
      if (
        !AsyncResult.isSuccess(workspaceResult) || workspaceResult.waiting ||
        $.model.creatingWorktrees.includes(projectCwd)
      ) {
        return $.model
      }
      return $.evolve({
        creatingWorktrees: (list) => [...list, projectCwd],
        error: null,
      }).run(
        CreateWorktree.make({ projectCwd }).pipe(
          Command.match({
            onSuccess: ({ path, seq }) => AppMessage.SucceededCreateWorktree({ projectCwd, path, seq }),
            onFailure: (err) => AppMessage.FailedCreateWorktree({ projectCwd, message: err.message }),
          }),
        ),
      )
    },
    SucceededCreateWorktree: ($, { projectCwd, path, seq }) => {
      const normalized = normalizeCwd(path) || path
      const current = currentWorktreePath($.model, $.queries.workspace)
      return $.evolve({
        creatingWorktrees: (list) => list.filter((item) => item !== projectCwd),
        tabs: (tabs) => materialize(tabs, current),
        selectedWorktree: normalized,
        pendingSeq: seq,
        showSettings: false,
        historyOpen: false,
        collapsedProjects: (list) => list.filter((item) => item !== projectCwd),
      })
    },
    FailedCreateWorktree: ($, { projectCwd, message }) =>
      $.evolve({
        creatingWorktrees: (list) => list.filter((item) => item !== projectCwd),
        error: message,
      }),
    ClickedRemoveWorktree: ($, { path }) => {
      const workspaceResult = $.queries.workspace
      if (
        !AsyncResult.isSuccess(workspaceResult) || workspaceResult.waiting ||
        $.model.removingWorktrees.includes(path)
      ) {
        return $.model
      }
      const workspace = workspaceResult.value
      const entry = findWorktree(workspace, path)
      if (entry === undefined || entry.isRoot) return $.model
      return $.evolve({ error: null }).run(
        Command.map(
          ConfirmRemoveWorktree.make({
            branch: worktreeLabel(entry),
            threadCount: threadsForWorktree(workspace, path).length,
            deleteThreads: workspace.settings.deleteThreadsWithWorktree,
            deleteBranch: workspace.settings.deleteBranchWithWorktree,
          }),
          (confirmed) => AppMessage.CompletedConfirmRemoveWorktree({ path, confirmed }),
        ),
      )
    },
    CompletedConfirmRemoveWorktree: ($, { path, confirmed }) => {
      if (!confirmed || $.model.removingWorktrees.includes(path)) return $.model
      return $.evolve({ removingWorktrees: (list) => [...list, path], error: null }).run(
        RemoveWorktree.make({ path }).pipe(
          Command.match({
            onSuccess: ({ branchError }) =>
              AppMessage.SucceededRemoveWorktree({ path, branchError: branchError ?? null }),
            onFailure: (err) => AppMessage.FailedRemoveWorktree({ path, message: err.message }),
          }),
        ),
      )
    },
    SucceededRemoveWorktree: ($, { path, branchError }) => {
      const workspaceResult = $.queries.workspace
      const projectCwd = AsyncResult.isSuccess(workspaceResult)
        ? workspaceResult.value.worktrees.get(normalizeCwd(path))?.projectCwd ?? null
        : null
      const current = currentWorktreePath($.model, $.queries.workspace)
      return $.evolve({
        removingWorktrees: (list) => list.filter((item) => item !== path),
        // Its tabs go with it; if it was shown, its project folder is shown instead.
        tabs: (tabs) => Object.fromEntries(Object.entries(tabs).filter(([tabPath]) => tabPath !== path)),
        activeTerminals: (map) => Object.fromEntries(Object.entries(map).filter(([termPath]) => termPath !== path)),
        selectedWorktree: (selected) => current === path || selected === path ? projectCwd : selected,
        pendingSeq: null,
        historyOpen: (open) => current === path ? false : open,
        copiedPath: (copied) => copied === path ? null : copied,
        error: branchError === null ? null : `Worktree deleted, but its branch could not be deleted: ${branchError}`,
      })
    },
    FailedRemoveWorktree: ($, { path, message }) =>
      $.evolve({
        removingWorktrees: (list) => list.filter((item) => item !== path),
        error: message,
      }),
    SelectedWorktree: ($, { path }) => {
      const current = currentWorktreePath($.model, $.queries.workspace)
      return $.evolve({
        tabs: (tabs) => materialize(tabs, current),
        selectedWorktree: path,
        pendingSeq: null,
        showSettings: false,
        historyOpen: false,
        copiedPath: null,
      })
    },
    SelectedTab: ($, { key }) => {
      const current = currentWorktreePath($.model, $.queries.workspace)
      if (current === null) return $.model
      return $.evolve({
        tabs: (tabs) => setTabs(tabs, current, { ...effectiveTabs(tabs, current), active: key }),
        historyOpen: false,
      })
    },
    ClosedTab: ($, { key }) => {
      const current = currentWorktreePath($.model, $.queries.workspace)
      if (current === null) return $.model
      const before = effectiveTabs($.model.tabs, current)
      const index = before.items.findIndex((tab) => tabKey(tab) === key)
      if (index < 0) return $.model
      const items = before.items.filter((tab) => tabKey(tab) !== key)
      // Closing the last tab leaves a fresh composer, not the closed one's draft.
      if (items.length === 0) {
        const id = `new-${$.model.nextTabId}`
        return $.evolve({
          tabs: (tabs) => setTabs(tabs, current, { items: [{ _tag: "NewThread", id }], active: id }),
          nextTabId: (n) => n + 1,
        })
      }
      const neighbor = items[Math.min(index, items.length - 1)]!
      const active = before.active === key || before.active === null ? tabKey(neighbor) : before.active
      return $.evolve({ tabs: (tabs) => setTabs(tabs, current, { items, active }) })
    },
    ClickedNewTab: ($) => {
      const current = currentWorktreePath($.model, $.queries.workspace)
      if (current === null) return $.model
      const id = `new-${$.model.nextTabId}`
      return $.evolve({
        tabs: (tabs) => {
          const before = effectiveTabs(tabs, current)
          return setTabs(tabs, current, { items: [...before.items, { _tag: "NewThread", id }], active: id })
        },
        nextTabId: (n) => n + 1,
        historyOpen: false,
      })
    },
    ClickedOpenDiff: ($) => {
      const current = currentWorktreePath($.model, $.queries.workspace)
      if (current === null) return $.model
      return $.evolve({
        tabs: (tabs) => {
          const before = effectiveTabs(tabs, current)
          const hasDiff = before.items.some((tab) => tab._tag === "Diff")
          return setTabs(tabs, current, {
            items: hasDiff ? before.items : [...before.items, { _tag: "Diff" }],
            active: DIFF_TAB_KEY,
          })
        },
        historyOpen: false,
      })
    },
    ClickedOpenInEditor: ($, { path }) =>
      $.evolve({ error: null }).run(
        OpenInEditor.make({ path }).pipe(
          Command.match({
            onSuccess: () => AppMessage.SucceededOpenInEditor(),
            onFailure: (err) => AppMessage.FailedOpenInEditor({ message: err.message }),
          }),
        ),
      ),
    SucceededOpenInEditor: ($) => $.model,
    FailedOpenInEditor: ($, { message }) => $.evolve({ error: message }),
    ClickedOpenInTerminal: ($, { path }) =>
      $.evolve({ error: null }).run(
        OpenInTerminal.make({ path }).pipe(
          Command.match({
            onSuccess: () => AppMessage.SucceededOpenInTerminal(),
            onFailure: (err) => AppMessage.FailedOpenInTerminal({ message: err.message }),
          }),
        ),
      ),
    SucceededOpenInTerminal: ($) => $.model,
    FailedOpenInTerminal: ($, { message }) => $.evolve({ error: message }),
    ClickedCopyWorktreePath: ($, { path }) =>
      $.evolve({ copiedPath: null, error: null }).run(
        CopyText.make({ text: path }).pipe(
          Command.match({
            onSuccess: ({ text }) => AppMessage.SucceededCopyWorktreePath({ path: text }),
            onFailure: (err) => AppMessage.FailedCopyWorktreePath({ message: err.message }),
          }),
        ),
      ),
    SucceededCopyWorktreePath: ($, { path }) => $.evolve({ copiedPath: path, error: null }),
    FailedCopyWorktreePath: ($, { message }) => $.evolve({ copiedPath: null, error: message }),
    ToggledHistory: ($) => $.evolve({ historyOpen: (open) => !open }),
    OpenedHistoryThread: ($, { threadId }) => {
      const current = currentWorktreePath($.model, $.queries.workspace)
      if (current === null) return $.model.historyOpen ? $.evolve({ historyOpen: false }) : $.model
      return $.evolve({
        tabs: (tabs) => {
          const stored = tabs[current]
          // A worktree that only shows its untouched starting composer swaps it for the thread.
          if (stored === undefined || stored.items.length === 0) {
            return setTabs(tabs, current, { items: [{ _tag: "Thread", threadId }], active: threadId })
          }
          const open = stored.items.some((tab) => tabKey(tab) === threadId)
          return setTabs(tabs, current, {
            items: open ? stored.items : [...stored.items, { _tag: "Thread", threadId }],
            active: threadId,
          })
        },
        historyOpen: false,
      })
    },
    StartedNewThread: ($, { tabId, threadId }) =>
      $.evolve({
        tabs: (tabs) => {
          const current = currentWorktreePath($.model, $.queries.workspace)
          const all = current === null ? tabs : materialize(tabs, current)
          const entry = Object.entries(all).find(([, wt]) => wt.items.some((tab) => tabKey(tab) === tabId))
          if (entry === undefined) return tabs
          const [path, worktreeTabs] = entry
          return setTabs(all, path, {
            items: worktreeTabs.items.map((tab): Tab =>
              tabKey(tab) === tabId ? { _tag: "Thread", threadId } : tab
            ),
            active: worktreeTabs.active === tabId ? threadId : worktreeTabs.active,
          })
        },
      }),
    ClickedSettings: ($) => $.evolve({ showSettings: true, historyOpen: false, copiedPath: null }),
    ClosedSettings: ($) => $.evolve({ showSettings: false }),
    ToggledTerminal: ($) => {
      const workspaceResult = $.queries.workspace
      if (!AsyncResult.isSuccess(workspaceResult)) return $.model
      if (resolveMain($.model, workspaceResult.value)._tag !== "Worktree") {
        return $.model.terminalOpen ? $.evolve({ terminalOpen: false }) : $.model
      }
      return $.evolve({
        terminalOpen: (open) => !open,
        historyOpen: false,
      })
    },
    ClosedTerminalDrawer: ($) => $.evolve({ terminalOpen: false }),
    ResizedTerminalDrawer: ($, { height }) =>
      $.evolve({
        terminalHeight: Math.round(Math.min(MAX_TERMINAL_HEIGHT, Math.max(MIN_TERMINAL_HEIGHT, height))),
      }),
    SelectedTerminal: ($, { path, terminalId }) =>
      $.evolve({
        activeTerminals: (map) => {
          if (terminalId === null) {
            if (!(path in map)) return map
            const { [path]: _removed, ...rest } = map
            return rest
          }
          return { ...map, [path]: terminalId }
        },
      }),
    DismissedSidebarError: ($) => $.evolve({ error: null }),
    FocusedWindow: ($) =>
      AsyncResult.isSuccess($.queries.workspace) && !$.queries.workspace.waiting
        ? $.run(RefreshAllWorktreeGit.make())
        : $.model,
  },
  view: (h, model) => {
    const workspaceResult = h.queries.workspace
    const connected = AsyncResult.isSuccess(workspaceResult) && !workspaceResult.waiting
    const statusLabel = AsyncResult.isInitial(workspaceResult)
      ? "Connecting…"
      : AsyncResult.isFailure(workspaceResult)
      ? "Offline"
      : workspaceResult.waiting
      ? "Reconnecting…"
      : "Connected"
    const statusTone = AsyncResult.isInitial(workspaceResult)
      ? "connecting"
      : AsyncResult.isFailure(workspaceResult)
      ? "offline"
      : workspaceResult.waiting
      ? "reconnecting"
      : "connected"

    const workspace = AsyncResult.isSuccess(workspaceResult) ? workspaceResult.value : null
    const projects = workspace !== null ? orderedProjects(workspace) : []
    const resolvedMain: ResolvedMain = workspace !== null ? resolveMain(model, workspace) : { _tag: "Empty" }
    const shownWorktree = workspace !== null ? resolveWorktree(model, workspace) : null
    const activePath = shownWorktree !== null && shownWorktree !== "loading" && !model.showSettings
      ? shownWorktree.path
      : null
    const picking = h.isRunning(PickDirectory)
    const adding = h.isRunning(AddProject)
    const removing = h.isRunning(RemoveProject)
    const confirming = h.isRunning(ConfirmRemoveWorktree)

    const renderWorktreeView = (entry: WorktreeEntry) => {
      const ws = workspace!
      const worktreeTabs = effectiveTabs(model.tabs, entry.path)
      const active = activeTabOf(worktreeTabs)
      const history = historyForWorktree(ws, entry)

      const tabLabel = (tab: Tab) => {
        if (tab._tag === "Diff") return { title: "Changes", provider: "Git", running: false, approvals: 0 }
        if (tab._tag === "NewThread") return { title: "New thread", provider: null, running: false, approvals: 0 }
        const thread = ws.threads.get(tab.threadId)
        if (thread === undefined) return { title: "Starting…", provider: null, running: true, approvals: 0 }
        return {
          title: threadTitle(thread),
          provider: providerLabel(thread.provider),
          running: thread.status === "running",
          approvals: thread.pendingApprovals.length,
        }
      }

      const renderActive = () => {
        if (active === undefined) return null
        if (active._tag === "Diff") {
          return h.children.diffs(entry.path, {
            fallback: () => renderEmptyState(h, "Panel error", "Could not render git diff view.", true),
          })
        }
        if (active._tag === "NewThread") {
          return h.children.newThreads(active.id, {
            fallback: () => renderEmptyState(h, "Panel error", "Could not render new thread view.", true),
          })
        }
        const thread = ws.threads.get(active.threadId)
        if (thread === undefined) {
          return renderEmptyState(h, "Starting thread…", "Waiting for session initialization.")
        }
        return h.children.panels(active.threadId, {
          fallback: () => renderEmptyState(h, "Panel error", "Could not render this thread.", true),
        })
      }

      return [
        h.div.key(`tabbar:${entry.path}`).attrs(stylex.attrs(styles.tabBar)).children(
          h.div.attr("role", "tablist").attr("aria-label", `Tabs in ${worktreeLabel(entry)}`).attrs(
            stylex.attrs(styles.tabList),
          ).children(
            worktreeTabs.items.map((tab) => {
              const key = tabKey(tab)
              const isActive = active !== undefined && tabKey(active) === key
              const label = tabLabel(tab)
              return h.div.key(key).attrs(stylex.attrs(styles.tab, isActive && styles.tabActive)).children(
                h.button
                  .attr("type", "button")
                  .attr("role", "tab")
                  .attr("aria-selected", isActive ? "true" : "false")
                  .attr("title", label.title)
                  .attrs(stylex.attrs(styles.tabBtn, isActive && styles.tabBtnActive))
                  .on("click", AppMessage.SelectedTab({ key }))
                  .children(
                    label.provider !== null &&
                      h.span.attrs(stylex.attrs(styles.tabProvider)).children(label.provider),
                    h.span.attrs(stylex.attrs(styles.tabTitle)).children(label.title),
                    label.approvals > 0
                      ? h.span
                        .attr("aria-label", approvalsLabel(label.approvals))
                        .attrs(stylex.attrs(styles.tabApprovalDot))
                      : label.running &&
                        h.span.attr("aria-label", "running").attrs(stylex.attrs(styles.tabRunningDot)),
                  ),
                h.button
                  .attr("type", "button")
                  .attr("aria-label", `Close tab ${label.title}`)
                  .attr("title", "Close tab")
                  .attrs(stylex.attrs(styles.iconBtn, styles.tabClose))
                  .on("click", AppMessage.ClosedTab({ key }))
                  .children("×"),
              )
            }),
          ),
          h.div.attrs(stylex.attrs(styles.tabBarActions)).children(
            h.button
              .attr("type", "button")
              .attr("aria-label", "New tab")
              .attr("title", "New tab")
              .attrs(stylex.attrs(styles.iconBtn))
              .on("click", AppMessage.ClickedNewTab())
              .children("+"),
            h.button
              .attr("type", "button")
              .attr("aria-label", "Thread history")
              .attr("aria-expanded", model.historyOpen ? "true" : "false")
              .attr("title", "Thread history")
              .attrs(stylex.attrs(styles.iconBtn, model.historyOpen && styles.iconBtnActive))
              .on("click", AppMessage.ToggledHistory())
              .children("◷"),
            h.button
              .attr("type", "button")
              .attr("aria-label", "Git changes")
              .attr("title", "Git status & diff")
              .attrs(stylex.attrs(styles.tabActionBtn, active?._tag === "Diff" && styles.iconBtnActive))
              .on("click", AppMessage.ClickedOpenDiff())
              .children(
                "Changes",
                WorktreeGitBadgeNoDeps(h, {
                  key: `tab-git:${entry.path}`,
                  props: { path: entry.path, connected, variant: "tabAction" },
                }),
              ),
            h.button
              .attr("type", "button")
              .attr("aria-label", "Toggle terminal")
              .attr("aria-expanded", model.terminalOpen ? "true" : "false")
              .attr("title", "Toggle terminal (Ctrl+` / Cmd+J)")
              .attrs(stylex.attrs(styles.tabActionBtn, model.terminalOpen && styles.iconBtnActive))
              .on("click", AppMessage.ToggledTerminal())
              .children("Terminal"),
            h.span.attr("aria-hidden", "true").attrs(stylex.attrs(styles.tabActionDivider)),
            h.button
              .attr("type", "button")
              .attr("aria-label", "Open in editor")
              .attr("title", `Open ${entry.path} in editor`)
              .attrs(stylex.attrs(styles.tabActionBtn))
              .on("click", AppMessage.ClickedOpenInEditor({ path: entry.path }))
              .children("Editor"),
            h.button
              .attr("type", "button")
              .attr("aria-label", "Open in terminal")
              .attr("title", `Open external terminal at ${entry.path}`)
              .attrs(stylex.attrs(styles.tabActionBtn))
              .on("click", AppMessage.ClickedOpenInTerminal({ path: entry.path }))
              .children("Terminal ↗"),
            h.button
              .attr("type", "button")
              .attr("aria-label", "Copy worktree path")
              .attr("title", `Copy path ${entry.path}`)
              .attrs(stylex.attrs(styles.tabActionBtn))
              .on("click", AppMessage.ClickedCopyWorktreePath({ path: entry.path }))
              .children(model.copiedPath === entry.path ? "Copied" : "Copy path"),
          ),
          model.historyOpen &&
            h.div
              .attr("role", "menu")
              .attr("aria-label", `Threads in ${worktreeLabel(entry)}`)
              .attrs(stylex.attrs(styles.historyMenu))
              .children(
                h.p.attrs(stylex.attrs(styles.historyHeading)).children(`Threads · ${worktreeLabel(entry)}`),
                history.length === 0
                  ? h.p.attrs(stylex.attrs(styles.historyEmpty)).children("No threads in this worktree yet")
                  : history.map((thread) =>
                    h.button
                      .key(thread.threadId)
                      .attr("type", "button")
                      .attr("role", "menuitem")
                      .attrs(stylex.attrs(styles.historyItem))
                      .on("click", AppMessage.OpenedHistoryThread({ threadId: thread.threadId }))
                      .children(
                        h.span
                          .attrs(stylex.attrs(sharedStyles.badge, sharedStyles.badgeProvider))
                          .children(providerLabel(thread.provider)),
                        h.span.attrs(stylex.attrs(styles.historyTitle)).children(threadTitle(thread)),
                        (() => {
                          const removedFrom = archivedWorktreeOf(ws, thread)
                          return removedFrom !== undefined &&
                            h.span
                              .attr("title", "Kept from a deleted worktree; read-only")
                              .attrs(stylex.attrs(styles.historyNote))
                              .children(`deleted worktree ${removedFrom.branch}`)
                        })(),
                        thread.pendingApprovals.length > 0 &&
                          h.span
                            .attrs(stylex.attrs(sharedStyles.badge, sharedStyles.badgeApproval))
                            .children(approvalsLabel(thread.pendingApprovals.length)),
                        h.span
                          .attrs(stylex.attrs(sharedStyles.badge, badgeToneStyle(thread.status)))
                          .children(thread.status),
                      )
                  ),
              ),
        ),
        h.div.key(`content:${entry.path}`).attr("role", "tabpanel").attrs(stylex.attrs(styles.tabContent)).children(
          renderActive(),
        ),
        model.terminalOpen &&
          TerminalPanelNoDeps(h, {
            key: `terminal:${entry.path}`,
            props: {
              cwd: entry.path,
              title: `${basenameOf(entry.projectCwd)} · ${worktreeLabel(entry)}`,
              connected,
              height: model.terminalHeight,
              preferredTerminalId: model.activeTerminals[entry.path] ?? null,
            },
            onEmit: {
              Closed: () => AppMessage.ClosedTerminalDrawer(),
              Resized: ({ height }) => AppMessage.ResizedTerminalDrawer({ height }),
              SelectedTerminal: ({ terminalId }) =>
                AppMessage.SelectedTerminal({ path: entry.path, terminalId }),
            },
            fallback: () => renderEmptyState(h, "Panel error", "Could not render terminal.", true),
          }),
      ]
    }

    return h.div.attrs(stylex.attrs(styles.shell)).children(
      h.aside.attrs(stylex.attrs(styles.sidebar)).children(
        h.header.attrs(stylex.attrs(styles.sidebarHeader)).children(
          h.h1.attrs(stylex.attrs(styles.brand)).children("ade"),
          h.span
            .attr("role", "status")
            .attrs(stylex.attrs(styles.connBadge, connToneStyles[statusTone]))
            .children(statusLabel),
        ),
        h.div.attrs(stylex.attrs(styles.projectsBar)).children(
          h.span.attrs(stylex.attrs(styles.projectsTitle)).children("Projects"),
          h.button
            .attr("type", "button")
            .attrs(stylex.attrs(sharedStyles.btn, sharedStyles.btnSecondary, styles.addProjectBtn))
            .disabled(!connected || picking || adding)
            .on("click", AppMessage.ClickedAddProject())
            .children(picking || adding ? "Adding…" : "Add project"),
        ),
        model.error !== null &&
          h.div.attr("role", "alert").attrs(stylex.attrs(styles.sidebarAlert)).children(
            h.span(model.error),
            h.button
              .attr("type", "button")
              .attrs(stylex.attrs(styles.btnClose))
              .attr("aria-label", "Dismiss sidebar error")
              .on("click", AppMessage.DismissedSidebarError())
              .children("×"),
          ),
        h.nav.attr("aria-label", "Projects").attrs(stylex.attrs(styles.projectTree)).children(
          projects.length === 0 || workspace === null
            ? h.p.attrs(stylex.attrs(styles.treeEmpty)).children(
              connected ? "No projects yet. Select a git repository folder to add one." : "Waiting for server…",
            )
            : projects.map((project) => {
              const collapsed = model.collapsedProjects.includes(project.cwd)
              const worktrees = worktreesForProject(workspace, project.cwd)
              const disambiguator = projectDisambiguator(project, projects)
              const approvalCount = projectPendingApprovalCount(threadsForProject(workspace, project.cwd))
              const projectName = basenameOf(project.cwd)
              const creating = model.creatingWorktrees.includes(project.cwd)

              return h.section.key(project.cwd).attrs(stylex.attrs(styles.projectGroup)).children(
                h.div.attrs(stylex.attrs(styles.projectRow)).children(
                  h.button
                    .attr("type", "button")
                    .attr("aria-expanded", collapsed ? "false" : "true")
                    .attr("title", project.cwd)
                    .attrs(stylex.attrs(styles.projectToggleBtn))
                    .on("click", AppMessage.ToggledProject({ cwd: project.cwd }))
                    .children(
                      h.span
                        .attr("aria-hidden", "true")
                        .attrs(stylex.attrs(styles.projectChevron))
                        .children(collapsed ? "▸" : "▾"),
                      h.span.attrs(stylex.attrs(styles.projectLabelGroup)).children(
                        h.span.attrs(stylex.attrs(styles.projectName)).children(projectName),
                        disambiguator !== null &&
                          h.span.attrs(stylex.attrs(styles.projectPathHint)).children(disambiguator),
                      ),
                      collapsed &&
                        approvalCount > 0 &&
                        h.span
                          .attrs(stylex.attrs(sharedStyles.badge, sharedStyles.badgeApproval))
                          .children(approvalsLabel(approvalCount)),
                    ),
                  h.div.attrs(stylex.attrs(styles.projectActions)).children(
                    h.button
                      .attr("type", "button")
                      .attr("aria-label", `New worktree in ${projectName}`)
                      .attr("title", creating ? "Creating worktree…" : "New worktree")
                      .attr("aria-busy", creating ? "true" : undefined)
                      .attrs(stylex.attrs(styles.iconBtn))
                      .disabled(!connected || creating)
                      .on("click", AppMessage.ClickedCreateWorktree({ projectCwd: project.cwd }))
                      .children(creating ? "…" : "+"),
                    h.button
                      .attr("type", "button")
                      .attr("aria-label", `Remove project ${projectName}`)
                      .attr("title", "Remove project")
                      .attrs(stylex.attrs(styles.iconBtn))
                      .disabled(!connected || removing)
                      .on("click", AppMessage.ClickedRemoveProject({ cwd: project.cwd }))
                      .children("×"),
                  ),
                ),
                !collapsed &&
                  h.div.attrs(stylex.attrs(styles.worktreeList)).children(
                    worktrees.map((entry) => {
                      const threads = threadsForWorktree(workspace, entry.path)
                      const running = threads.filter((thread) => thread.status === "running").length
                      const approvals = projectPendingApprovalCount(threads)
                      const isActive = activePath === entry.path
                      const deleting = model.removingWorktrees.includes(entry.path)
                      const label = worktreeLabel(entry)
                      return h.div
                        .key(entry.path)
                        .attrs(stylex.attrs(stylex.defaultMarker(), styles.worktreeRow))
                        .children(
                          h.button
                            .attr("type", "button")
                            .attr("title", entry.path)
                            .attr("aria-current", isActive ? "true" : undefined)
                            .attr("aria-busy", deleting ? "true" : undefined)
                            .attrs(stylex.attrs(styles.worktreeItem, isActive && styles.worktreeItemActive))
                            .on("click", AppMessage.SelectedWorktree({ path: entry.path }))
                            .children(
                          h.span.attrs(stylex.attrs(styles.worktreeName)).children(worktreeLabel(entry)),
                          entry.isRoot &&
                            h.span
                              .attr("aria-label", "project folder")
                              .attrs(stylex.attrs(styles.worktreeStar))
                              .children("★"),
                          h.span.attrs(stylex.attrs(styles.worktreeMeta)).children(
                            WorktreeGitBadgeNoDeps(h, {
                              key: `sidebar-git:${entry.path}`,
                              props: { path: entry.path, connected, variant: "sidebar" },
                            }),
                            approvals > 0 &&
                              h.span
                                .attrs(stylex.attrs(sharedStyles.badge, sharedStyles.badgeApproval))
                                .children(approvalsLabel(approvals)),
                            running > 0 &&
                              h.span
                                .attrs(stylex.attrs(sharedStyles.badge, badgeToneStyle("running")))
                                .children("running"),
                            deleting &&
                              h.span
                                .attrs(stylex.attrs(sharedStyles.badge, badgeToneStyle("idle")))
                                .children("deleting…"),
                          ),
                        ),
                          !entry.isRoot &&
                            h.button
                              .attr("type", "button")
                              .attr("aria-label", `Delete worktree ${label}`)
                              .attr("title", "Delete worktree")
                              .attrs(stylex.attrs(styles.iconBtn, styles.worktreeDeleteBtn))
                              .disabled(!connected || deleting || confirming)
                              .on("click", AppMessage.ClickedRemoveWorktree({ path: entry.path }))
                              .children("×"),
                        )
                    }),
                  ),
              )
            }),
        ),
        h.div.attrs(stylex.attrs(styles.sidebarFooter)).children(
          h.button
            .attr("type", "button")
            .attr("aria-current", model.showSettings ? "page" : undefined)
            .attrs(stylex.attrs(styles.footerBtn, model.showSettings && styles.footerBtnActive))
            .on("click", AppMessage.ClickedSettings())
            .children("⚙︎ Settings"),
        ),
      ),
      h.main.attrs(stylex.attrs(styles.mainPane)).children(
        AsyncResult.match(workspaceResult, {
          onInitial: () =>
            renderEmptyState(
              h,
              "Connecting to server",
              "Connecting to the ADE server… Run `bun run dev` if it is not running.",
            ),
          onFailure: () =>
            renderEmptyState(h, "Server unreachable", "Server is not reachable. Run `bun run dev`.", true),
          onSuccess: ({ value }) => {
            switch (resolvedMain._tag) {
              case "Settings": {
                const providerModelsResult = h.queries.providerModels
                const providerCatalog = AsyncResult.isSuccess(providerModelsResult)
                  ? providerModelsResult.value.providers
                  : undefined
                const modelsLoading = AsyncResult.isInitial(providerModelsResult) || providerModelsResult.waiting
                const modelsError = AsyncResult.isFailure(providerModelsResult)
                  ? failureMessage(providerModelsResult.cause)
                  : null
                return SettingsPanel(h, {
                  props: {
                    settings: value.settings,
                    connected,
                    ...(providerCatalog !== undefined ? { providerCatalog } : {}),
                    modelsLoading,
                    modelsError,
                  },
                  onEmit: { Closed: () => AppMessage.ClosedSettings() },
                  fallback: () => renderEmptyState(h, "Panel error", "Could not render settings.", true),
                })
              }
              case "Worktree":
                return renderWorktreeView(resolvedMain.entry)
              case "Loading":
                return renderEmptyState(h, "Loading…", "Waiting for the server to finish setting up.")
              case "Empty":
                return renderEmptyState(
                  h,
                  "No projects yet",
                  "Select a git repository folder to start working with threads.",
                ).children(
                  h.button
                    .attr("type", "button")
                    .attrs(stylex.attrs(sharedStyles.btn, sharedStyles.btnPrimary, styles.emptyStateAction))
                    .disabled(!connected || picking || adding)
                    .on("click", AppMessage.ClickedAddProject())
                    .children(picking || adding ? "Adding…" : "Select folder…"),
                )
            }
          },
        }),
      ),
    )
  },
})

const AppDomainLive = Layer.mergeAll(
  LiveWorkspace.layer.pipe(Layer.provide(AdeEvents.layer)),
  ProviderModels.layer.pipe(Layer.provide(AdeClient.layer)),
  WorktreeGitStatus.layer.pipe(Layer.provide(AdeClient.layer)),
  WorktreeGitDiff.layer.pipe(Layer.provide(AdeClient.layer)),
  RefreshWorktreeGit.layer,
  RefreshAllWorktreeGit.layer,
  WorktreeTerminals.layer.pipe(Layer.provide(AdeClient.layer)),
  CreateTerminal.layer.pipe(Layer.provide(AdeClient.layer)),
  CloseTerminal.layer.pipe(Layer.provide(AdeClient.layer)),
  RefreshWorktreeTerminals.layer,
  AddProject.layer.pipe(Layer.provide(AdeClient.layer)),
  RemoveProject.layer.pipe(Layer.provide(AdeClient.layer)),
  CreateWorktree.layer.pipe(Layer.provide(AdeClient.layer)),
  RemoveWorktree.layer.pipe(Layer.provide(AdeClient.layer)),
  ConfirmRemoveWorktree.layer,
  PickDirectory.layer,
  OpenInEditor.layer,
  OpenInTerminal.layer,
  CopyText.layer,
)

export const App = AppNoDeps.pipe(Component.provide(AppDomainLive))
