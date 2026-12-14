import { Cause, Layer, Option, Schema } from "effect"
import { AsyncResult } from "effect/reactivity"
import { Command, Component, UiSchema } from "effect/ui"
import { Html, HtmlSubscription } from "effect/ui/html"
import { Button, Collapsible, Menu, Tabs, Toaster, Toolbar, TooltipProvider } from "effect/ui/kit"
import { normalizeCwd } from "@ade/protocol"
import { AdeClient } from "../../services/AdeClient"
import { AdeEvents } from "../../services/AdeEvents"
import "./App.css"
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
  ShowToast,
} from "../../services/Commands"
import { GitDiffPanelNoDeps } from "../git/GitDiffPanel"
import { RefreshAllWorktreeGit, RefreshWorktreeGit, WorktreeGitDiff, WorktreeGitStatus } from "../../services/GitQueries"
import { LiveWorkspace } from "../../state/LiveWorkspace"
import { NewThreadPanel } from "../thread/NewThreadPanel"
import { ProviderModels } from "../../services/ProviderQueries"
import { SettingsPanel } from "../settings/SettingsPanel"
import {
  DEFAULT_TERMINAL_HEIGHT,
  MAX_TERMINAL_HEIGHT,
  MIN_TERMINAL_HEIGHT,
  TerminalPanelNoDeps,
} from "../terminal/TerminalPanel"
import { CloseTerminal, CreateTerminal, RefreshWorktreeTerminals, WorktreeTerminals } from "../../services/TerminalQueries"
import { ThreadPanel } from "../thread/ThreadPanel"
import { WorktreeGitBadgeNoDeps } from "../git/WorktreeGitBadge"
import { withTip } from "../kit/Tip"
import { withToasts } from "../kit/Toasts"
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
} from "../../state/WorkspaceState"

const connToneClasses = {
  connected: "app-conn-connected",
  connecting: "app-conn-connecting",
  reconnecting: "app-conn-connecting",
  offline: "app-conn-offline",
} as const

const badgeToneClass = (status: "running" | "completed" | "idle" | "error") => `badge-${status}`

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
  ToggledProject: { cwd: Schema.String, open: Schema.Boolean },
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
  RequestedHistoryMenu: { open: Schema.Boolean },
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
    .class("app-empty-state")
    .children(
      h.h2.class("app-empty-state-heading").children(heading),
      h.p.class("app-empty-state-text").children(description),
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
    ToggledProject: ($, { cwd, open }) => {
      const normalized = normalizeCwd(cwd) || cwd
      return $.evolve({
        collapsedProjects: (list) =>
          open ? list.filter((item) => item !== normalized) : [...list.filter((item) => item !== normalized), normalized],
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
      $.evolve({ error: null }).run(
        CopyText.make({ text: path }).pipe(
          Command.match({
            onSuccess: ({ text }) => AppMessage.SucceededCopyWorktreePath({ path: text }),
            onFailure: (err) => AppMessage.FailedCopyWorktreePath({ message: err.message }),
          }),
        ),
      ),
    SucceededCopyWorktreePath: ($, { path }) =>
      $.evolve({ error: null }).run(ShowToast.make({ id: "copied-path", title: "Copied path", description: path })),
    FailedCopyWorktreePath: ($, { message }) => $.evolve({ error: message }),
    RequestedHistoryMenu: ($, { open }) => $.evolve({ historyOpen: open }),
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
    ClickedSettings: ($) => $.evolve({ showSettings: true, historyOpen: false }),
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

      const activeKey = active === undefined ? null : tabKey(active)
      const historyItems = history.map((thread) => ({ value: thread.threadId, label: threadTitle(thread) }))
      const toolbarItems = ["new-tab", "history", "changes", "terminal", "editor", "external-terminal", "copy-path"]
        .map((value) => ({ value }))

      return Tabs(h, {
        key: `tabs:${entry.path}`,
        props: {
          value: activeKey ?? "",
          tabs: worktreeTabs.items.map((tab) => ({ value: tabKey(tab) })),
        },
        onEmit: { Selected: ({ value }) => AppMessage.SelectedTab({ key: value }) },
        view: (tabs) =>
          tabs.root(h.div.class("app-worktree-view")).children(
            h.div.key(`tabbar:${entry.path}`).class("app-titlebar", "app-tab-bar").children(
              tabs.list(h.div.attr("aria-label", `Tabs in ${worktreeLabel(entry)}`).class("app-tab-list")).children(
                worktreeTabs.items.map((tab) => {
                  const key = tabKey(tab)
                  const isActive = key === activeKey
                  const label = tabLabel(tab)
                  return h.div.key(key).class("app-tab", isActive && "app-tab-active").children(
                    withTip(h, {
                      key: `tab:${key}`,
                      label: label.title,
                      trigger: tabs.tab({ element: h.button.class("app-tab-btn", isActive && "app-tab-btn-active"), value: key })
                        .children(
                          label.provider !== null &&
                            h.span.class("app-tab-provider").children(label.provider),
                          h.span.class("app-tab-title").children(label.title),
                          label.approvals > 0
                            ? h.span
                              .attr("aria-label", approvalsLabel(label.approvals))
                              .class("app-tab-approval-dot")
                            : label.running &&
                              h.span.attr("aria-label", "running").class("app-tab-running-dot"),
                        ),
                    }),
                    withTip(h, {
                      key: `close:${key}`,
                      label: "Close tab",
                      trigger: Button(h, { onPress: AppMessage.ClosedTab({ key }) })
                        .attr("aria-label", `Close tab ${label.title}`)
                        .class("app-icon-btn", "app-tab-close")
                        .children("×"),
                    }),
                  )
                }),
              ),
              Toolbar(h, {
                key: `actions:${entry.path}`,
                props: { items: toolbarItems },
                view: (toolbar) =>
                  toolbar.root(h.div.attr("aria-label", "Worktree actions").class("app-tab-bar-actions")).children(
                    withTip(h, {
                      key: "new-tab",
                      label: "New tab",
                      trigger: Button(h, {
                        element: toolbar.button({ element: h.button, value: "new-tab" }),
                        onPress: AppMessage.ClickedNewTab(),
                      })
                        .attr("aria-label", "New tab")
                        .class("app-icon-btn")
                        .children("+"),
                    }),
                    Menu(h, {
                      key: `history:${entry.path}`,
                      props: { open: model.historyOpen, items: historyItems, side: "bottom", align: "end", sideOffset: 6 },
                      onEmit: {
                        RequestedOpen: () => AppMessage.RequestedHistoryMenu({ open: true }),
                        RequestedClose: () => AppMessage.RequestedHistoryMenu({ open: false }),
                        Picked: ({ value }) => AppMessage.OpenedHistoryThread({ threadId: value }),
                        Highlighted: () => undefined,
                        RequestedQuery: () => undefined,
                        Settled: () => undefined,
                      },
                      view: (menu) =>
                        h.span.class("app-menu-anchor").children(
                          withTip(h, {
                            key: "history",
                            label: "Thread history",
                            trigger: Button(h, {
                              element: toolbar.button({ element: menu.trigger({ element: h.button }), value: "history" }),
                            })
                              .attr("aria-label", "Thread history")
                              .class("app-icon-btn", model.historyOpen && "app-icon-btn-active")
                              .children("◷"),
                          }),
                          menu.positioner(h.div.class("app-menu-positioner")).children(
                            menu.popup(h.div.attr("aria-label", `Threads in ${worktreeLabel(entry)}`).class("app-history-menu"))
                              .children(
                                h.p.class("app-history-heading").children(`Threads · ${worktreeLabel(entry)}`),
                                // Items are drawn only while the menu is open, so closed it adds no text to the page.
                                !model.historyOpen
                                  ? null
                                  : history.length === 0
                                  ? h.p.class("app-history-empty").children("No threads in this worktree yet")
                                  : history.map((thread) =>
                                    menu.item({ element: h.div.class("app-history-item"), value: thread.threadId }).children(
                                      h.span
                                        .class("badge", "badge-provider")
                                        .children(providerLabel(thread.provider)),
                                      h.span.class("app-history-title").children(threadTitle(thread)),
                                      (() => {
                                        const removedFrom = archivedWorktreeOf(ws, thread)
                                        return removedFrom !== undefined &&
                                          h.span
                                            .attr("title", "Kept from a deleted worktree; read-only")
                                            .class("app-history-note")
                                            .children(`deleted worktree ${removedFrom.branch}`)
                                      })(),
                                      thread.pendingApprovals.length > 0 &&
                                        h.span
                                          .class("badge", "badge-approval")
                                          .children(approvalsLabel(thread.pendingApprovals.length)),
                                      h.span
                                        .class("badge", badgeToneClass(thread.status))
                                        .children(thread.status),
                                    )
                                  ),
                              ),
                          ),
                        ),
                    }),
                    withTip(h, {
                      key: "changes",
                      label: "Git status & diff",
                      describesTrigger: true,
                      trigger: Button(h, {
                        element: toolbar.button({ element: h.button, value: "changes" }),
                        onPress: AppMessage.ClickedOpenDiff(),
                      })
                        .attr("aria-label", "Git changes")
                        .class("app-tab-action-btn", active?._tag === "Diff" && "app-icon-btn-active")
                        .children(
                          "Changes",
                          WorktreeGitBadgeNoDeps(h, {
                            key: `tab-git:${entry.path}`,
                            props: { path: entry.path, connected, variant: "tabAction" },
                          }),
                        ),
                    }),
                    withTip(h, {
                      key: "terminal",
                      label: "Toggle terminal (Ctrl+` / Cmd+J)",
                      describesTrigger: true,
                      trigger: Button(h, {
                        element: toolbar.button({ element: h.button, value: "terminal" }),
                        onPress: AppMessage.ToggledTerminal(),
                      })
                        .attr("aria-label", "Toggle terminal")
                        .attr("aria-expanded", model.terminalOpen ? "true" : "false")
                        .class("app-tab-action-btn", model.terminalOpen && "app-icon-btn-active")
                        .children("Terminal"),
                    }),
                    toolbar.separator(h.div.class("app-tab-action-divider")),
                    withTip(h, {
                      key: "editor",
                      label: `Open ${entry.path} in editor`,
                      describesTrigger: true,
                      trigger: Button(h, {
                        element: toolbar.button({ element: h.button, value: "editor" }),
                        onPress: AppMessage.ClickedOpenInEditor({ path: entry.path }),
                      })
                        .attr("aria-label", "Open in editor")
                        .class("app-tab-action-btn")
                        .children("Editor"),
                    }),
                    withTip(h, {
                      key: "external-terminal",
                      label: `Open external terminal at ${entry.path}`,
                      describesTrigger: true,
                      trigger: Button(h, {
                        element: toolbar.button({ element: h.button, value: "external-terminal" }),
                        onPress: AppMessage.ClickedOpenInTerminal({ path: entry.path }),
                      })
                        .attr("aria-label", "Open in terminal")
                        .class("app-tab-action-btn")
                        .children("Terminal ↗"),
                    }),
                    withTip(h, {
                      key: "copy-path",
                      label: `Copy path ${entry.path}`,
                      describesTrigger: true,
                      trigger: Button(h, {
                        element: toolbar.button({ element: h.button, value: "copy-path" }),
                        onPress: AppMessage.ClickedCopyWorktreePath({ path: entry.path }),
                      })
                        .attr("aria-label", "Copy worktree path")
                        .class("app-tab-action-btn")
                        .children("Copy path"),
                    }),
                  ),
              }),
            ),
            activeKey !== null &&
              tabs.panel({ element: h.div.key(`content:${entry.path}`).class("app-tab-content"), value: activeKey })
                ?.children(renderActive()),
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
          ),
      })
    }

    return withToasts(
      h,
      TooltipProvider(h, {
        props: {},
        view: () => h.div.class("app-shell").children(
      h.aside.class("app-sidebar").children(
        h.header.class("app-titlebar", "app-sidebar-header").children(
          h.h1.class("app-brand").children("ade"),
          h.span
            .attr("role", "status")
            .class("app-conn-badge", connToneClasses[statusTone])
            .children(statusLabel),
        ),
        h.div.class("app-projects-bar").children(
          h.span.class("app-projects-title").children("Projects"),
          Button(h, {
            props: { disabled: !connected || picking || adding },
            onPress: AppMessage.ClickedAddProject(),
          })
            .class("btn", "btn-secondary", "app-add-project-btn")
            .children(picking || adding ? "Adding…" : "Add project"),
        ),
        model.error !== null &&
          h.div.attr("role", "alert").class("app-sidebar-alert").children(
            h.span(model.error),
            Button(h, { onPress: AppMessage.DismissedSidebarError() })
              .class("app-btn-close")
              .attr("aria-label", "Dismiss sidebar error")
              .children("×"),
          ),
        h.nav.attr("aria-label", "Projects").class("app-project-tree").children(
          projects.length === 0 || workspace === null
            ? h.p.class("app-tree-empty").children(
              connected ? "No projects yet. Select a git repository folder to add one." : "Waiting for server…",
            )
            : projects.map((project) => {
              const collapsed = model.collapsedProjects.includes(project.cwd)
              const worktrees = worktreesForProject(workspace, project.cwd)
              const disambiguator = projectDisambiguator(project, projects)
              const approvalCount = projectPendingApprovalCount(threadsForProject(workspace, project.cwd))
              const projectName = basenameOf(project.cwd)
              const creating = model.creatingWorktrees.includes(project.cwd)

              return Collapsible(h, {
                key: project.cwd,
                props: { open: !collapsed },
                onEmit: {
                  Toggled: ({ open }) => AppMessage.ToggledProject({ cwd: project.cwd, open }),
                  Settled: () => undefined,
                },
                view: (collapsible) =>
                  collapsible.root(h.section.class("app-project-group")).children(
                    h.div.class("app-project-row").children(
                      withTip(h, {
                        key: "toggle",
                        label: project.cwd,
                        trigger: collapsible.trigger(h.button.class("app-project-toggle-btn")).children(
                          h.span
                            .attr("aria-hidden", "true")
                            .class("app-project-chevron")
                            .children(collapsed ? "▸" : "▾"),
                          h.span.class("app-project-label-group").children(
                            h.span.class("app-project-name").children(projectName),
                            disambiguator !== null &&
                              h.span.class("app-project-path-hint").children(disambiguator),
                          ),
                          collapsed &&
                            approvalCount > 0 &&
                            h.span
                              .class("badge", "badge-approval")
                              .children(approvalsLabel(approvalCount)),
                        ),
                      }),
                      h.div.class("app-project-actions").children(
                        withTip(h, {
                          key: "new-worktree",
                          label: creating ? "Creating worktree…" : "New worktree",
                          trigger: Button(h, {
                            props: { disabled: !connected || creating },
                            onPress: AppMessage.ClickedCreateWorktree({ projectCwd: project.cwd }),
                          })
                            .attr("aria-label", `New worktree in ${projectName}`)
                            .attr("aria-busy", creating ? "true" : undefined)
                            .class("app-icon-btn")
                            .children(creating ? "…" : "+"),
                        }),
                        withTip(h, {
                          key: "remove-project",
                          label: "Remove project",
                          trigger: Button(h, {
                            props: { disabled: !connected || removing },
                            onPress: AppMessage.ClickedRemoveProject({ cwd: project.cwd }),
                          })
                            .attr("aria-label", `Remove project ${projectName}`)
                            .class("app-icon-btn")
                            .children("×"),
                        }),
                      ),
                    ),
                    collapsible.panel(h.div.class("app-worktree-list"))?.children(
                      worktrees.map((entry) => {
                        const threads = threadsForWorktree(workspace, entry.path)
                        const running = threads.filter((thread) => thread.status === "running").length
                        const approvals = projectPendingApprovalCount(threads)
                        const isActive = activePath === entry.path
                        const deleting = model.removingWorktrees.includes(entry.path)
                        const label = worktreeLabel(entry)
                        return h.div
                          .key(entry.path)
                          .class("app-worktree-row")
                          .children(
                            withTip(h, {
                              key: `select:${entry.path}`,
                              label: entry.path,
                              side: "right",
                              trigger: Button(h, { onPress: AppMessage.SelectedWorktree({ path: entry.path }) })
                                .attr("aria-current", isActive ? "true" : undefined)
                                .attr("aria-busy", deleting ? "true" : undefined)
                                .class("app-worktree-item", isActive && "app-worktree-item-active")
                                .children(
                                  h.span.class("app-worktree-name").children(label),
                                  entry.isRoot &&
                                    h.span
                                      .attr("aria-label", "project folder")
                                      .class("app-worktree-star")
                                      .children("★"),
                                  h.span.class("app-worktree-meta").children(
                                    WorktreeGitBadgeNoDeps(h, {
                                      key: `sidebar-git:${entry.path}`,
                                      props: { path: entry.path, connected, variant: "sidebar" },
                                    }),
                                    approvals > 0 &&
                                      h.span
                                        .class("badge", "badge-approval")
                                        .children(approvalsLabel(approvals)),
                                    running > 0 &&
                                      h.span
                                        .class("badge", badgeToneClass("running"))
                                        .children("running"),
                                    deleting &&
                                      h.span
                                        .class("badge", badgeToneClass("idle"))
                                        .children("deleting…"),
                                  ),
                                ),
                            }),
                            !entry.isRoot &&
                              withTip(h, {
                                key: `delete:${entry.path}`,
                                label: "Delete worktree",
                                trigger: Button(h, {
                                  props: { disabled: !connected || deleting || confirming },
                                  onPress: AppMessage.ClickedRemoveWorktree({ path: entry.path }),
                                })
                                  .attr("aria-label", `Delete worktree ${label}`)
                                  .class("app-icon-btn", "app-worktree-delete-btn")
                                  .children("×"),
                              }),
                          )
                      }),
                    ),
                  ),
              })
            }),
        ),
        h.div.class("app-sidebar-footer").children(
          Button(h, { onPress: AppMessage.ClickedSettings() })
            .attr("aria-current", model.showSettings ? "page" : undefined)
            .class("app-footer-btn", model.showSettings && "app-footer-btn-active")
            .children("⚙︎ Settings"),
        ),
      ),
      h.main.class("app-main-pane").children(
        resolvedMain._tag !== "Worktree" && h.div.key("titlebar").class("app-titlebar"),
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
                  Button(h, {
                    props: { disabled: !connected || picking || adding },
                    onPress: AppMessage.ClickedAddProject(),
                  })
                    .class("btn", "btn-primary", "app-empty-state-action")
                    .children(picking || adding ? "Adding…" : "Select folder…"),
                )
            }
          },
        }),
      ),
    ),
      }),
    )
  },
}).pipe(
  // The toast stack is the app's own UI, not a domain service: every mount of the app gets it.
  Component.provide(Layer.provideMerge(ShowToast.layer, Toaster.layer)),
)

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
