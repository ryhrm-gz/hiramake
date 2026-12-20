import { expect, test } from "bun:test"
import {
  defaultSettings,
  defaultWorktreeSetup,
  emptyWorkspace,
  type FileContent,
  type GitAction,
  GitActions,
  type GitFileDiff,
  type GitFileStatus,
  type GitStatus,
  type ProjectState,
  type ProviderKind,
  type Settings,
  type TerminalInfo,
  type ThreadState,
  type WorkspaceState,
  type WorktreeState,
} from "@hiramake/protocol"
import { Effect, Layer, Stream } from "effect"
import { HttpClient, HttpClientResponse } from "effect/http"
import { Component, type View } from "effect/ui"
import {
  Checkbox,
  CheckboxEvents,
  Collapsible,
  CollapsibleEvents,
  Dialog,
  DialogEvents,
  Menu,
  MenuEvents,
  RadioGroup,
  RadioGroupEvents,
  Sortable,
  Tabs,
  TabsEvents,
} from "effect/ui/kit"
import { type Html, HtmlCommand } from "effect/ui/html"
import { HtmlLocator, HtmlPlay, HtmlScene } from "effect/ui/html/testing"
import { Locator, TestHost } from "effect/ui/testing"
import { HiramakeClient } from "../src/renderer/services/HiramakeClient"
import { AppNoDeps } from "../src/renderer/components/app/App"
import { DragPanelEdge, PanelEdgeDrag } from "../src/renderer/components/app/lib/DragPanelEdge"
import { MIN_SIDE_PANEL_WIDTH, SidePanelEvents } from "../src/renderer/components/app/lib/SidePanelModel"
import { SidePanelNoDeps } from "../src/renderer/components/app/SidePanel"
import { BranchMenuEvents, BranchMenuNoDeps } from "../src/renderer/components/app/BranchMenu"
import { buildThreadHistoryProps, ThreadHistory, ThreadHistoryEvents } from "../src/renderer/components/app/ThreadHistory"
import { RevealSelected } from "../src/renderer/components/kit/lib/RevealSelected"
import { FollowDraggedTab } from "../src/renderer/components/app/lib/FollowDraggedTab"
import { SlideReorderedTabs } from "../src/renderer/components/app/lib/SlideReorderedTabs"
import { SidebarEvents, SidebarNoDeps } from "../src/renderer/components/app/Sidebar"
import { WorktreeSetupBannerEvents, WorktreeSetupBannerNoDeps } from "../src/renderer/components/app/WorktreeSetupBanner"
import { WorktreeViewEvents, WorktreeViewNoDeps } from "../src/renderer/components/app/WorktreeView"
import {
  AddProject,
  CommandError,
  ConfirmDeleteThread,
  ConfirmRemoveProject,
  ConfirmRemoveWorktree,
  CopyText,
  CreateWorktree,
  DeleteThread,
  DiscardWorktree,
  InterruptThread,
  OpenInEditor,
  OpenInTerminal,
  PickDirectory,
  RemoveProject,
  RemoveWorktree,
  RespondToApproval,
  RunWorktreeSetup,
  SendTurn,
  SetEffort,
  SetModel,
  ShowToast,
  StartGitAction,
  StartThread,
  UpdateProjectWorktreeSetup,
  UpdateSettings,
} from "../src/renderer/services/Commands"
import { DesktopBridge } from "../src/renderer/services/DesktopBridge"
import { FilesPanelNoDeps } from "../src/renderer/components/files/FilesPanel"
import { FileTree, FileTreeEvents } from "../src/renderer/components/files/FileTree"
import { FileLines } from "../src/renderer/components/files/FileView"
import { fileQueriesLayer } from "../src/renderer/fixtures/files"
import { conflictedFile, modifiedFile, untrackedFile } from "../src/renderer/fixtures/git"
import { liveThreadsLayer, liveWorkspaceLayer } from "../src/renderer/fixtures/live"
import { sampleProviderCatalog } from "../src/renderer/fixtures/workspace"
import { DiffFileList, DiffFileListEvents } from "../src/renderer/components/git/DiffFileList"
import { DiffBodyView } from "../src/renderer/components/git/DiffView"
import { GitDiffPanelNoDeps } from "../src/renderer/components/git/GitDiffPanel"
import { GIT_OPERATION_LABELS, type GitOperation } from "../src/renderer/components/git/lib/gitOperations"
import { WorktreeBranchNoDeps } from "../src/renderer/components/git/WorktreeBranch"
import { branchGroups, uncommittedGroups } from "../src/renderer/components/git/lib/diffEntries"
import { MergeFromBase, MergeIntoBase, PullPrimaryBranches, PushBranch, RefreshAllWorktreeGit, RefreshWorktreeGit, WorktreeGitBranchChanges, WorktreeGitDiff, WorktreeGitStatus } from "../src/renderer/services/GitQueries"
import {
  NewThreadConfigRow,
  NewThreadConfigRowEvents,
  NewThreadPanel,
  NewThreadPanelEvents,
  NewThreadPanelNoDeps,
} from "../src/renderer/components/thread/NewThreadPanel"
import { providerLogos } from "../src/renderer/components/icon/ProviderLogo"
import { SelectMenu, SelectMenuEvents } from "../src/renderer/components/kit/SelectMenu"
import { ProviderModels, RefreshProviderModels } from "../src/renderer/services/ProviderQueries"
import { AgentsSection, AgentsSectionEvents } from "../src/renderer/components/settings/AgentsSection"
import { SettingsPanel, SettingsPanelNoDeps } from "../src/renderer/components/settings/SettingsPanel"
import { SettingsPanelEvents } from "../src/renderer/components/settings/lib/SettingsPanelModel"
import { DragDrawerEdge, DrawerEdgeDrag } from "../src/renderer/components/terminal/lib/DragDrawerEdge"
import { TerminalDrawerEvents } from "../src/renderer/components/terminal/lib/TerminalDrawerModel"
import { AttachTerminal } from "../src/renderer/components/terminal/lib/TerminalMounts"
import { TerminalDrawer } from "../src/renderer/components/terminal/TerminalDrawer"
import { TerminalPanelNoDeps } from "../src/renderer/components/terminal/TerminalPanel"
import { TerminalPanelEvents } from "../src/renderer/components/terminal/lib/TerminalPanelModel"
import {
  CloseTerminal,
  CreateTerminal,
  WorktreeTerminals,
} from "../src/renderer/services/TerminalQueries"
import { ApprovalCardEvents, ApprovalCardNoDeps } from "../src/renderer/components/thread/ApprovalCard"
import { PromptInput } from "../src/renderer/components/thread/PromptInput"
import { EditPrompt } from "../src/renderer/components/thread/lib/PromptEditor"
import { PromptInputEvents } from "../src/renderer/components/thread/lib/PromptInputModel"
import { ThreadComposerEvents, ThreadComposerNoDeps } from "../src/renderer/components/thread/Composer"
import { ThreadPanelNoDeps } from "../src/renderer/components/thread/ThreadPanel"
import { ThreadTimeline, TimelineItemView, TimelineList } from "../src/renderer/components/thread/Timeline"
import type { ToolCallItem } from "../src/renderer/state/Timeline"
import { PrimaryBranchMarkNoDeps } from "../src/renderer/components/git/PrimaryBranchMark"
import { WorktreeGitBadgeNoDeps } from "../src/renderer/components/git/WorktreeGitBadge"
import { loadLayout, SaveLayout } from "../src/renderer/services/LayoutStore"
import { loadOpenTabs, SaveOpenTabs } from "../src/renderer/services/OpenTabsStore"
import { SavePreferences } from "../src/renderer/services/PreferencesStore"
import { defaultLayout, type Layout } from "../src/renderer/state/Layout"
import { noOpenTabs, type OpenTabs } from "../src/renderer/state/OpenTabs"
import { defaultPreferences } from "../src/renderer/state/Preferences"
import { worktreesForProject } from "../src/renderer/state/WorkspaceState"
import { shownPrompt, typedPrompt } from "./prompt-editor"

const nth = (locator: Locator.Locator, index: number): Locator.Locator =>
  Locator.make(`${locator.description}[${index}]`, (root) => {
    const hit = locator.all(root)[index]
    return hit ? [hit] : []
  })

const findChildNode = (
  node: View.Node<any, any>,
  component: unknown,
  key?: string,
): View.Child<any, any> | undefined => {
  if (node._tag === "Child") {
    if (node.component === component && (key === undefined || node.key === key)) return node
    if (node.slots !== undefined) {
      for (const slot of Object.values(node.slots)) {
        if (!Array.isArray(slot)) continue
        for (const child of slot) {
          const hit = findChildNode(child as View.Node<any, any>, component, key)
          if (hit !== undefined) return hit
        }
      }
    }
    return undefined
  }
  if (node._tag === "Element") {
    for (const child of node.children) {
      const hit = findChildNode(child, component, key)
      if (hit !== undefined) return hit
    }
  }
  return undefined
}

const childProps = <C>(
  s: { readonly view: View.Node<any, any> },
  component: C,
  key?: string,
): Component.Props<C> => {
  const hit = findChildNode(s.view, component, key)
  if (hit === undefined) {
    throw new Error(`Expected child ${String(key ?? "")} to exist in view`)
  }
  return hit.props as Component.Props<C>
}

const hasChild = (s: { readonly view: View.Node<any, any> }, component: unknown, key?: string): boolean =>
  findChildNode(s.view, component, key) !== undefined

/** Whether the App has the worktree's terminal drawer open. Closed, the drawer does not place the panel it is given. */
const drawerOpen = (s: { readonly view: View.Node<any, any> }, path: string): boolean =>
  childProps(s, TerminalDrawer, `terminal-drawer:${path}`).open

/** What the App keeps bound for the side panel of each worktree visited. */
const sidePanelChildren = (...paths: ReadonlyArray<string>) => ({ files: paths, changes: paths })

/** A button of the rail under the side panel's toggle, which is there while the panel is closed. */
const railButton = (name: string) =>
  HtmlLocator.role("button", { name }).pipe(Locator.inside(HtmlLocator.role("toolbar", { name: "Worktree のツール" })))

/** A timeline row with its tool call opened: only then is the call's body drawn. */
const openedToolCall = (props: { readonly item: ToolCallItem; readonly provider: ProviderKind; readonly cwd: string }) =>
  Effect.map(HtmlScene.make(TimelineItemView, props), (s) => s.fire(toolCallFold, "toggle", { open: true }))

const toolCallFold = Locator.testId("tool-call")

interface SceneOfSelects {
  givenChild(child: typeof SelectMenu, key: string, model: unknown): unknown
  all(locator: Locator.Locator): ReadonlyArray<Locator.Node>
}

/** The values a kit select offers, read by opening it for one render. */
const selectValues = (s: SceneOfSelects, key: string, name: string): ReadonlyArray<string> => {
  s.givenChild(SelectMenu, key, { open: true })
  const values = s.all(HtmlLocator.role("option").pipe(Locator.inside(HtmlLocator.role("listbox", { name }))))
    .map((node) => String(node.attrs?.["data-value"]))
  s.givenChild(SelectMenu, key, { open: false })
  return values
}

/** The value of the option a kit select has selected. */
const selectedValue = (s: SceneOfSelects, key: string, name: string): string | undefined => {
  s.givenChild(SelectMenu, key, { open: true })
  const selected = s.all(
    HtmlLocator.role("option").pipe(Locator.inside(HtmlLocator.role("listbox", { name }))),
  ).find((node) => node.attrs?.["aria-selected"] === "true")
  s.givenChild(SelectMenu, key, { open: false })
  return selected === undefined ? undefined : String(selected.attrs?.["data-value"])
}

/** A kit select's trigger shows the picked option's label, then its chevron. */
const showing = (label: string) => new RegExp(`^${label.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")}$`)

const pick = (value: string) => SelectMenuEvents.Picked({ value })

const toggled = (checked: boolean) => CheckboxEvents.Toggled({ checked })

const openMenu = MenuEvents.RequestedOpen({ reason: "trigger-press", triggerId: null })
const pickItem = (value: string) => MenuEvents.Picked({ value })
const closeDialog = DialogEvents.RequestedClose({ reason: "close-press" })
const selectTab = (value: string) => TabsEvents.Selected({ value, activationDirection: "none" })
const toggleOpen = (open: boolean) => CollapsibleEvents.Toggled({ open, reason: "trigger-press" })

/** Its id is its folder, as a worktree's. */
const makeProject = (cwd: string, overrides: Partial<ProjectState> = {}): ProjectState => ({
  projectId: cwd,
  cwd,
  branch: "main",
  worktreeSetup: defaultWorktreeSetup,
  addedSeq: 1,
  addedAt: "2026-12-13T10:00:00.000Z",
  removed: false,
  ...overrides,
})

const makeWorkspace = (overrides: Partial<WorkspaceState> = {}): WorkspaceState => ({
  ...emptyWorkspace,
  ...overrides,
})

const makeWorktree = (path: string, projectId: string, branch: string, createdSeq = 2): WorktreeState => ({
  worktreeId: path,
  projectId,
  path,
  branch,
  setup: null,
  createdSeq,
  createdAt: "2026-12-13T10:00:02.000Z",
  removed: false,
})

const userMessage = (text: string) => ({
  _tag: "UserMessage" as const,
  id: `msg-${text}`,
  turnId: "turn-1",
  text,
  attachments: [],
  at: "2026-12-13T10:00:03.000Z",
})

const makeThread = (overrides: Partial<ThreadState> = {}): ThreadState => ({
  threadId: "t1",
  projectId: overrides.cwd ?? "/Users/me/hiramake",
  worktreeId: null,
  title: null,
  provider: "claude",
  cwd: "/Users/me/hiramake",
  model: "claude-sonnet-4-5",
  effort: null,
  permissionMode: "default",
  permissionModeSeq: 1,
  gitAction: null,
  providerSessionId: "ps-1",
  status: "idle",
  activeTurnId: null,
  stopped: false,
  createdSeq: 1,
  startedAt: "2026-12-13T10:00:01.000Z",
  updatedAt: "2026-12-13T10:00:01.000Z",
  lastSeq: 1,
  pendingApprovals: [],
  ...overrides,
})

const makeGitStatus = (path: string, overrides: Partial<GitStatus> = {}): GitStatus => {
  const files = overrides.files ?? []
  return {
    path,
    branch: "main",
    headOid: "0123456789abcdef0123456789abcdef01234567",
    detached: false,
    upstream: null,
    ahead: 0,
    behind: 0,
    primaryBranch: null,
    baseBranch: null,
    commitsAheadOfBase: 0,
    commitsBehindBase: 0,
    push: null,
    files,
    totalFiles: overrides.totalFiles ?? files.length,
    filesTruncated: overrides.filesTruncated ?? false,
    ...overrides,
  }
}

const unusedGitLayers = Layer.mergeAll(
  fileQueriesLayer({ contents: {} }),
  WorktreeGitStatus.toLayer(({ path }) => Effect.succeed(makeGitStatus(path))),
  WorktreeGitBranchChanges.toLayer(() => Effect.die("unused")),
  WorktreeGitDiff.toLayer(({ path, file, scope }) =>
    Effect.succeed({ path, file, scope, patch: "", binary: false, truncated: false })
  ),
  StartGitAction.toLayer(() => Effect.die("unused")),
  PushBranch.toLayer(() => Effect.die("unused")),
  MergeFromBase.toLayer(() => Effect.die("unused")),
  MergeIntoBase.toLayer(() => Effect.die("unused")),
  RefreshWorktreeGit.toLayer(() => Effect.void),
  RefreshAllWorktreeGit.toLayer(() => Effect.void),
  PullPrimaryBranches.toLayer(() => Effect.void),
  OpenInEditor.toLayer(({ path }) => Effect.succeed({ path })),
  OpenInTerminal.toLayer(({ path }) => Effect.succeed({ path })),
  CopyText.toLayer(({ text }) => Effect.succeed({ text })),
  SavePreferences.toLayer(() => Effect.void),
  SaveOpenTabs.toLayer(() => Effect.void),
  SaveLayout.toLayer(() => Effect.void),
)

const unusedTerminalLayers = Layer.mergeAll(
  WorktreeTerminals.toLayer(() => Effect.succeed([])),
  CreateTerminal.toLayer(() => Effect.die("unused")),
  CloseTerminal.toLayer(() => Effect.die("unused")),
)

const makeTerminalInfo = (terminalId: string, overrides: Partial<TerminalInfo> = {}): TerminalInfo => ({
  terminalId,
  cwd: "/tmp/repo",
  shell: "/bin/zsh",
  title: "zsh",
  cols: 80,
  rows: 24,
  status: "running",
  exitCode: null,
  createdAt: "2026-12-13T10:00:00.000Z",
  ...overrides,
})

test("App shows initial connecting state before workspace loads", () => {
  Effect.gen(function*() {
    const s = yield* HtmlScene.make(AppNoDeps, {})
    s.keepPending("workspace")
      .keepPending("providerModels")
      .expect(HtmlLocator.role("heading", { name: "サーバーに接続中" })).toExist()
    expect(childProps(s, SidebarNoDeps)).toMatchObject({
      connected: false,
      addingProject: false,
      projects: [],
    })
  }).pipe(Effect.scoped, Effect.runSync)
})

test("SidebarNoDeps renders project tree, badges, errors, and emits actions", () => {
  const baseProps: Component.Props<typeof SidebarNoDeps> = {
    connected: true,
    projects: [
      {
        cwd: "/Users/me/hiramake",
        name: "hiramake",
        disambiguator: null,
        collapsed: false,
        creating: false,
        approvalCount: 1,
        worktrees: [
          {
            path: "/Users/me/hiramake",
            label: "main",
            branch: "main",
            unnamed: false,
            isRoot: true,
            runningCount: 0,
            approvalCount: 0,
            deleting: false,
          },
          {
            path: "/Users/me/hiramake/hiramake/k3j9x2",
            label: "fix/sidebar",
            branch: "fix/sidebar",
            unnamed: false,
            isRoot: false,
            runningCount: 1,
            approvalCount: 1,
            deleting: false,
          },
        ],
      },
      {
        cwd: "/Users/me/other",
        name: "other",
        disambiguator: null,
        collapsed: false,
        creating: false,
        approvalCount: 0,
        worktrees: [
          {
            path: "/Users/me/other",
            label: "develop",
            branch: "develop",
            unnamed: false,
            isRoot: true,
            runningCount: 0,
            approvalCount: 0,
            deleting: false,
          },
        ],
      },
    ],
    activePath: "/Users/me/hiramake/hiramake/k3j9x2",
    error: null,
    addingProject: false,
    removingProject: false,
    confirmingRemoval: false,
  }

  Effect.gen(function*() {
    const s = yield* HtmlScene.make(SidebarNoDeps, {
      ...baseProps,
      connected: false,
      projects: [],
    })
    s.expect(HtmlLocator.role("button", { name: "プロジェクトを追加" })).toBeDisabled()

    const hiramakeToggle = HtmlLocator.role("button", { name: /^hiramake(?:$|承認)/ })
    const worktreeRow = HtmlLocator.role("button", { name: /^fix\/sidebar/ })

    s.props(baseProps)
      .expect(HtmlLocator.role("button", { name: "プロジェクトを追加" })).toBeDisabled(false)
      .expect(hiramakeToggle).toHaveAttribute("aria-expanded", "true")
      .expect(worktreeRow).toHaveAttribute("aria-current", "true")
      .expect(HtmlLocator.role("button", { name: /^develop/ })).toExist()
      .expect(HtmlLocator.role("button", { name: /^Worktree main を削除/ })).toBeAbsent()
      .expect(Locator.text("承認待ち 1")).toExist()
      .expect(Locator.text("実行中")).toExist()
      .click(HtmlLocator.role("button", { name: "プロジェクトを追加" }))
      .emitted(SidebarEvents.ClickedAddProject())
      .childEmit(Collapsible, "/Users/me/hiramake", toggleOpen(false))
      .emitted(SidebarEvents.ToggledProject({ cwd: "/Users/me/hiramake", open: false }))

    // Collapsed project hides worktree rows and keeps the project-level approval badge
    s.props({
      ...baseProps,
      projects: [
        { ...baseProps.projects[0]!, collapsed: true, creating: true },
        baseProps.projects[1]!,
      ],
      error: "Git リポジトリではありません — 先に `git init` を実行してください (/Users/me/plain)",
      activePath: null,
    })
      .expect(hiramakeToggle).toHaveAttribute("aria-expanded", "false")
      .expect(worktreeRow).toBeAbsent()
      .expect(Locator.text("承認待ち 1")).toExist()
      .expect(HtmlLocator.role("button", { name: "hiramake に新しい Worktree を作成" })).toBeDisabled()
      .expect(HtmlLocator.role("alert")).toHaveText(/Git リポジトリではありません/)
      .click(HtmlLocator.role("button", { name: "サイドバーのエラーを閉じる" }))
      .emitted(SidebarEvents.DismissedError())
      .click(HtmlLocator.role("button", { name: /設定/ }))
      .emitted(SidebarEvents.ClickedSettings())
      .click(HtmlLocator.role("button", { name: "プロジェクト hiramake を削除" }))
      .emitted(SidebarEvents.ClickedRemoveProject({ cwd: "/Users/me/hiramake" }))

    // A worktree whose branch has no name yet is dimmed
    const named = baseProps.projects[0]!.worktrees[1]!
    s.props({
        ...baseProps,
        projects: [{ ...baseProps.projects[0]!, worktrees: [named, { ...named, path: "/wt/new", label: "新しいワークツリー", unnamed: true }] }],
      })
      .expect(Locator.text("新しいワークツリー")).toHaveAttribute("class", "min-w-0 truncate text-tx-2")
      .expect(Locator.text("fix/sidebar")).toHaveAttribute("class", "min-w-0 truncate")

    // Deleting worktree disables delete button and displays deleting badge
    s.props({
      ...baseProps,
      projects: [
        {
          ...baseProps.projects[0]!,
          worktrees: [
            baseProps.projects[0]!.worktrees[0]!,
            { ...baseProps.projects[0]!.worktrees[1]!, deleting: true },
          ],
        },
        baseProps.projects[1]!,
      ],
    })
      .expect(HtmlLocator.role("button", { name: "Worktree fix/sidebar を削除" })).toBeDisabled()
      .expect(Locator.text("削除中…")).toExist()
  }).pipe(Effect.scoped, Effect.runSync)
})

test("App shows empty state when connected with no projects, and adds a project via folder picker", () => {
  Effect.gen(function*() {
    const s = yield* HtmlScene.make(AppNoDeps, {})
    const selectFolderBtn = HtmlLocator.role("button", { name: "フォルダを選択…" })

    s.loaded("workspace", emptyWorkspace)
      .loaded("providerModels", { providers: sampleProviderCatalog })
      .expect(HtmlLocator.role("heading", { name: "プロジェクトがまだありません" })).toExist()
      .expect(selectFolderBtn).toBeDisabled(false)
      .click(selectFolderBtn)
      .expectExact(PickDirectory)
      .resolve(PickDirectory, null)
      .expectNone()
      .childEmit(SidebarNoDeps, SidebarEvents.ClickedAddProject())
      .expectExact(PickDirectory)
      .resolve(PickDirectory, "/Users/me/project")
      .expectExact(AddProject)
    expect(s.pending[0]?.command.args).toEqual({ cwd: "/Users/me/project" })

    s.resolve(AddProject, { cwd: "/Users/me/project", seq: 1 })
      .resolve(SaveLayout, Component.noop)
      .expect(HtmlLocator.role("heading", { name: "読み込み中…" })).toExist()

    const updatedWorkspace = makeWorkspace({
      lastSeq: 1,
      projects: new Map([["/Users/me/project", makeProject("/Users/me/project", { addedSeq: 1 })]]),
    })
    // The new project's folder is selected and opens to a new-thread tab
    s.loaded("workspace", updatedWorkspace)
      .expectBound({ newThreads: ["auto:/Users/me/project"], ...sidePanelChildren("/Users/me/project") })
    expect(childProps(s, SidebarNoDeps)).toMatchObject({
      connected: true,
      activePath: "/Users/me/project",
    })
    expect(childProps(s, WorktreeViewNoDeps, "worktree:/Users/me/project")).toMatchObject({
      activeKey: "auto:/Users/me/project",
      tabs: [{ key: "auto:/Users/me/project", title: "新しいスレッド" }],
    })
  }).pipe(Effect.scoped, Effect.runSync)
})

test("App shows a git error when the picked folder is not a repository", () => {
  Effect.gen(function*() {
    const s = yield* HtmlScene.make(AppNoDeps, {})
    s.loaded("workspace", emptyWorkspace)
      .loaded("providerModels", { providers: sampleProviderCatalog })
      .childEmit(SidebarNoDeps, SidebarEvents.ClickedAddProject())
      .resolve(PickDirectory, "/Users/me/plain")
      .fail(AddProject, new CommandError({ message: "Git リポジトリではありません — 先に `git init` を実行してください (/Users/me/plain)" }))
    expect(childProps(s, SidebarNoDeps).error).toMatch(/Git リポジトリではありません/)
    s.childEmit(SidebarNoDeps, SidebarEvents.DismissedError())
    expect(childProps(s, SidebarNoDeps).error).toBeNull()
  }).pipe(Effect.scoped, Effect.runSync)
})

test("App lists worktrees under projects, creates one with '+', collapses, and removes the project", () => {
  const t1 = makeThread({
    threadId: "t1",
    projectId: "/Users/me/hiramake", worktreeId: "/Users/me/hiramake/hiramake/k3j9x2", cwd: "/Users/me/hiramake/hiramake/k3j9x2",
    status: "running",
    createdSeq: 3,
    title: "Fix sidebar bug",
    pendingApprovals: [
      {
        requestId: "req-1",
        toolName: "Bash",
        inputJson: '{"command":"ls"}',
        reason: null,
        at: "2026-12-13T10:00:05.000Z",
      },
    ],
  })
  const workspace = makeWorkspace({
    lastSeq: 5,
    projects: new Map([
      ["/Users/me/hiramake", makeProject("/Users/me/hiramake", { addedSeq: 1 })],
      ["/Users/me/other", makeProject("/Users/me/other", { addedSeq: 4, branch: "develop" })],
    ]),
    worktrees: new Map([
      ["/Users/me/hiramake/hiramake/k3j9x2", makeWorktree("/Users/me/hiramake/hiramake/k3j9x2", "/Users/me/hiramake", "fix/sidebar")],
    ]),
    threads: new Map([[t1.threadId, t1]]),
  })

  Effect.gen(function*() {
    const s = yield* HtmlScene.make(AppNoDeps, {})

    // The worktree with the most recent thread is shown first
    s.loaded("workspace", workspace)
      .loaded("providerModels", { providers: sampleProviderCatalog })
    expect(childProps(s, SidebarNoDeps)).toMatchObject({
      activePath: "/Users/me/hiramake/hiramake/k3j9x2",
      projects: [
        {
          cwd: "/Users/me/hiramake",
          collapsed: false,
          approvalCount: 1,
          worktrees: [
            { path: "/Users/me/hiramake", label: "main", isRoot: true },
            { path: "/Users/me/hiramake/hiramake/k3j9x2", label: "fix/sidebar", unnamed: false, runningCount: 1, approvalCount: 1 },
          ],
        },
        { cwd: "/Users/me/other", worktrees: [{ label: "develop" }] },
      ],
    })

    s.childEmit(SidebarNoDeps, SidebarEvents.ToggledProject({ cwd: "/Users/me/hiramake", open: false }))
      .expectExact(SaveLayout)
    expect(s.pending[0]?.command.args).toEqual({ layout: { ...defaultLayout, collapsedProjects: ["/Users/me/hiramake"] } })
    s.resolve(SaveLayout, Component.noop)
    expect(childProps(s, SidebarNoDeps).projects[0]?.collapsed).toBe(true)
    s.childEmit(SidebarNoDeps, SidebarEvents.ToggledProject({ cwd: "/Users/me/hiramake", open: true }))
      .resolve(SaveLayout, Component.noop)
    expect(childProps(s, SidebarNoDeps).projects[0]?.collapsed).toBe(false)

    // '+' creates a worktree; it is selected once the event stream catches up
    s.childEmit(SidebarNoDeps, SidebarEvents.ClickedCreateWorktree({ projectCwd: "/Users/me/hiramake" }))
      .expectExact(CreateWorktree)
    expect(s.pending[0]?.command.args).toEqual({ projectCwd: "/Users/me/hiramake" })
    expect(childProps(s, SidebarNoDeps).projects[0]?.creating).toBe(true)

    s.resolve(CreateWorktree, { path: "/Users/me/hiramake/hiramake/new1", branch: "new1", seq: 6 })
      .resolve(SaveLayout, Component.noop)
      .expect(HtmlLocator.role("heading", { name: "読み込み中…" })).toExist()
      .loaded(
        "workspace",
        makeWorkspace({
          ...workspace,
          lastSeq: 6,
          worktrees: new Map([
            ...workspace.worktrees,
            ["/Users/me/hiramake/hiramake/new1", makeWorktree("/Users/me/hiramake/hiramake/new1", "/Users/me/hiramake", "new1", 6)],
          ]),
        }),
      )
      // The worktree shown before keeps its composer bound, so its draft survives
      .expectBound({
        newThreads: ["auto:/Users/me/hiramake/hiramake/k3j9x2", "auto:/Users/me/hiramake/hiramake/new1"],
        ...sidePanelChildren("/Users/me/hiramake/hiramake/k3j9x2", "/Users/me/hiramake/hiramake/new1"),
      })
    expect(childProps(s, SidebarNoDeps).activePath).toBe("/Users/me/hiramake/hiramake/new1")
    expect(childProps(s, SidebarNoDeps).projects[0]?.creating).toBe(false)
    expect(childProps(s, SidebarNoDeps).projects[0]?.worktrees[1]).toMatchObject({ label: "新しいワークツリー", unnamed: true })
    expect(childProps(s, WorktreeViewNoDeps, "worktree:/Users/me/hiramake/hiramake/new1")).toMatchObject({
      activeKey: "auto:/Users/me/hiramake/hiramake/new1",
    })

    s.childEmit(SidebarNoDeps, SidebarEvents.ClickedRemoveProject({ cwd: "/Users/me/hiramake" }))
      .expectExact(ConfirmRemoveProject)
    expect(s.pending[0]?.command.args).toEqual({ name: "hiramake" })
    expect(childProps(s, SidebarNoDeps).confirmingRemoval).toBe(true)

    // Cancelling does nothing
    s.resolve(ConfirmRemoveProject, false)
      .expectNone()
      .childEmit(SidebarNoDeps, SidebarEvents.ClickedRemoveProject({ cwd: "/Users/me/hiramake" }))
      .resolve(ConfirmRemoveProject, true)
      .expectExact(RemoveProject)
    expect(s.pending[0]?.command.args).toEqual({ cwd: "/Users/me/hiramake" })
    s.resolve(RemoveProject, { cwd: "/Users/me/hiramake" })
      .resolve(SaveOpenTabs, Component.noop)
      .resolve(SaveLayout, Component.noop)
  }).pipe(Effect.scoped, Effect.runSync)
})

test("App shows a worktree creation failure in the sidebar", () => {
  const workspace = makeWorkspace({
    lastSeq: 1,
    projects: new Map([["/Users/me/hiramake", makeProject("/Users/me/hiramake")]]),
  })
  Effect.gen(function*() {
    const s = yield* HtmlScene.make(AppNoDeps, {})
    s.loaded("workspace", workspace)
      .loaded("providerModels", { providers: sampleProviderCatalog })
      .childEmit(SidebarNoDeps, SidebarEvents.ClickedCreateWorktree({ projectCwd: "/Users/me/hiramake" }))
      .fail(CreateWorktree, new CommandError({ message: "Worktree を作成できませんでした: fatal: invalid reference: HEAD" }))
    expect(childProps(s, SidebarNoDeps).error).toMatch(/invalid reference/)
    expect(childProps(s, SidebarNoDeps).activePath).toBe("/Users/me/hiramake")
  }).pipe(Effect.scoped, Effect.runSync)
})

test("WorktreeViewNoDeps renders tabs and slot content", () => {
  const props: Component.Props<typeof WorktreeViewNoDeps> = {
    entryPath: "/Users/me/hiramake",
    entryLabel: "main",
    activeKey: "t-old",
    tabs: [
      { key: "t-old", title: "Earlier task", provider: "claude", running: false, approvals: 0 },
      { key: "t-recent", title: "Latest task", provider: "antigravity", running: true, approvals: 1 },
    ],
    sidebarOpen: true,
  }

  Effect.gen(function*() {
    const s = yield* HtmlScene.make(WorktreeViewNoDeps, props, {
      slots: (h) => ({
        content: h.div.attr("data-testid", "slot-panel").children("Active panel"),
        branch: h.div.attr("data-testid", "slot-branch").children("main"),
        rail: h.div.attr("data-testid", "slot-rail").children("tools"),
      }),
    })

    s.expectMount(Sortable.TrackDrag({ orientation: "horizontal" }))
      .expectMount(FollowDraggedTab())
      .expectMount(SlideReorderedTabs())
      .expectMount(RevealSelected({ selected: true, label: "Earlier task" }))
      .expectMount(RevealSelected({ selected: false, label: "Latest task" }))
      .expect(HtmlLocator.role("img", { name: "Claude" })).toExist()
      .expect(HtmlLocator.role("img", { name: "Antigravity" })).toExist()
      .expect(HtmlLocator.role("tab", { name: /Earlier task/ })).toHaveAttribute("aria-selected", "true")
      .expect(HtmlLocator.role("tab", { name: /Latest task/ })).toHaveAttribute("aria-selected", "false")
      .expect(Locator.testId("slot-panel")).toHaveText("Active panel")
      .expect(Locator.testId("slot-branch")).toHaveText("main")
      .expect(Locator.testId("slot-rail")).toHaveText("tools")
      .click(HtmlLocator.role("button", { name: "新しいタブ" }))
      .emitted(WorktreeViewEvents.ClickedNewTab())
      .click(HtmlLocator.role("button", { name: "タブ「Earlier task」を閉じる" }))
      .emitted(WorktreeViewEvents.ClosedTab({ key: "t-old" }))
      // The tab that becomes active is the one scrolled into view
      .props({ ...props, activeKey: "t-recent" })
      .expectMount(RevealSelected({ selected: false, label: "Earlier task" }))
      .expectMount(RevealSelected({ selected: true, label: "Latest task" }))
  }).pipe(Effect.scoped, Effect.runSync)
})

test("BranchMenu shows the uncommitted lines, and what can be done with the worktree", () => {
  const path = "/Users/me/hiramake"
  const file = { origPath: null, staged: null, unstaged: "modified", stagedAdditions: null, stagedDeletions: null, binary: false } as const
  const trigger = HtmlLocator.role("button")
  Effect.gen(function*() {
    const s = yield* HtmlScene.make(BranchMenuNoDeps, { path, connected: true, running: null })
    // Until git's status is read, there are no counts
    s.expect(trigger).toHaveText("")
      .loaded("status", makeGitStatus(path, {
        files: [
          { ...file, path: "a.ts", unstagedAdditions: 5, unstagedDeletions: 1 },
          { ...file, path: "b.ts", staged: "modified", stagedAdditions: 2, stagedDeletions: 0, unstagedAdditions: 3, unstagedDeletions: 0 },
        ],
      }))
      .expect(trigger).toHaveText("未コミットの変更+10−1コミット可能")
      .expect(HtmlLocator.role("menuitem")).toBeAbsent()
      .childEmit(Menu, "menu", openMenu)
    expect(s.all(HtmlLocator.role("menuitem")).map((item) => Locator.textOf(item))).toEqual([
      "コミット",
      "コミットしてプッシュ",
      "プッシュ",
      "変更2",
      "エディターで開く",
      "ターミナルで開く",
      "パスをコピー",
    ])
    s.childEmit(Menu, "menu", pickItem("commit"))
      .emitted(BranchMenuEvents.PickedGitOperation({ operation: "commit" }))
      .childEmit(Menu, "menu", pickItem("push"))
      .emitted(BranchMenuEvents.PickedGitOperation({ operation: "push" }))
      .childEmit(Menu, "menu", pickItem("changes"))
      .emitted(BranchMenuEvents.ClickedChanges())
      .childEmit(Menu, "menu", pickItem("editor"))
      .emitted(BranchMenuEvents.ClickedOpenInEditor())
      .childEmit(Menu, "menu", pickItem("terminal"))
      .emitted(BranchMenuEvents.ClickedOpenInTerminal())
      .childEmit(Menu, "menu", pickItem("copy-path"))
      .emitted(BranchMenuEvents.ClickedCopyPath())

    s.loaded("status", makeGitStatus(path)).expect(trigger).toHaveText("変更なし")
  }).pipe(Effect.scoped, Effect.runSync)
})

test("BranchMenu marks changes that can be committed, and offers the commit only then", () => {
  const path = "/Users/me/hiramake"
  const props = { path, connected: true, running: null }
  const trigger = HtmlLocator.role("button")
  const commit = HtmlLocator.role("menuitem", { name: /^コミット(?!して)/ })
  const status = (...files: ReadonlyArray<GitFileStatus>) => makeGitStatus(path, { files })
  Effect.gen(function*() {
    const s = yield* HtmlScene.make(BranchMenuNoDeps, props)
    const expectCommit = (label: string, text: string, enabled: boolean) => {
      s.expect(trigger).toHaveText(label).expect(commit).toHaveText(text)
      s.expect(commit).toHaveAttribute("aria-disabled", enabled ? false : "true")
    }
    s.loaded("status", status()).childEmit(Menu, "menu", openMenu)
    expectCommit("変更なし", "コミット", false)

    const changed = status(modifiedFile("a.ts", 2, 0), untrackedFile("b.ts", 3))
    s.loaded("status", changed)
    expectCommit("未コミットの変更+5−0コミット可能", "コミット", true)
    s.props({ ...props, connected: false })
    expectCommit("", "コミット", false)
    s.props({ ...props, running: "commit" }).loaded("status", changed)
    expectCommit("未コミットの変更+5−0コミット中…", "コミット実行中…", false)

    s.props(props).loaded("status", status(modifiedFile("a.ts", 2, 0), conflictedFile("c.ts")))
    expectCommit("未コミットの変更+14−4競合あり", "コミット競合を解決してください", false)
  }).pipe(Effect.scoped, Effect.runSync)
})

test("BranchMenu marks a branch with commits to push once there is nothing to commit", () => {
  const path = "/Users/me/hiramake"
  const props = { path, connected: true, running: null }
  const trigger = HtmlLocator.role("button")
  const push = HtmlLocator.role("menuitem", { name: /^プッシュ/ })
  Effect.gen(function*() {
    const s = yield* HtmlScene.make(BranchMenuNoDeps, props)
    const expectPush = (overrides: Partial<GitStatus>, label: string, text: string, enabled: boolean) =>
      s.loaded("status", makeGitStatus(path, overrides))
        .expect(trigger).toHaveText(label)
        .expect(push).toHaveText(text)
        .expect(push).toHaveAttribute("aria-disabled", enabled ? false : "true")
    s.loaded("status", makeGitStatus(path)).childEmit(Menu, "menu", openMenu)
    expectPush({}, "変更なし", "プッシュ", false)
    expectPush({ push: { remote: "origin", ahead: 0, behind: 0 } }, "変更なし", "プッシュ", false)
    expectPush({ push: { remote: "origin", ahead: 1, behind: 2 } }, "変更なし", "プッシュリモートが 2 件先行", false)
    const ahead = { push: { remote: "origin", ahead: 3, behind: 0 } }
    expectPush(ahead, "変更なしプッシュ可能", "プッシュ↑3", true)
    expectPush({ ...ahead, files: [modifiedFile("a.ts", 2, 0)] }, "未コミットの変更+2−0↑3コミット可能", "プッシュ↑3", true)
    s.props({ ...props, running: "push" })
    expectPush(ahead, "変更なしプッシュ中…", "プッシュ実行中…", false)
  }).pipe(Effect.scoped, Effect.runSync)
})

test("BranchMenu offers the merge into the base branch, and marks it once there is nothing to push", () => {
  const path = "/Users/me/wt/feat"
  const trigger = HtmlLocator.role("button")
  const merge = HtmlLocator.role("menuitem", { name: /にマージ/ })
  Effect.gen(function*() {
    const s = yield* HtmlScene.make(BranchMenuNoDeps, { path, connected: true, running: null })
    const load = (overrides: Partial<GitStatus>) => s.loaded("status", makeGitStatus(path, { branch: "feat", ...overrides }))
    // A project's own folder has no base branch
    load({}).childEmit(Menu, "menu", openMenu).expect(merge).toBeAbsent()
    load({ baseBranch: "main" })
      .expect(trigger).toHaveText("変更なし")
      .expect(merge).toHaveText("main にマージ")
      .expect(merge).toHaveAttribute("aria-disabled", "true")
    const ahead = { baseBranch: "main", commitsAheadOfBase: 2 }
    load({ ...ahead, push: { remote: "origin", ahead: 2, behind: 0 } })
      .expect(trigger).toHaveText("変更なしプッシュ可能")
      .expect(merge).toHaveText("main にマージ2 コミット")
      .expect(merge).toHaveAttribute("aria-disabled", false)
    load(ahead).expect(trigger).toHaveText("変更なしマージ可能")
      .childEmit(Menu, "menu", pickItem("mergeIntoBase"))
      .emitted(BranchMenuEvents.PickedGitOperation({ operation: "mergeIntoBase" }))
    s.props({ path, connected: true, running: "mergeIntoBase" })
    load(ahead).expect(trigger).toHaveText("変更なしマージ中…")
      .expect(merge).toHaveAttribute("aria-disabled", "true")
  }).pipe(Effect.scoped, Effect.runSync)
})

test("BranchMenu offers to take in the base branch, and marks it once nothing else is next", () => {
  const path = "/Users/me/wt/feat"
  const trigger = HtmlLocator.role("button")
  const takeIn = HtmlLocator.role("menuitem", { name: /を取り込む/ })
  Effect.gen(function*() {
    const s = yield* HtmlScene.make(BranchMenuNoDeps, { path, connected: true, running: null })
    const load = (overrides: Partial<GitStatus>) => s.loaded("status", makeGitStatus(path, { branch: "feat", ...overrides }))
    load({}).childEmit(Menu, "menu", openMenu).expect(takeIn).toBeAbsent()
    load({ baseBranch: "main" })
      .expect(takeIn).toHaveText("main を取り込む")
      .expect(takeIn).toHaveAttribute("aria-disabled", "true")
    const behind = { baseBranch: "main", commitsBehindBase: 3 }
    load(behind)
      .expect(trigger).toHaveText("変更なし取り込み可能")
      .expect(takeIn).toHaveText("main を取り込む↓3")
      .expect(takeIn).toHaveAttribute("aria-disabled", false)
      .childEmit(Menu, "menu", pickItem("mergeFromBase"))
      .emitted(BranchMenuEvents.PickedGitOperation({ operation: "mergeFromBase" }))
    load({ ...behind, commitsAheadOfBase: 2 }).expect(trigger).toHaveText("変更なし↓3マージ可能")
    const push = { remote: "origin", ahead: 1, behind: 0 }
    load({ ...behind, push }).expect(trigger).toHaveText("変更なし↓3プッシュ可能")
    load({ ...behind, push, files: [modifiedFile("a.ts", 2, 0)] })
      .expect(trigger).toHaveText("未コミットの変更+2−0↑1↓3コミット可能")
      .expect(takeIn).toHaveAttribute("aria-disabled", false)
    load({ ...behind, files: [conflictedFile("a.ts")] }).expect(takeIn).toHaveAttribute("aria-disabled", "true")
    s.props({ path, connected: true, running: "mergeFromBase" })
    load(behind).expect(trigger).toHaveText("変更なし取り込み中…")
      .expect(takeIn).toHaveText("main を取り込む実行中…")
  }).pipe(Effect.scoped, Effect.runSync)
})

test("BranchMenu offers a pull request, a commit that is pushed at once and a resolution where they apply", () => {
  const path = "/Users/me/wt/feat"
  const item = (name: string | RegExp) => HtmlLocator.role("menuitem", { name })
  const both = item("コミットしてプッシュ")
  const pullRequest = item("PR を作成")
  const resolve = item(/^競合を解決/)
  Effect.gen(function*() {
    const s = yield* HtmlScene.make(BranchMenuNoDeps, { path, connected: true, running: null })
    const load = (overrides: Partial<GitStatus>) => s.loaded("status", makeGitStatus(path, { branch: "feat", ...overrides }))
    const disabled = (value: boolean) => ["aria-disabled", value ? "true" : false] as const
    const push = { remote: "origin", ahead: 0, behind: 0 }
    const files = [modifiedFile("a.ts", 2, 0)]
    load({ files }).childEmit(Menu, "menu", openMenu)
      .expect(both).toHaveAttribute(...disabled(true))
      .expect(pullRequest).toBeAbsent()
      .expect(resolve).toBeAbsent()
    load({ files, push }).expect(both).toHaveAttribute(...disabled(false))
    load({ files, push: { ...push, behind: 1 } }).expect(both).toHaveAttribute(...disabled(true))

    // With a base branch, what is uncommitted is enough for a pull request, and commits may conflict with that one.
    load({ baseBranch: "main", push }).expect(pullRequest).toHaveAttribute(...disabled(true))
      .expect(resolve).toHaveAttribute(...disabled(true))
    load({ baseBranch: "main", files, push }).expect(pullRequest).toHaveAttribute(...disabled(false))
    const ahead = { baseBranch: "main", commitsAheadOfBase: 2 }
    load(ahead).expect(pullRequest).toHaveAttribute(...disabled(true))
      .expect(resolve).toHaveText("競合を解決")
      .expect(resolve).toHaveAttribute(...disabled(false))
      .expect(HtmlLocator.role("button")).toHaveText("変更なしマージ可能")
    load({ ...ahead, push }).expect(pullRequest).toHaveAttribute(...disabled(false))
      .childEmit(Menu, "menu", pickItem("createPullRequest"))
      .emitted(BranchMenuEvents.PickedGitOperation({ operation: "createPullRequest" }))

    load({ ...ahead, files: [conflictedFile("a.ts"), conflictedFile("b.ts")] })
      .expect(resolve).toHaveText("競合を解決2 件")
      .expect(resolve).toHaveAttribute(...disabled(false))
      .expect(item(/にマージ/)).toHaveAttribute(...disabled(true))
  }).pipe(Effect.scoped, Effect.runSync)
})

test("App has an agent carry out one git action at a time in a worktree, in a thread it shows", () => {
  const cwd = "/Users/me/hiramake"
  const menu = `branch:${cwd}`
  const workspace = (...threads: ReadonlyArray<ThreadState>) =>
    makeWorkspace({
      lastSeq: 1 + threads.length,
      projects: new Map([[cwd, makeProject(cwd, { addedSeq: 1 })]]),
      threads: new Map(threads.map((thread) => [thread.threadId, thread])),
    })
  Effect.gen(function*() {
    const s = yield* HtmlScene.make(AppNoDeps, {})
    s.loaded("workspace", workspace()).loaded("providerModels", { providers: sampleProviderCatalog })
    const running = () => childProps(s, BranchMenuNoDeps, menu).running
    const pickOperation = (operation: GitOperation) =>
      s.childEmit(BranchMenuNoDeps, menu, BranchMenuEvents.PickedGitOperation({ operation }))

    pickOperation("commit").fail(StartGitAction, new CommandError({ message: "no provider" })).expectNone()
    expect(running()).toBeNull()
    expect(childProps(s, SidebarNoDeps).error).toBe("no provider")

    pickOperation("commit").expectExact(StartGitAction)
    expect(s.pending[0]?.command.args).toEqual({ path: cwd, action: "commit" })
    expect(running()).toBe("commit")
    s.keepPending(StartGitAction)
    pickOperation("push").expectExact(StartGitAction)

    s.resolve(StartGitAction, { threadId: "t-git" }).expectExact(SaveOpenTabs).resolve(SaveOpenTabs, Component.noop)

    // From here on the thread says what is going on, until its turn is over.
    const thread = makeThread({ threadId: "t-git", cwd, status: "running", gitAction: "commit" })
    s.loaded("workspace", workspace(thread))
    expect(running()).toBe("commit")
    pickOperation("push").expectNone()
    // The composer it was started over is still there, with what was written in it.
    const { tabs, activeKey } = childProps(s, WorktreeViewNoDeps, `worktree:${cwd}`)
    expect(activeKey).toBe("t-git")
    expect(tabs.map(({ key }) => key)).toEqual([`auto:${cwd}`, "t-git"])
    s.loaded("workspace", workspace({ ...thread, status: "idle", gitAction: null }))
    expect(running()).toBeNull()
  }).pipe(Effect.scoped, Effect.runSync)
})

test("App pushes and merges without an agent, one git operation at a time, and tells how it went", () => {
  const cwd = "/Users/me/hiramake"
  const menu = `branch:${cwd}`
  Effect.gen(function*() {
    const s = yield* HtmlScene.make(AppNoDeps, {})
    s.loaded("workspace", makeWorkspace({ lastSeq: 1, projects: new Map([[cwd, makeProject(cwd, { addedSeq: 1 })]]) }))
      .loaded("providerModels", { providers: sampleProviderCatalog })
    const running = () => childProps(s, BranchMenuNoDeps, menu).running
    const pickOperation = (operation: GitOperation) =>
      s.childEmit(BranchMenuNoDeps, menu, BranchMenuEvents.PickedGitOperation({ operation }))

    pickOperation("push").expectExact(PushBranch)
    expect(s.pending[0]?.command.args).toEqual({ path: cwd })
    expect(running()).toBe("push")
    s.keepPending(PushBranch)
    pickOperation("commit").expectExact(PushBranch)
    s.resolve(PushBranch, { remote: "origin", branch: "main" }).expectExact(ShowToast)
    expect(s.pending[0]?.command.args).toEqual({
      id: `pushed:${cwd}`,
      title: "プッシュしました",
      description: "origin/main",
    })
    s.resolve(ShowToast, Component.noop)
    expect(running()).toBeNull()

    pickOperation("mergeIntoBase").expectExact(MergeIntoBase)
    expect(s.pending[0]?.command.args).toEqual({ path: cwd })
    expect(running()).toBe("mergeIntoBase")
    s.resolve(MergeIntoBase, { branch: "feat", baseBranch: "main" }).expectExact(ShowToast)
    expect(s.pending[0]?.command.args).toEqual({ id: `merged:${cwd}`, title: "main にマージしました", description: "feat" })
    s.resolve(ShowToast, Component.noop)
    expect(running()).toBeNull()

    pickOperation("mergeFromBase").expectExact(MergeFromBase)
    expect(s.pending[0]?.command.args).toEqual({ path: cwd })
    expect(running()).toBe("mergeFromBase")
    s.resolve(MergeFromBase, { branch: "feat", baseBranch: "main" }).expectExact(ShowToast)
    expect(s.pending[0]?.command.args).toEqual({
      id: `merged-from-base:${cwd}`,
      title: "main を取り込みました",
      description: "feat",
    })
    s.resolve(ShowToast, Component.noop)
    expect(running()).toBeNull()

    pickOperation("push").fail(PushBranch, new CommandError({ message: "no access" })).expectNone()
    expect(running()).toBeNull()
    expect(childProps(s, SidebarNoDeps).error).toBe("no access")
    pickOperation("mergeIntoBase").fail(MergeIntoBase, new CommandError({ message: "conflicts" })).expectNone()
    expect(running()).toBeNull()
    expect(childProps(s, SidebarNoDeps).error).toBe("conflicts")
  }).pipe(Effect.scoped, Effect.runSync)
})

test("WorktreeBranch shows what is checked out, and nothing for a folder without a branch", () => {
  const path = "/Users/me/hiramake"
  Effect.gen(function*() {
    const s = yield* HtmlScene.make(WorktreeBranchNoDeps, { path, branch: "feat/login", connected: true })
    // Until git's status is read, the branch the server reported
    s.expect(Locator.text("feat/login")).toExist()
      .loaded("status", makeGitStatus(path, { branch: "feat/renamed" }))
      .expect(Locator.text("feat/renamed")).toExist()
      .loaded("status", makeGitStatus(path, { branch: null, detached: true }))
      .expect(Locator.text("HEAD 0123456")).toExist()

    const folder = yield* HtmlScene.make(WorktreeBranchNoDeps, { path, branch: null, connected: true })
    folder.loadFailed("status", new CommandError({ message: "Git リポジトリではありません" }))
      .expect(HtmlLocator.role("img", { name: "ブランチ" })).toBeAbsent()
  }).pipe(Effect.scoped, Effect.runSync)
})

test("ThreadPanel shows its folder from the home folder, next to its branch", () => {
  const thread = makeThread()
  const props = { thread, branch: "feat", homeDir: "/Users/me", connected: true }
  Effect.gen(function*() {
    const s = yield* HtmlScene.make(ThreadPanelNoDeps, props)
    s.expect(Locator.text("~/hiramake")).toExist()
    expect(childProps(s, WorktreeBranchNoDeps, "branch")).toEqual({ path: thread.cwd, branch: "feat", connected: true })
    // A deleted worktree has no branch
    s.props({ ...props, archived: true })
    expect(hasChild(s, WorktreeBranchNoDeps, "branch")).toBe(false)
  }).pipe(Effect.scoped, Effect.runSync)
})

test("ThreadHistory lists the worktree's threads, marks the one shown, and reports the one clicked", () => {
  const latest = makeThread({ threadId: "t-recent", provider: "antigravity", createdSeq: 5, title: "Latest task" })
  const kept = makeThread({ threadId: "t-kept", projectId: "/Users/me/hiramake", worktreeId: "/Users/me/wt/old", cwd: "/Users/me/wt/old", createdSeq: 3, title: "Kept task" })
  const workspace = makeWorkspace({
    projects: new Map([["/Users/me/hiramake", makeProject("/Users/me/hiramake")]]),
    worktrees: new Map([
      ["/Users/me/wt/old", { ...makeWorktree("/Users/me/wt/old", "/Users/me/hiramake", "old"), removed: true }],
    ]),
    threads: new Map([[latest.threadId, latest], [kept.threadId, kept]]),
    settings: { ...defaultSettings, deleteThreadsWithWorktree: false },
  })
  const entry = worktreesForProject(workspace, makeProject("/Users/me/hiramake"))[0]!
  Effect.gen(function*() {
    const s = yield* HtmlScene.make(ThreadHistory, buildThreadHistoryProps(workspace, entry, { shownThreadId: "t-recent", canDelete: true }))
    s.expect(HtmlLocator.role("button", { name: /^Antigravity.*Latest task/ })).toHaveAttribute("aria-current", "true")
      .expect(HtmlLocator.role("button", { name: /^Claude.*Kept task/ })).toHaveText(/削除済み Worktree old/)
    expect(s.all(HtmlLocator.role("listitem")).map((item) => Locator.textOf(item))).toEqual([
      expect.stringContaining("Latest task"),
      expect.stringContaining("Kept task"),
    ])
    s.click(HtmlLocator.role("button", { name: /^Claude.*Kept task/ }))
      .emitted(ThreadHistoryEvents.OpenedThread({ threadId: "t-kept" }))
      .click(HtmlLocator.role("button", { name: "スレッド Kept task を削除" }))
      .emitted(ThreadHistoryEvents.ClickedDelete({ threadId: "t-kept" }))
      .props(buildThreadHistoryProps(workspace, entry, { shownThreadId: null, canDelete: false }))
      .expect(HtmlLocator.role("button", { name: "スレッド Kept task を削除" })).toBeDisabled()
      .props(buildThreadHistoryProps(makeWorkspace(), entry, { shownThreadId: null, canDelete: true }))
      .expect(Locator.text("この Worktree にはまだスレッドがありません")).toExist()
  }).pipe(Effect.scoped, Effect.runSync)
})

test("App deletes a thread from the history once confirmed, closing its tab first", () => {
  const cwd = "/Users/me/hiramake"
  const running = makeThread({ threadId: "t-run", cwd, createdSeq: 3, title: "Running task", status: "running" })
  const other = makeThread({ threadId: "t-other", cwd, createdSeq: 2, title: "Other task" })
  const workspace = makeWorkspace({
    lastSeq: 3,
    projects: new Map([[cwd, makeProject(cwd)]]),
    threads: new Map([[running.threadId, running], [other.threadId, other]]),
  })
  const history = `history:${cwd}`
  const view = `worktree:${cwd}`
  const clickedDelete = (threadId: string) => ThreadHistoryEvents.ClickedDelete({ threadId })

  Effect.gen(function*() {
    const s = yield* HtmlScene.make(AppNoDeps, {})
    s.loaded("workspace", workspace)
      .loaded("providerModels", { providers: sampleProviderCatalog })
      .click(railButton("履歴")).resolve(SaveLayout, Component.noop)
      .childEmit(ThreadHistory, history, ThreadHistoryEvents.OpenedThread({ threadId: "t-other" }))
      .resolve(SaveOpenTabs, Component.noop)
      .childEmit(ThreadHistory, history, ThreadHistoryEvents.OpenedThread({ threadId: "t-run" }))
      .resolve(SaveOpenTabs, Component.noop)

    // Nothing happens until it is confirmed
    s.childEmit(ThreadHistory, history, clickedDelete("t-run")).expectExact(ConfirmDeleteThread)
    expect(s.pending[0]?.command.args).toEqual({ title: "Running task", running: true })
    expect(childProps(s, ThreadHistory).canDelete).toBe(false)
    s.resolve(ConfirmDeleteThread, false).expectNone()
    expect(childProps(s, WorktreeViewNoDeps, view).activeKey).toBe("t-run")

    s.childEmit(ThreadHistory, history, clickedDelete("t-run"))
      .resolve(ConfirmDeleteThread, true)
      .resolve(SaveOpenTabs, Component.noop)
      .expectExact(DeleteThread)
    expect(s.pending[0]?.command.args).toEqual({ threadId: "t-run" })
    expect(childProps(s, WorktreeViewNoDeps, view)).toMatchObject({ activeKey: "t-other", tabs: [{ key: "t-other" }] })
    s.resolve(DeleteThread, Component.noop)

    // The last tab leaves a composer, and a failure is told
    s.childEmit(ThreadHistory, history, clickedDelete("t-other"))
      .resolve(ConfirmDeleteThread, true)
      .resolve(SaveOpenTabs, Component.noop)
      .fail(DeleteThread, new CommandError({ message: "offline" }))
    expect(childProps(s, WorktreeViewNoDeps, view).activeKey).toBe(`auto:${cwd}`)
    expect(childProps(s, SidebarNoDeps).error).toBe("スレッドを削除できませんでした: offline")
  }).pipe(Effect.scoped, Effect.runSync)
})

test("WorktreeViewNoDeps shows a dragged tab where it would land and reports the move on drop", () => {
  const entryPath = "/Users/me/hiramake"
  const tab = (key: string) => ({ key, title: key, provider: null, running: false, approvals: 0 })

  Effect.gen(function*() {
    const s = yield* HtmlScene.make(WorktreeViewNoDeps, {
      entryPath,
      entryLabel: "main",
      activeKey: "a",
      tabs: [tab("a"), tab("b"), tab("c")],
      sidebarOpen: true,
    }, { slots: () => ({ content: [], branch: [], rail: [] }) })
    const from = { list: entryPath, index: 0 }
    const expectOrder = (order: Record<string, string>) => {
      for (const [key, value] of Object.entries(order)) {
        s.expect(Locator.attr(Sortable.item, key)).toHaveStyle({ order: value })
      }
    }

    s.expectMount(FollowDraggedTab()).expectMount(SlideReorderedTabs())
    for (const key of ["a", "b", "c"]) s.expectMount(RevealSelected({ selected: key === "a", label: key }))
    s.expect(Locator.testId("dragged-tab")).toBeAbsent()
    s.mounted(Sortable.TrackDrag, { _tag: "Started", id: "a", from })
    expectOrder({ a: "0", b: "1", c: "2" })
    // The tab is held up under the pointer, and leaves its slot behind
    s.expect(Locator.testId("dragged-tab")).toHaveText("a")
    s.mounted(Sortable.TrackDrag, { _tag: "Over", id: "a", to: { list: entryPath, index: 2 } })
    expectOrder({ a: "2", b: "0", c: "1" })

    // Off the tab bar, and once cancelled, the tabs are back in their places
    s.mounted(Sortable.TrackDrag, { _tag: "Out", id: "a" })
    expectOrder({ a: "0", b: "1", c: "2" })
    s.mounted(Sortable.TrackDrag, { _tag: "Over", id: "a", to: { list: entryPath, index: 1 } })
      .mounted(Sortable.TrackDrag, { _tag: "Cancelled", id: "a" })
    expectOrder({ a: "0", b: "1", c: "2" })
    s.expect(Locator.testId("dragged-tab")).toBeAbsent()

    s.mounted(Sortable.TrackDrag, { _tag: "Started", id: "a", from })
      .mounted(Sortable.TrackDrag, { _tag: "Dropped", id: "a", from, to: { list: entryPath, index: 2 } })
      .emitted(WorktreeViewEvents.MovedTab({ key: "a", to: 2 }))
  }).pipe(Effect.scoped, Effect.runSync)
})

test("App opens past threads from the worktree history as tabs, adds and closes tabs, and swaps a started composer for its thread", () => {
  const rootThread = makeThread({ threadId: "t-root", cwd: "/Users/me/hiramake", createdSeq: 3, title: "Root work" })
  const old = makeThread({ threadId: "t-old", projectId: "/Users/me/hiramake", worktreeId: "/Users/me/wt/feat", cwd: "/Users/me/wt/feat", createdSeq: 4, title: "Earlier task" })
  const recent = makeThread({
    threadId: "t-recent",
    projectId: "/Users/me/hiramake", worktreeId: "/Users/me/wt/feat", cwd: "/Users/me/wt/feat",
    createdSeq: 5,
    provider: "antigravity",
    title: "Latest task",
  })
  const workspace = makeWorkspace({
    lastSeq: 5,
    projects: new Map([["/Users/me/hiramake", makeProject("/Users/me/hiramake")]]),
    worktrees: new Map([["/Users/me/wt/feat", makeWorktree("/Users/me/wt/feat", "/Users/me/hiramake", "feat/login")]]),
    threads: new Map([[rootThread.threadId, rootThread], [old.threadId, old], [recent.threadId, recent]]),
  })

  Effect.gen(function*() {
    const s = yield* HtmlScene.make(AppNoDeps, {})
    const featView = "worktree:/Users/me/wt/feat"
    const rootView = "worktree:/Users/me/hiramake"

    s.loaded("workspace", workspace)
      .loaded("providerModels", { providers: sampleProviderCatalog })
    expect(childProps(s, SidebarNoDeps).activePath).toBe("/Users/me/wt/feat")
    expect(childProps(s, WorktreeViewNoDeps, featView)).toMatchObject({
      activeKey: "auto:/Users/me/wt/feat",
    })

    s.click(railButton("履歴")).resolve(SaveLayout, Component.noop)
    expect(childProps(s, ThreadHistory)).toMatchObject({
      items: [{ threadId: "t-recent", title: "Latest task" }, { threadId: "t-old", title: "Earlier task" }],
      shownThreadId: null,
    })

    // Opening a thread replaces the untouched starting composer
    s.childEmit(ThreadHistory, "history:/Users/me/wt/feat", ThreadHistoryEvents.OpenedThread({ threadId: "t-old" }))
      .resolve(SaveOpenTabs, Component.noop)
    expect(childProps(s, ThreadHistory).shownThreadId).toBe("t-old")
    expect(childProps(s, WorktreeViewNoDeps, featView)).toMatchObject({
      activeKey: "t-old",
      tabs: [{ key: "t-old", title: "Earlier task" }],
    })

    s.childEmit(ThreadHistory, "history:/Users/me/wt/feat", ThreadHistoryEvents.OpenedThread({ threadId: "t-recent" }))
      .resolve(SaveOpenTabs, Component.noop)
    expect(childProps(s, WorktreeViewNoDeps, featView)).toMatchObject({
      activeKey: "t-recent",
      tabs: [{ key: "t-old" }, { key: "t-recent" }],
    })

    // Re-opening an open thread just activates its tab
    s.childEmit(ThreadHistory, "history:/Users/me/wt/feat", ThreadHistoryEvents.OpenedThread({ threadId: "t-old" }))
      .resolve(SaveOpenTabs, Component.noop)
    expect(childProps(s, WorktreeViewNoDeps, featView)).toMatchObject({
      activeKey: "t-old",
      tabs: [{ key: "t-old" }, { key: "t-recent" }],
    })

    // A new tab is a composer; when it starts a thread the tab becomes that thread
    s.childEmit(WorktreeViewNoDeps, featView, WorktreeViewEvents.ClickedNewTab())
      .resolve(SaveOpenTabs, Component.noop)
      .expectBound({ panels: ["t-old", "t-recent"], newThreads: ["new-1"], ...sidePanelChildren("/Users/me/wt/feat") })
    expect(childProps(s, WorktreeViewNoDeps, featView)).toMatchObject({
      activeKey: "new-1",
      tabs: [{ key: "t-old" }, { key: "t-recent" }, { key: "new-1", title: "新しいスレッド" }],
    })

    s.childEmit(NewThreadPanel, "new-1", NewThreadPanelEvents.Started({ threadId: "t-new" }))
      .resolve(SaveOpenTabs, Component.noop)
    expect(childProps(s, WorktreeViewNoDeps, featView)).toMatchObject({
      activeKey: "t-new",
      tabs: [{ key: "t-old" }, { key: "t-recent" }, { key: "t-new", title: "開始中…" }],
    })

    // A dragged tab moves, and the active one stays active
    s.childEmit(WorktreeViewNoDeps, featView, WorktreeViewEvents.MovedTab({ key: "t-old", to: 2 }))
      .resolve(SaveOpenTabs, Component.noop)
    expect(childProps(s, WorktreeViewNoDeps, featView)).toMatchObject({
      activeKey: "t-new",
      tabs: [{ key: "t-recent" }, { key: "t-new" }, { key: "t-old" }],
    })
    s.childEmit(WorktreeViewNoDeps, featView, WorktreeViewEvents.MovedTab({ key: "t-old", to: 0 }))
      .resolve(SaveOpenTabs, Component.noop)
    expect(childProps(s, WorktreeViewNoDeps, featView).tabs.map((tab) => tab.key)).toEqual(["t-old", "t-recent", "t-new"])

    // Closing the active tab moves to its neighbour
    s.childEmit(WorktreeViewNoDeps, featView, WorktreeViewEvents.ClosedTab({ key: "t-new" }))
      .resolve(SaveOpenTabs, Component.noop)
    expect(childProps(s, WorktreeViewNoDeps, featView)).toMatchObject({
      activeKey: "t-recent",
      tabs: [{ key: "t-old" }, { key: "t-recent" }],
    })

    // Each worktree keeps its own tabs
    s.childEmit(SidebarNoDeps, SidebarEvents.SelectedWorktree({ path: "/Users/me/hiramake" }))
    expect(childProps(s, WorktreeViewNoDeps, rootView)).toMatchObject({
      activeKey: "auto:/Users/me/hiramake",
      tabs: [{ key: "auto:/Users/me/hiramake", title: "新しいスレッド" }],
    })
    expect(childProps(s, ThreadHistory).items).toMatchObject([{ threadId: "t-root", title: "Root work" }])
    s.childEmit(SidebarNoDeps, SidebarEvents.SelectedWorktree({ path: "/Users/me/wt/feat" }))
    expect(childProps(s, WorktreeViewNoDeps, featView).tabs).toHaveLength(2)

    // Closing the last tab leaves a fresh composer
    s.childEmit(WorktreeViewNoDeps, featView, WorktreeViewEvents.ClosedTab({ key: "t-old" }))
      .resolve(SaveOpenTabs, Component.noop)
      .childEmit(WorktreeViewNoDeps, featView, WorktreeViewEvents.ClosedTab({ key: "t-recent" }))
      .resolve(SaveOpenTabs, Component.noop)
    expect(childProps(s, WorktreeViewNoDeps, featView)).toMatchObject({
      activeKey: "new-2",
      tabs: [{ key: "new-2", title: "新しいスレッド" }],
    })
  }).pipe(Effect.scoped, Effect.runSync)
})

test("App opens the tabs that were open when it last ran, in their order, and saves them as they move", () => {
  const path = "/Users/me/hiramake"
  const threads = ["t1", "t2"].map((threadId, i) =>
    makeThread({ threadId, cwd: path, createdSeq: i + 2, title: threadId })
  )
  const workspace = makeWorkspace({
    lastSeq: 3,
    projects: new Map([[path, makeProject(path)]]),
    threads: new Map(threads.map((thread) => [thread.threadId, thread])),
  })
  const t1 = { _tag: "Thread", threadId: "t1" } as const
  const t2 = { _tag: "Thread", threadId: "t2" } as const
  const composer = { _tag: "NewThread", id: "new-3" } as const
  const view = `worktree:${path}`

  Effect.gen(function*() {
    const s = yield* HtmlScene.make(AppNoDeps, {
      openTabs: { tabs: { [path]: { items: [t2, composer, t1], active: "t1" } }, nextTabId: 4 },
    })
    s.loaded("workspace", workspace)
      .loaded("providerModels", { providers: sampleProviderCatalog })
    expect(childProps(s, WorktreeViewNoDeps, view)).toMatchObject({
      activeKey: "t1",
      tabs: [{ key: "t2" }, { key: "new-3" }, { key: "t1" }],
    })

    s.childEmit(WorktreeViewNoDeps, view, WorktreeViewEvents.MovedTab({ key: "t1", to: 0 }))
      .expectExact(SaveOpenTabs)
    expect(s.pending[0]?.command.args).toEqual({
      openTabs: { tabs: { [path]: { items: [t1, t2, composer], active: "t1" } }, nextTabId: 4 },
    })

    // A new composer doesn't take the id of a saved one
    s.resolve(SaveOpenTabs, Component.noop)
      .childEmit(WorktreeViewNoDeps, view, WorktreeViewEvents.ClickedNewTab())
      .resolve(SaveOpenTabs, Component.noop)
    expect(childProps(s, WorktreeViewNoDeps, view).tabs.map((tab) => tab.key)).toEqual(["t1", "t2", "new-3", "new-4"])
  }).pipe(Effect.scoped, Effect.runSync)
})

/** Runs `load` with `saved` as what `localStorage` has under every key. */
const withSaved = <A>(saved: string | null, load: () => A): A => {
  const original = Object.getOwnPropertyDescriptor(globalThis, "localStorage")
  Object.defineProperty(globalThis, "localStorage", { configurable: true, value: { getItem: () => saved } })
  try {
    return load()
  } finally {
    if (original === undefined) Reflect.deleteProperty(globalThis, "localStorage")
    else Object.defineProperty(globalThis, "localStorage", original)
  }
}

test("loadOpenTabs starts without tabs when none are saved or they don't parse", () => {
  const openTabs: OpenTabs = {
    tabs: { "/repo": { items: [{ _tag: "Thread", threadId: "t1" }], active: "t1" } },
    nextTabId: 2,
  }
  expect(withSaved(JSON.stringify(openTabs), loadOpenTabs)).toEqual(openTabs)
  expect(withSaved(null, loadOpenTabs)).toEqual(noOpenTabs)
  expect(withSaved("{", loadOpenTabs)).toEqual(noOpenTabs)
  expect(withSaved(JSON.stringify({ tabs: [] }), loadOpenTabs)).toEqual(noOpenTabs)
})

test("loadLayout starts with the default layout when none is saved or it doesn't parse", () => {
  const layout: Layout = { ...defaultLayout, sidebarOpen: false, sidePanelOpen: true, terminalDrawers: ["/repo"] }
  expect(withSaved(JSON.stringify(layout), loadLayout)).toEqual(layout)
  expect(withSaved(null, loadLayout)).toEqual(defaultLayout)
  expect(withSaved("{", loadLayout)).toEqual(defaultLayout)
  expect(withSaved(JSON.stringify({ sidebarOpen: false }), loadLayout)).toEqual(defaultLayout)
})

test("App starts in the saved layout", () => {
  const path = "/Users/me/hiramake"
  Effect.gen(function*() {
    const s = yield* HtmlScene.make(AppNoDeps, {
      layout: {
        sidebarOpen: false,
        collapsedProjects: [path],
        sidePanelOpen: true,
        sidePanelTab: "changes",
        sidePanelWidth: 500,
        terminalDrawers: [path],
        terminalHeight: 360,
      },
    })
    s.loaded("workspace", makeWorkspace({ lastSeq: 1, projects: new Map([[path, makeProject(path, { addedSeq: 1 })]]) }))
      .loaded("providerModels", { providers: sampleProviderCatalog })
      .expect(HtmlLocator.role("button", { name: "サイドバー" })).toHaveAttribute("aria-expanded", "false")
    expect(childProps(s, SidebarNoDeps).projects[0]?.collapsed).toBe(true)
    expect(childProps(s, SidePanelNoDeps)).toEqual({ open: true, peeking: false, tab: "changes", width: 500 })
    expect(childProps(s, GitDiffPanelNoDeps).active).toBe(true)
    expect(childProps(s, TerminalDrawer, `terminal-drawer:${path}`)).toEqual({ open: true, height: 360 })
  }).pipe(Effect.scoped, Effect.runSync)
})

test("App opens settings in a dialog over the worktree and closes them", () => {
  const workspace = makeWorkspace({
    lastSeq: 2,
    projects: new Map([["/Users/me/hiramake", makeProject("/Users/me/hiramake")]]),
    settings: { ...defaultSettings, worktreeRoot: "/Volumes/dev/wt" },
  })
  Effect.gen(function*() {
    const s = yield* HtmlScene.make(AppNoDeps, {})
    s.loaded("workspace", workspace)
      .loaded("providerModels", { providers: sampleProviderCatalog })
    expect(hasChild(s, SettingsPanel)).toBe(false)

    s.childEmit(SidebarNoDeps, SidebarEvents.ClickedSettings())
      .expect(HtmlLocator.role("dialog", { name: "設定" })).toExist()
    expect(childProps(s, SettingsPanel)).toMatchObject({
      preferences: defaultPreferences,
      settings: { worktreeRoot: "/Volumes/dev/wt" },
      connected: true,
    })
    // The worktree stays behind the dialog, and selected in the sidebar
    expect(childProps(s, SidebarNoDeps).activePath).toBe("/Users/me/hiramake")
    expect(hasChild(s, WorktreeViewNoDeps)).toBe(true)

    s.childEmit(Dialog, "settings", closeDialog)
    expect(hasChild(s, SettingsPanel)).toBe(false)
    expect(hasChild(s, WorktreeViewNoDeps)).toBe(true)
  }).pipe(Effect.scoped, Effect.runSync)
})

test("App starts with the saved preferences, saves changed ones, and passes the send key to composers", () => {
  const workspace = makeWorkspace({
    lastSeq: 2,
    projects: new Map([["/Users/me/hiramake", makeProject("/Users/me/hiramake")]]),
  })
  Effect.gen(function*() {
    const s = yield* HtmlScene.make(AppNoDeps, { preferences: { theme: "dark", sendKey: "enter" } })
    // They can be changed before the server connects
    s.keepPending("workspace")
      .keepPending("providerModels")
      .childEmit(SidebarNoDeps, SidebarEvents.ClickedSettings())
    expect(childProps(s, SettingsPanel)).toMatchObject({
      preferences: { theme: "dark", sendKey: "enter" },
      connected: false,
    })

    const preferences = { theme: "light", sendKey: "mod-enter" } as const
    s.childEmit(SettingsPanel, SettingsPanelEvents.ChangedPreferences({ preferences }))
      .expectExact(SavePreferences)
    expect(s.pending[0]?.command.args).toEqual({ preferences })
    s.resolve(SavePreferences, Component.noop)
    expect(childProps(s, SettingsPanel).preferences).toEqual(preferences)

    s.loaded("workspace", workspace)
    const composerId = childProps(s, WorktreeViewNoDeps).activeKey!
    expect(childProps(s, NewThreadPanel, composerId).sendKey).toBe("mod-enter")
  }).pipe(Effect.scoped, Effect.runSync)
})

test("SettingsPanel changes the theme and the send key, with or without the server", () => {
  Effect.gen(function*() {
    const s = yield* HtmlScene.make(SettingsPanelNoDeps, {
      preferences: defaultPreferences,
      settings: defaultSettings,
      connected: false,
    })
    const sendKey = HtmlLocator.role("combobox", { name: "送信キー" })
    const theme = HtmlLocator.role("combobox", { name: "テーマ" })

    s.expect(HtmlLocator.role("heading", { name: "一般" })).toExist()
      .expect(HtmlLocator.role("button", { name: "一般" })).toHaveAttribute("aria-current", "page")
      .expect(sendKey).toHaveText(showing("Cmd/Ctrl+Enter"))
      .expect(sendKey).toBeDisabled(false)
    expect(selectValues(s, "send-key", "送信キー")).toEqual(["mod-enter", "enter"])
    s.childEmit(SelectMenu, "send-key", pick("enter"))
      .emitted(SettingsPanelEvents.ChangedPreferences({ preferences: { theme: "system", sendKey: "enter" } }))

      .click(HtmlLocator.role("button", { name: "外観" }))
      .expect(HtmlLocator.role("heading", { name: "外観" })).toExist()
      .expect(sendKey).toBeAbsent()
      .expect(theme).toHaveText(showing("システム"))
    expect(selectValues(s, "theme", "テーマ")).toEqual(["system", "light", "dark"])
    s.childEmit(SelectMenu, "theme", pick("light"))
      .emitted(SettingsPanelEvents.ChangedPreferences({ preferences: { theme: "light", sendKey: "mod-enter" } }))

      // The server's settings wait for it
      .click(HtmlLocator.role("button", { name: "Worktree" }))
      .expect(HtmlLocator.role("note")).toHaveText(/サーバーに接続していない/)
      .expect(HtmlLocator.role("switch", { name: /^Worktree のスレッドも削除する/ })).toBeDisabled()
  }).pipe(Effect.scoped, Effect.runSync)
})

test("SettingsPanel saves a worktree folder, resets to the default, and follows server changes", () => {
  const settings = (overrides: Partial<Settings> = {}): Settings => ({
    ...defaultSettings,
    ...overrides,
  })
  Effect.gen(function*() {
    const s = yield* HtmlScene.make(SettingsPanelNoDeps, { preferences: defaultPreferences, settings: settings(), connected: true })
    const input = HtmlLocator.label("Worktree フォルダ")
    const save = HtmlLocator.role("button", { name: "保存" })
    const useDefault = HtmlLocator.role("button", { name: "デフォルトに戻す" })

    s.click(HtmlLocator.role("button", { name: "Worktree" }))
      .expect(input).toHaveValue("")
      .expect(input).toHaveAttribute("placeholder", "~/hiramake")
      .expect(save).toBeDisabled()
      .expect(useDefault).toBeDisabled()
      .type(input, "relative")
      .click(save)
      .expectExact(UpdateSettings)
    expect(s.pending[0]?.command.args).toEqual({ worktreeRoot: "relative" })
    s.fail(UpdateSettings, new CommandError({ message: "Worktree フォルダは絶対パスで指定してください: relative" }))
      .expect(HtmlLocator.role("alert")).toHaveText(/絶対パス/)
      .type(input, "~/code/worktrees")
      .click(save)
      .expectExact(UpdateSettings)
    expect(s.pending[0]?.command.args).toEqual({ worktreeRoot: "~/code/worktrees" })
    s.resolve(UpdateSettings, { settings: settings({ worktreeRoot: "/Users/me/code/worktrees" }), seq: 3 })
      .expect(HtmlLocator.role("status")).toHaveText("保存しました")
      .props({ preferences: defaultPreferences, settings: settings({ worktreeRoot: "/Users/me/code/worktrees" }), connected: true })
      .expect(input).toHaveValue("/Users/me/code/worktrees")
      .click(useDefault)
      .expectExact(UpdateSettings)
    expect(s.pending[0]?.command.args).toEqual({ worktreeRoot: null })
    s.resolve(UpdateSettings, { settings: settings(), seq: 4 })
      .props({ preferences: defaultPreferences, settings: settings(), connected: true })
      .expect(input).toHaveValue("")
  }).pipe(Effect.scoped, Effect.runSync)
})

test("SettingsPanel toggles whether deleting a worktree deletes its threads", () => {
  Effect.gen(function*() {
    const s = yield* HtmlScene.make(SettingsPanelNoDeps, {
      preferences: defaultPreferences,
      settings: { ...defaultSettings, worktreeRoot: "/Volumes/wt" },
      connected: true,
    })
    const toggle = HtmlLocator.role("switch", { name: /^Worktree のスレッドも削除する/ })

    s.click(HtmlLocator.role("button", { name: "Worktree" }))
      .expect(toggle).toBeChecked()
      .click(toggle)
      .expectExact(UpdateSettings)
    // Only the changed setting is sent; the folder draft is left alone
    expect(s.pending[0]?.command.args).toEqual({ deleteThreadsWithWorktree: false })
    s.resolve(UpdateSettings, {
      settings: { ...defaultSettings, worktreeRoot: "/Volumes/wt", deleteThreadsWithWorktree: false },
      seq: 5,
    })
      .props({
        preferences: defaultPreferences,
        settings: { ...defaultSettings, worktreeRoot: "/Volumes/wt", deleteThreadsWithWorktree: false },
        connected: true,
      })
      .expect(toggle).toBeChecked(false)
      .expect(HtmlLocator.label("Worktree フォルダ")).toHaveValue("/Volumes/wt")
  }).pipe(Effect.scoped, Effect.runSync)
})

test("App deletes a worktree after confirmation and falls back to the project folder", () => {
  const thread = makeThread({ threadId: "t1", projectId: "/Users/me/hiramake", worktreeId: "/Users/me/wt/feat", cwd: "/Users/me/wt/feat", createdSeq: 3, title: "Feat work" })
  const workspace = makeWorkspace({
    lastSeq: 3,
    projects: new Map([["/Users/me/hiramake", makeProject("/Users/me/hiramake")]]),
    worktrees: new Map([["/Users/me/wt/feat", makeWorktree("/Users/me/wt/feat", "/Users/me/hiramake", "feat/login")]]),
    threads: new Map([[thread.threadId, thread]]),
  })

  Effect.gen(function*() {
    const s = yield* HtmlScene.make(AppNoDeps, {})

    s.loaded("workspace", workspace)
      .loaded("providerModels", { providers: sampleProviderCatalog })
    expect(childProps(s, SidebarNoDeps).activePath).toBe("/Users/me/wt/feat")

    s.childEmit(SidebarNoDeps, SidebarEvents.ClickedRemoveWorktree({ path: "/Users/me/wt/feat" }))
      .expectExact(ConfirmRemoveWorktree)
    expect(s.pending[0]?.command.args).toEqual({
      branch: "feat/login",
      threadCount: 1,
      deleteThreads: true,
      deleteBranch: true,
    })

    // Cancelling does nothing
    s.resolve(ConfirmRemoveWorktree, false)
      .expectNone()
      .childEmit(SidebarNoDeps, SidebarEvents.ClickedRemoveWorktree({ path: "/Users/me/wt/feat" }))
      .resolve(ConfirmRemoveWorktree, true)
      .expectExact(RemoveWorktree)
    expect(s.pending[0]?.command.args).toEqual({ path: "/Users/me/wt/feat" })
    expect(childProps(s, SidebarNoDeps).projects[0]?.worktrees.find((w) => w.path === "/Users/me/wt/feat")?.deleting).toBe(true)

    s.resolve(RemoveWorktree, { deletedThreadIds: ["t1"], branchDeleted: true, seq: 6 })
      .resolve(SaveOpenTabs, Component.noop)
      .resolve(SaveLayout, Component.noop)
    expect(childProps(s, SidebarNoDeps).error).toBeNull()
    s.loaded(
      "workspace",
      makeWorkspace({
        ...workspace,
        lastSeq: 6,
        worktrees: new Map([
          ["/Users/me/wt/feat", { ...makeWorktree("/Users/me/wt/feat", "/Users/me/hiramake", "feat/login"), removed: true }],
        ]),
        threads: new Map(),
      }),
    )
    expect(childProps(s, SidebarNoDeps)).toMatchObject({
      activePath: "/Users/me/hiramake",
      projects: [{ worktrees: [{ path: "/Users/me/hiramake", label: "main" }] }],
    })
    expect(childProps(s, WorktreeViewNoDeps, "worktree:/Users/me/hiramake")).toMatchObject({
      activeKey: "auto:/Users/me/hiramake",
    })
  }).pipe(Effect.scoped, Effect.runSync)
})

test("App shows a worktree deletion failure and keeps the worktree", () => {
  const workspace = makeWorkspace({
    lastSeq: 2,
    projects: new Map([["/Users/me/hiramake", makeProject("/Users/me/hiramake")]]),
    worktrees: new Map([["/Users/me/wt/feat", makeWorktree("/Users/me/wt/feat", "/Users/me/hiramake", "feat/login")]]),
  })
  Effect.gen(function*() {
    const s = yield* HtmlScene.make(AppNoDeps, {})
    s.loaded("workspace", workspace)
      .loaded("providerModels", { providers: sampleProviderCatalog })
      .childEmit(SidebarNoDeps, SidebarEvents.ClickedRemoveWorktree({ path: "/Users/me/wt/feat" }))
    expect(s.pending[0]?.command.args).toEqual({
      branch: "feat/login",
      threadCount: 0,
      deleteThreads: true,
      deleteBranch: true,
    })
    s.resolve(ConfirmRemoveWorktree, true)
      .fail(RemoveWorktree, new CommandError({ message: "Worktree を削除できませんでした: fatal: not a working tree" }))
    expect(childProps(s, SidebarNoDeps).error).toMatch(/not a working tree/)
    expect(childProps(s, SidebarNoDeps).projects[0]?.worktrees.find((w) => w.path === "/Users/me/wt/feat")?.deleting).toBe(false)
  }).pipe(Effect.scoped, Effect.runSync)
})

test("App reports a branch that could not be deleted after removing its worktree", () => {
  const workspace = makeWorkspace({
    lastSeq: 2,
    projects: new Map([["/Users/me/hiramake", makeProject("/Users/me/hiramake")]]),
    worktrees: new Map([["/Users/me/wt/feat", makeWorktree("/Users/me/wt/feat", "/Users/me/hiramake", "feat/login")]]),
    settings: { ...defaultSettings, deleteBranchWithWorktree: false },
  })
  Effect.gen(function*() {
    const s = yield* HtmlScene.make(AppNoDeps, {})
    s.loaded("workspace", workspace)
      .loaded("providerModels", { providers: sampleProviderCatalog })
      .childEmit(SidebarNoDeps, SidebarEvents.ClickedRemoveWorktree({ path: "/Users/me/wt/feat" }))
    expect(s.pending[0]?.command.args).toMatchObject({ deleteBranch: false })
    s.resolve(ConfirmRemoveWorktree, true)
      .resolve(RemoveWorktree, {
        deletedThreadIds: [],
        branchDeleted: false,
        branchError: "error: cannot delete branch 'feat' used by worktree at '/Users/me/hiramake'",
        seq: 3,
      })
      .resolve(SaveOpenTabs, Component.noop)
      .resolve(SaveLayout, Component.noop)
    expect(childProps(s, SidebarNoDeps).error).toMatch(
      /Worktree は削除されましたが、ブランチを削除できませんでした: .*cannot delete branch 'feat'/,
    )
  }).pipe(Effect.scoped, Effect.runSync)
})

const newWorktree = "/Users/me/wt/brave-otter-x3k9q2"
const workspaceWithNewWorktree = (threads: ReadonlyArray<ThreadState> = []) =>
  makeWorkspace({
    lastSeq: 2,
    projects: new Map([["/Users/me/hiramake", makeProject("/Users/me/hiramake")]]),
    worktrees: new Map([[newWorktree, makeWorktree(newWorktree, "/Users/me/hiramake", "brave-otter-x3k9q2")]]),
    threads: new Map(threads.map((thread) => [thread.threadId, thread])),
  })

/** The App on `path`, whose last tab was just closed. */
const closeLastTab = Effect.fnUntraced(function*(workspace: WorkspaceState, path: string) {
  const s = yield* HtmlScene.make(AppNoDeps, {})
  s.loaded("workspace", workspace)
    .loaded("providerModels", { providers: sampleProviderCatalog })
    .childEmit(SidebarNoDeps, SidebarEvents.SelectedWorktree({ path }))
    .childEmit(WorktreeViewNoDeps, `worktree:${path}`, WorktreeViewEvents.ClosedTab({ key: `auto:${path}` }))
    .resolve(SaveOpenTabs, Component.noop)
  const isDeleting = () => childProps(s, SidebarNoDeps).projects[0]?.worktrees.find((w) => w.path === path)?.deleting
  return { s, isDeleting }
})

test("App removes a worktree whose last tab closes before any message was sent in it", () => {
  Effect.gen(function*() {
    const { s, isDeleting } = yield* closeLastTab(workspaceWithNewWorktree(), newWorktree)
    s.expectExact(DiscardWorktree)
    expect(s.pending[0]?.command.args).toEqual({ path: newWorktree })
    expect(isDeleting()).toBe(true)

    s.resolve(DiscardWorktree, { kept: null, branchError: null })
      .resolve(SaveOpenTabs, Component.noop)
      .resolve(SaveLayout, Component.noop)
      .expectNone()
    expect(childProps(s, SidebarNoDeps)).toMatchObject({ activePath: "/Users/me/hiramake", error: null })
  }).pipe(Effect.scoped, Effect.runSync)
})

test("App asks before removing a closed worktree that has changes, and keeps one a thread was started in", () => {
  Effect.gen(function*() {
    const changed = yield* closeLastTab(workspaceWithNewWorktree(), newWorktree)
    changed.s.resolve(DiscardWorktree, { kept: "changes", branchError: null })
      .expectExact(ConfirmRemoveWorktree)
    expect(changed.s.pending[0]?.command.args).toMatchObject({ branch: "brave-otter-x3k9q2", threadCount: 0 })
    expect(changed.isDeleting()).toBe(false)
    changed.s.resolve(ConfirmRemoveWorktree, false).expectNone()

    const started = yield* closeLastTab(workspaceWithNewWorktree(), newWorktree)
    started.s.resolve(DiscardWorktree, { kept: "threads", branchError: null }).expectNone()
    expect(started.isDeleting()).toBe(false)

    const failed = yield* closeLastTab(workspaceWithNewWorktree(), newWorktree)
    failed.s.fail(DiscardWorktree, new CommandError({ message: "fatal: locked" })).expectNone()
    expect(failed.isDeleting()).toBe(false)
    expect(childProps(failed.s, SidebarNoDeps).error).toBe("fatal: locked")
  }).pipe(Effect.scoped, Effect.runSync)
})

test("App keeps a worktree with a thread, and the project folder, when their last tab closes", () => {
  const thread = makeThread({ threadId: "t1", projectId: "/Users/me/hiramake", worktreeId: newWorktree, cwd: newWorktree, createdSeq: 3, title: "Work" })
  Effect.gen(function*() {
    for (const path of [newWorktree, "/Users/me/hiramake"]) {
      const { s, isDeleting } = yield* closeLastTab(workspaceWithNewWorktree([thread]), path)
      s.expectNone()
      expect(isDeleting()).toBe(false)
      expect(childProps(s, WorktreeViewNoDeps, `worktree:${path}`).tabs).toMatchObject([{ title: "新しいスレッド" }])
    }
  }).pipe(Effect.scoped, Effect.runSync)
})

test("SettingsPanel sets the provider, model and effort that name branches", () => {
  const props = (branchNaming: Settings["branchNaming"], connected = true) => ({
    preferences: defaultPreferences,
    settings: { ...defaultSettings, branchNaming },
    connected,
    providerCatalog: sampleProviderCatalog,
  })
  Effect.gen(function*() {
    const s = yield* HtmlScene.make(SettingsPanelNoDeps, props(null))
    const provider = "命名に使う Provider"
    const model = "命名に使う Model"
    const effort = "命名に使う Effort"
    const change = (key: string, value: string, branchNaming: Settings["branchNaming"]) => {
      s.childEmit(SelectMenu, key, pick(value)).expectExact(UpdateSettings)
      expect(s.pending[0]?.command.args).toEqual({ branchNaming })
      s.resolve(UpdateSettings, { settings: { ...defaultSettings, branchNaming }, seq: 5 }).props(props(branchNaming))
    }
    s.click(HtmlLocator.role("button", { name: "Worktree" }))
      .expect(HtmlLocator.role("combobox", { name: provider })).toHaveText(showing("スレッドと同じ"))
      .expect(HtmlLocator.role("combobox", { name: model })).toBeAbsent()
      .expect(HtmlLocator.role("combobox", { name: effort })).toBeAbsent()
    expect(selectValues(s, "branch-naming:provider", provider)).toEqual(["", "claude", "antigravity"])

    const logo = Locator.tag("img").pipe(Locator.inside(HtmlLocator.role("combobox", { name: provider })))
    s.expect(logo).toBeAbsent()
    change("branch-naming:provider", "claude", { provider: "claude", model: null, effort: null })
    s.expect(logo).toHaveAttribute("src", providerLogos.claude.src)
    expect(selectValues(s, "branch-naming:model", model)).toEqual(["", "default", "opus", "sonnet", "haiku"])
    // The default model's levels
    expect(selectValues(s, "branch-naming:effort", effort)).toEqual(["", "low", "medium", "high", "xhigh", "max"])
    change("branch-naming:effort", "max", { provider: "claude", model: null, effort: "max" })
    // Another model keeps the effort as far as it has it
    change("branch-naming:model", "sonnet", { provider: "claude", model: "sonnet", effort: "high" })
    expect(selectValues(s, "branch-naming:effort", effort)).toEqual(["", "low", "medium", "high"])
    change("branch-naming:model", "haiku", { provider: "claude", model: "haiku", effort: null })
    s.expect(HtmlLocator.role("combobox", { name: effort })).toBeAbsent()
    // Another provider has neither
    change("branch-naming:provider", "antigravity", { provider: "antigravity", model: null, effort: null })

    // A model that is no longer offered still shows, and so does its effort
    s.props(props({ provider: "antigravity", model: "gone", effort: "low" }, false))
      .expect(HtmlLocator.role("combobox", { name: model })).toHaveText(showing("gone"))
      .expect(HtmlLocator.role("combobox", { name: model })).toBeDisabled()
      .expect(HtmlLocator.role("combobox", { name: effort })).toHaveText(showing("Low"))
      .props(props({ provider: "antigravity", model: null, effort: null }))
    change("branch-naming:provider", "", null)
  }).pipe(Effect.scoped, Effect.runSync)
})

test("SettingsPanel sets the provider, model and effort of each git action", () => {
  const props = (gitActions: Settings["gitActions"]) => ({
    preferences: defaultPreferences,
    settings: { ...defaultSettings, gitActions },
    connected: true,
    providerCatalog: sampleProviderCatalog,
  })
  Effect.gen(function*() {
    let current = defaultSettings.gitActions
    const s = yield* HtmlScene.make(SettingsPanelNoDeps, props(current))
    const change = (action: GitAction, part: string, value: string, model: Settings["gitActions"][GitAction]) => {
      s.childEmit(SelectMenu, `git-action:${action}:${part}`, pick(value)).expectExact(UpdateSettings)
      expect(s.pending[0]?.command.args).toEqual({ gitActions: { [action]: model } })
      current = { ...current, [action]: model }
      s.resolve(UpdateSettings, { settings: { ...defaultSettings, gitActions: current }, seq: 5 }).props(props(current))
    }
    s.click(HtmlLocator.role("button", { name: "Git 操作" }))
    for (const action of GitActions) {
      // No thread goes before an action, so there is always a provider
      expect(selectValues(s, `git-action:${action}:provider`, `「${GIT_OPERATION_LABELS[action]}」に使う Provider`)).toEqual([
        "claude",
        "antigravity",
      ])
    }
    change("commit", "model", "sonnet", { provider: "claude", model: "sonnet", effort: null })
    change("commit", "effort", "low", { provider: "claude", model: "sonnet", effort: "low" })
    change("resolveConflicts", "provider", "antigravity", { provider: "antigravity", model: null, effort: null })
    expect(selectedValue(s, "git-action:commit:model", "「コミット」に使う Model")).toBe("sonnet")
  }).pipe(Effect.scoped, Effect.runSync)
})

test("SettingsPanel toggles whether deleting a worktree deletes its local branch", () => {
  Effect.gen(function*() {
    const s = yield* HtmlScene.make(SettingsPanelNoDeps, {
      preferences: defaultPreferences,
      settings: defaultSettings,
      connected: true,
    })
    const toggle = HtmlLocator.role("switch", { name: /^Worktree のローカルブランチも削除する/ })
    s.click(HtmlLocator.role("button", { name: "Worktree" }))
      .expect(toggle).toBeChecked()
      .click(toggle)
      .expectExact(UpdateSettings)
    expect(s.pending[0]?.command.args).toEqual({ deleteBranchWithWorktree: false })
    s.resolve(UpdateSettings, {
      settings: { ...defaultSettings, deleteBranchWithWorktree: false },
      seq: 6,
    })
      .props({
        preferences: defaultPreferences,
        settings: { ...defaultSettings, deleteBranchWithWorktree: false },
        connected: true,
      })
      .expect(toggle).toBeChecked(false)
      .expect(HtmlLocator.role("switch", { name: /^Worktree のスレッドも削除する/ })).toBeChecked()
  }).pipe(Effect.scoped, Effect.runSync)
})

test("SettingsPanel toggles whether the server pulls the primary branches", () => {
  Effect.gen(function*() {
    const s = yield* HtmlScene.make(SettingsPanelNoDeps, {
      preferences: defaultPreferences,
      settings: defaultSettings,
      connected: true,
    })
    const toggle = HtmlLocator.role("switch", { name: /^リモートの変更を自動で取り込む/ })
    s.click(HtmlLocator.role("button", { name: "Git 操作" }))
      .expect(toggle).toBeChecked()
      .click(toggle)
      .expectExact(UpdateSettings)
    expect(s.pending[0]?.command.args).toEqual({ pullPrimaryBranch: false })
    s.resolve(UpdateSettings, { settings: { ...defaultSettings, pullPrimaryBranch: false }, seq: 6 })
      .props({
        preferences: defaultPreferences,
        settings: { ...defaultSettings, pullPrimaryBranch: false },
        connected: true,
      })
      .expect(toggle).toBeChecked(false)
  }).pipe(Effect.scoped, Effect.runSync)
})

test("SettingsPanel configures per-agent permission mode, default model/effort, visible models, and refreshes models", () => {
  Effect.gen(function*() {
    const s = yield* HtmlScene.make(SettingsPanelNoDeps, {
      preferences: defaultPreferences,
      settings: defaultSettings,
      connected: true,
      providerCatalog: sampleProviderCatalog,
    })

    s.click(HtmlLocator.role("button", { name: "エージェント" }))

    // Change Antigravity permission mode
    s.childEmit(
      AgentsSection,
      AgentsSectionEvents.ChangedAgentPermissionMode({ provider: "antigravity", permissionMode: "auto" }),
    ).expectExact(UpdateSettings)
    expect(s.pending[0]?.command.args).toEqual({ agents: { antigravity: { permissionMode: "auto" } } })
    const afterMode: Settings = {
      ...defaultSettings,
      agents: {
        ...defaultSettings.agents,
        antigravity: { permissionMode: "auto", defaultModel: null, defaultEffort: null, visibleModels: null },
      },
    }
    s.resolve(UpdateSettings, { settings: afterMode, seq: 7 })
      .props({ preferences: defaultPreferences, settings: afterMode, connected: true, providerCatalog: sampleProviderCatalog })
    expect(childProps(s, AgentsSection).agents.antigravity.permissionMode).toBe("auto")

    // Configure Claude default model and default effort
    s.childEmit(
      AgentsSection,
      AgentsSectionEvents.ChangedAgentDefaultModel({ provider: "claude", model: "opus" }),
    ).expectExact(UpdateSettings)
    expect(s.pending[0]?.command.args).toEqual({ agents: { claude: { defaultModel: "opus" } } })
    const afterDefaultModel: Settings = {
      ...afterMode,
      agents: {
        ...afterMode.agents,
        claude: { permissionMode: "default", defaultModel: "opus", defaultEffort: null, visibleModels: null },
      },
    }
    s.resolve(UpdateSettings, { settings: afterDefaultModel, seq: 8 })
      .props({ preferences: defaultPreferences, settings: afterDefaultModel, connected: true, providerCatalog: sampleProviderCatalog })
    expect(childProps(s, AgentsSection).agents.claude.defaultModel).toBe("opus")

    s.childEmit(
      AgentsSection,
      AgentsSectionEvents.ChangedAgentDefaultEffort({ provider: "claude", effort: "high" }),
    ).expectExact(UpdateSettings)
    expect(s.pending[0]?.command.args).toEqual({ agents: { claude: { defaultEffort: "high" } } })
    const afterDefaultEffort: Settings = {
      ...afterDefaultModel,
      agents: {
        ...afterDefaultModel.agents,
        claude: { permissionMode: "default", defaultModel: "opus", defaultEffort: "high", visibleModels: null },
      },
    }
    s.resolve(UpdateSettings, { settings: afterDefaultEffort, seq: 9 })
      .props({ preferences: defaultPreferences, settings: afterDefaultEffort, connected: true, providerCatalog: sampleProviderCatalog })
    expect(childProps(s, AgentsSection).agents.claude.defaultEffort).toBe("high")

    // Unchecking the active defaultModel sends both visibleModels and defaultModel: null
    s.childEmit(
      AgentsSection,
      AgentsSectionEvents.ToggledAgentModel({ provider: "claude", modelId: "opus", checked: false }),
    ).expectExact(UpdateSettings)
    expect(s.pending[0]?.command.args).toEqual({
      agents: { claude: { visibleModels: ["default", "sonnet", "haiku"], defaultModel: null } },
    })
    const afterUncheck: Settings = {
      ...afterDefaultEffort,
      agents: {
        ...afterDefaultEffort.agents,
        claude: {
          permissionMode: "default",
          defaultModel: null,
          defaultEffort: "high",
          visibleModels: ["default", "sonnet", "haiku"],
        },
      },
    }
    s.resolve(UpdateSettings, { settings: afterUncheck, seq: 10 })
      .props({ preferences: defaultPreferences, settings: afterUncheck, connected: true, providerCatalog: sampleProviderCatalog })

    // Re-checking the last missing model normalizes visibleModels back to null
    s.childEmit(
      AgentsSection,
      AgentsSectionEvents.ToggledAgentModel({ provider: "claude", modelId: "opus", checked: true }),
    ).expectExact(UpdateSettings)
    expect(s.pending[0]?.command.args).toEqual({
      agents: { claude: { visibleModels: null } },
    })
    s.resolve(UpdateSettings, { settings: afterDefaultEffort, seq: 11 })
      .props({ preferences: defaultPreferences, settings: afterDefaultEffort, connected: true, providerCatalog: sampleProviderCatalog })

    // Clear resets visibleModels: [] and clears defaultModel if one is active; Select all resets to null
    s.childEmit(AgentsSection, AgentsSectionEvents.ClickedClearAgentModels({ provider: "claude" }))
      .expectExact(UpdateSettings)
    expect(s.pending[0]?.command.args).toEqual({
      agents: { claude: { visibleModels: [], defaultModel: null } },
    })
    s.resolve(UpdateSettings, { settings: afterMode, seq: 12 })
      .childEmit(AgentsSection, AgentsSectionEvents.ClickedSelectAllAgentModels({ provider: "claude" }))
      .expectExact(UpdateSettings)
    expect(s.pending[0]?.command.args).toEqual({ agents: { claude: { visibleModels: null } } })
    s.resolve(UpdateSettings, { settings: afterMode, seq: 13 })

    // Refresh models triggers RefreshProviderModels
    s.childEmit(AgentsSection, AgentsSectionEvents.ClickedRefreshModels())
      .expectExact(RefreshProviderModels)
      .resolve(RefreshProviderModels, { providers: sampleProviderCatalog })
  }).pipe(Effect.scoped, Effect.runSync)
})

test("AgentsSection renders per-agent selects, visible model checkboxes, loading, and error states", () => {
  Effect.gen(function*() {
    const s = yield* HtmlScene.make(AgentsSection, {
      agents: defaultSettings.agents,
      connected: true,
      saving: false,
      refreshing: false,
      providerCatalog: sampleProviderCatalog,
      modelsLoading: false,
    })

    const claudeRegion = HtmlLocator.role("region", { name: "Claude" })
    const agyRegion = HtmlLocator.role("region", { name: "Antigravity" })
    const agyPermSelect = HtmlLocator.role("combobox", { name: "権限モード" }).pipe(Locator.inside(agyRegion))
    const claudeDefaultModel = HtmlLocator.role("combobox", { name: "デフォルト Model" }).pipe(Locator.inside(claudeRegion))
    const claudeDefaultEffort = HtmlLocator.role("combobox", { name: "デフォルト Effort" }).pipe(
      Locator.inside(claudeRegion),
    )

    // Antigravity omits dontAsk permission mode and max effort
    expect(selectValues(s, "antigravity:permission", "権限モード"))
      .toEqual(["default", "acceptEdits", "auto", "plan", "bypassPermissions"])
    expect(selectValues(s, "claude:permission", "権限モード"))
      .toEqual(["default", "acceptEdits", "auto", "plan", "dontAsk", "bypassPermissions"])
    expect(selectValues(s, "antigravity:default-effort", "デフォルト Effort"))
      .toEqual(["", "low", "medium", "high", "xhigh"])
    expect(selectValues(s, "claude:default-effort", "デフォルト Effort"))
      .toEqual(["", "low", "medium", "high", "xhigh", "max"])

    s.childEmit(SelectMenu, "antigravity:permission", pick("auto"))
      .emitted(AgentsSectionEvents.ChangedAgentPermissionMode({ provider: "antigravity", permissionMode: "auto" }))
      .props({
        agents: {
          ...defaultSettings.agents,
          antigravity: { permissionMode: "auto", defaultModel: null, defaultEffort: null, visibleModels: null },
          claude: { permissionMode: "default", defaultModel: "opus", defaultEffort: "high", visibleModels: null },
        },
        connected: true,
        saving: false,
        refreshing: false,
        providerCatalog: sampleProviderCatalog,
        modelsLoading: false,
      })
      .expect(agyPermSelect).toHaveText(showing("auto — モデルが自動判定"))
      .expect(claudeDefaultModel).toHaveText(showing("Opus 5.5"))
      .expect(claudeDefaultEffort).toHaveText(showing("High"))

    const opusCheckbox = HtmlLocator.role("checkbox", { name: /^Opus 5\.5/ }).pipe(Locator.inside(claudeRegion))
    s.expect(opusCheckbox).toBeChecked()
      .childEmit(Checkbox, "claude:model:opus", toggled(false))
      .emitted(AgentsSectionEvents.ToggledAgentModel({ provider: "claude", modelId: "opus", checked: false }))
      .props({
        agents: {
          ...defaultSettings.agents,
          claude: { permissionMode: "default", defaultModel: null, defaultEffort: "high", visibleModels: [] },
        },
        connected: true,
        saving: false,
        refreshing: false,
        providerCatalog: sampleProviderCatalog,
        modelsLoading: false,
      })
      .expect(opusCheckbox).toBeChecked(false)
      .expect(Locator.text("モデルが選択されていません — 入力欄ではエージェントのデフォルトが使用されます。")).toExist()
      .click(nth(HtmlLocator.role("button", { name: "すべて選択" }), 0))
      .emitted(AgentsSectionEvents.ClickedSelectAllAgentModels({ provider: "claude" }))
      .click(HtmlLocator.role("button", { name: "モデル一覧を更新" }))
      .emitted(AgentsSectionEvents.ClickedRefreshModels())

    s.props({
      agents: defaultSettings.agents,
      connected: true,
      saving: false,
      refreshing: false,
      modelsLoading: true,
      modelsError: "Failed to fetch models",
    })
      .expect(HtmlLocator.role("alert")).toHaveText("Failed to fetch models")
      .expect(HtmlLocator.role("button", { name: "モデル一覧を更新" })).toBeDisabled()
      .expect(nth(Locator.text("利用可能なモデルを読み込み中…"), 0)).toExist()
  }).pipe(Effect.scoped, Effect.runSync)
})

test("SettingsPanel shows loading and error states for provider models", () => {
  Effect.gen(function*() {
    const s = yield* HtmlScene.make(SettingsPanelNoDeps, {
      preferences: defaultPreferences,
      settings: defaultSettings,
      connected: true,
      modelsLoading: true,
      modelsError: "Failed to fetch models",
    })
    s.click(HtmlLocator.role("button", { name: "エージェント" }))
    expect(childProps(s, AgentsSection)).toMatchObject({
      modelsLoading: true,
      modelsError: "Failed to fetch models",
    })
  }).pipe(Effect.scoped, Effect.runSync)
})

test("App lists threads kept from deleted worktrees in the project folder's history, read-only", () => {
  const kept = makeThread({ threadId: "t-kept", projectId: "/Users/me/hiramake", worktreeId: "/Users/me/wt/old", cwd: "/Users/me/wt/old", createdSeq: 3, title: "Kept task" })
  const workspace = makeWorkspace({
    lastSeq: 4,
    projects: new Map([["/Users/me/hiramake", makeProject("/Users/me/hiramake")]]),
    worktrees: new Map([
      ["/Users/me/wt/old", { ...makeWorktree("/Users/me/wt/old", "/Users/me/hiramake", "old"), removed: true }],
    ]),
    threads: new Map([[kept.threadId, kept]]),
    settings: { ...defaultSettings, deleteThreadsWithWorktree: false },
  })

  Effect.gen(function*() {
    const s = yield* HtmlScene.make(AppNoDeps, {})
    const rootView = "worktree:/Users/me/hiramake"
    s.loaded("workspace", workspace)
      .loaded("providerModels", { providers: sampleProviderCatalog })
    expect(childProps(s, SidebarNoDeps)).toMatchObject({
      activePath: "/Users/me/hiramake",
      projects: [{ worktrees: [{ path: "/Users/me/hiramake", label: "main" }] }],
    })
    s.click(railButton("履歴")).resolve(SaveLayout, Component.noop)
    expect(childProps(s, ThreadHistory).items).toMatchObject([
      { threadId: "t-kept", title: "Kept task", removedBranch: "old" },
    ])

    s.childEmit(ThreadHistory, "history:/Users/me/hiramake", ThreadHistoryEvents.OpenedThread({ threadId: "t-kept" }))
      .resolve(SaveOpenTabs, Component.noop)
      .expectBound({
        ...sidePanelChildren("/Users/me/hiramake"),
        panels: [
          {
            key: "t-kept",
            props: {
              thread: kept,
              branch: null,
              homeDir: null,
              connected: true,
              archived: true,
              sendKey: "mod-enter",
              agentSettings: defaultSettings.agents.claude,
              providerCatalog: sampleProviderCatalog[0]!,
              modelsLoading: false,
            },
          },
        ],
      })
    expect(childProps(s, WorktreeViewNoDeps, rootView)).toMatchObject({
      activeKey: "t-kept",
      tabs: [{ key: "t-kept", title: "Kept task" }],
    })
  }).pipe(Effect.scoped, Effect.runSync)
})

test("NewThreadConfigRow renders provider, model, effort selects and loading/default states", () => {
  const agentsSettings: Settings["agents"] = {
    claude: {
      permissionMode: "acceptEdits",
      defaultModel: "opus",
      defaultEffort: "xhigh",
      visibleModels: ["opus", "sonnet", "haiku"],
    },
    antigravity: {
      permissionMode: "auto",
      defaultModel: null,
      defaultEffort: null,
      visibleModels: ["gemini-4-neon", "gemini-4-carbon", "gemini-pro-orchestrator-neon"],
    },
  }

  Effect.gen(function*() {
    const s = yield* HtmlScene.make(NewThreadConfigRow, {
      provider: "claude",
      model: "",
      effort: "",
      starting: false,
      agentsSettings,
      providerCatalog: sampleProviderCatalog,
      modelsLoading: false,
    })

    const providerSelect = HtmlLocator.role("combobox", { name: "Provider" })
    const modelSelect = HtmlLocator.role("combobox", { name: "Model" })
    const effortSelect = HtmlLocator.role("combobox", { name: "Effort" })

    // Permission mode select is removed from NewThreadPanel
    s.expect(HtmlLocator.role("combobox", { name: "権限モード" })).toBeAbsent()
    expect(selectValues(s, "model", "Model")).toEqual(["opus", "sonnet", "haiku"])
    s.expect(modelSelect).toHaveText(showing("Opus 5.5"))
      .expect(effortSelect).toHaveText(showing("Extra High"))

    // Switching to sonnet clamps xhigh -> high; switching to haiku hides effort select
    s.childEmit(SelectMenu, "model", pick("sonnet"))
      .emitted(NewThreadConfigRowEvents.ChangedModel({ value: "sonnet" }))
      .props({
        provider: "claude",
        model: "sonnet",
        effort: "",
        starting: false,
        agentsSettings,
        providerCatalog: sampleProviderCatalog,
        modelsLoading: false,
      })
      .expect(effortSelect).toHaveText(showing("High"))
      .props({
        provider: "claude",
        model: "haiku",
        effort: "",
        starting: false,
        agentsSettings,
        providerCatalog: sampleProviderCatalog,
        modelsLoading: false,
      })
      .expect(effortSelect).toBeAbsent()

    s.childEmit(SelectMenu, "provider", pick("antigravity"))
      .emitted(NewThreadConfigRowEvents.ChangedProvider({ provider: "antigravity" }))
      .props({
        provider: "antigravity",
        model: "",
        effort: "",
        starting: false,
        agentsSettings,
        providerCatalog: sampleProviderCatalog,
        modelsLoading: false,
      })
      .expect(providerSelect).toHaveText(showing("Antigravity"))
    expect(selectValues(s, "model", "Model")).toEqual([
      "gemini-4-neon",
      "gemini-4-carbon",
      "gemini-pro-orchestrator-neon",
    ])
    s.expect(effortSelect).toHaveText(showing("High"))

    // Loading / unavailable catalog fallback
    s.props({
      provider: "claude",
      model: "",
      effort: "",
      starting: false,
      agentsSettings: defaultSettings.agents,
      modelsLoading: true,
    })
      .expect(modelSelect).toBeDisabled()
      .expect(modelSelect).toHaveText(showing("読み込み中…"))
      .props({
        provider: "claude",
        model: "",
        effort: "",
        starting: false,
        agentsSettings: defaultSettings.agents,
        modelsLoading: false,
      })
      .expect(modelSelect).toBeDisabled(false)
      .expect(modelSelect).toHaveText(showing("デフォルト"))
  }).pipe(Effect.scoped, Effect.runSync)
})

test("NewThreadPanel switches provider, updates model and effort selects from settings and catalog, sends without permissionMode, and emits Started", () => {
  Effect.gen(function*() {
    const s = yield* HtmlScene.make(NewThreadPanelNoDeps, {
      cwd: "/workspace",
      title: "workspace · main",
      connected: true,
      agentsSettings: {
        claude: {
          permissionMode: "acceptEdits",
          defaultModel: "opus",
          defaultEffort: "xhigh",
          visibleModels: ["opus", "sonnet", "haiku"],
        },
        antigravity: {
          permissionMode: "auto",
          defaultModel: null,
          defaultEffort: null,
          visibleModels: ["gemini-4-neon", "gemini-4-carbon", "gemini-pro-orchestrator-neon"],
        },
      },
      providerCatalog: sampleProviderCatalog,
    })
    const sendBtn = HtmlLocator.role("button", { name: "送信" })

    s.expect(sendBtn).toBeDisabled()
      .childEmit(NewThreadConfigRow, NewThreadConfigRowEvents.ChangedProvider({ provider: "antigravity" }))
      .childEmit(NewThreadConfigRow, NewThreadConfigRowEvents.ChangedEffort({ value: "xhigh" }))
      .childEmit(NewThreadConfigRow, NewThreadConfigRowEvents.ChangedModel({ value: "gemini-4-carbon" }))
    expect(childProps(s, NewThreadConfigRow)).toMatchObject({
      provider: "antigravity",
      model: "gemini-4-carbon",
      effort: "xhigh",
    })

    expect(childProps(s, PromptInput)).toMatchObject({
      cwd: "/workspace",
      provider: "antigravity",
      sendKey: "mod-enter",
      variant: "start",
    })

    s.childEmit(PromptInput, PromptInputEvents.Updated({ value: "Inspect repo" }))
      .expect(sendBtn).toBeDisabled(false)
      .childEmit(PromptInput, PromptInputEvents.Submitted())
      .expectExact(StartThread)
    expect(s.pending[0]?.command.args).toEqual({
      provider: "antigravity",
      cwd: "/workspace",
      model: "gemini-4-carbon",
      effort: "high",
      initialMessage: { text: "Inspect repo" },
    })
    s.resolve(StartThread, { threadId: "t-agy" })
      .emitted(NewThreadPanelEvents.Started({ threadId: "t-agy" }))
    expect(childProps(s, PromptInput).value).toBe("")
  }).pipe(Effect.scoped, Effect.runSync)
})

test("NewThreadPanel shows loading/default option when catalog is unavailable", () => {
  Effect.gen(function*() {
    const s = yield* HtmlScene.make(NewThreadPanelNoDeps, {
      cwd: "/workspace",
      title: "workspace · main",
      connected: true,
      modelsLoading: true,
    })
    expect(childProps(s, NewThreadConfigRow).modelsLoading).toBe(true)
    s.props({ cwd: "/workspace", title: "workspace · main", connected: true, modelsLoading: false })
    expect(childProps(s, NewThreadConfigRow).modelsLoading).toBe(false)
  }).pipe(Effect.scoped, Effect.runSync)
})

test("NewThreadPanel preserves draft on StartThread failure", () => {
  Effect.gen(function*() {
    const s = yield* HtmlScene.make(NewThreadPanelNoDeps, {
      cwd: "/workspace",
      title: "workspace · main",
      connected: true,
      sendKey: "enter",
    })
    expect(childProps(s, PromptInput).sendKey).toBe("enter")

    s.childEmit(PromptInput, PromptInputEvents.Updated({ value: "First line" }))
      .click(HtmlLocator.role("button", { name: "送信" }))
      .expectExact(StartThread)
      .fail(StartThread, new CommandError({ message: "Provider down" }))
      .expect(HtmlLocator.role("alert")).toHaveText(/Provider down/)
    expect(childProps(s, PromptInput).value).toBe("First line")
    s.click(HtmlLocator.role("button", { name: "エラーを閉じる" }))
      .expect(HtmlLocator.role("alert")).toBeAbsent()
      .childEmit(PromptInput, PromptInputEvents.Submitted())
      .expectExact(StartThread)
      .resolve(StartThread, { threadId: "t1" })
      .emitted(NewThreadPanelEvents.Started({ threadId: "t1" }))
  }).pipe(Effect.scoped, Effect.runSync)
})

test("ThreadComposer sends the draft, emits Failed/ClearedError, and clears the draft on success", () => {
  Effect.gen(function*() {
    const s = yield* HtmlScene.make(ThreadComposerNoDeps, {
      threadId: "t1",
      cwd: "/repo",
      provider: "claude",
      status: "idle",
      model: "default",
      effort: "high",
      connected: true,
    })
    const sendBtn = HtmlLocator.role("button", { name: "送信" })

    expect(childProps(s, PromptInput)).toMatchObject({ cwd: "/repo", provider: "claude", variant: "reply" })
    s.expect(sendBtn).toBeDisabled()
      .childEmit(PromptInput, PromptInputEvents.Updated({ value: "Inspect src/index.ts" }))
      .expect(sendBtn).toBeDisabled(false)
      .childEmit(PromptInput, PromptInputEvents.Submitted())
      .expectExact(SendTurn)
      .emitted(ThreadComposerEvents.ClearedError())
    expect(s.pending[0]?.command.args).toEqual({ threadId: "t1", message: { text: "Inspect src/index.ts" } })
    expect(childProps(s, PromptInput).disabled).toBe(true)
    s.resolve(SendTurn, { turnId: "turn-1" })
    expect(childProps(s, PromptInput).value).toBe("")

    s.childEmit(PromptInput, PromptInputEvents.Updated({ value: "Keep on failure" }))
      .click(sendBtn)
      .expectExact(SendTurn)
      .emitted(ThreadComposerEvents.ClearedError())
      .fail(SendTurn, new CommandError({ message: "send failed" }))
      .emitted(ThreadComposerEvents.Failed({ message: "send failed" }))
    expect(childProps(s, PromptInput).value).toBe("Keep on failure")
  }).pipe(Effect.scoped, Effect.runSync)
})

test("ThreadPanel binds composer and approvals, routes failed/cleared error events, and renders ThreadTimeline", () => {
  const thread = makeThread({
    status: "running",
    activeTurnId: "turn-1",
    title: "Inspect workspace",
    pendingApprovals: [
      {
        requestId: "req-1",
        toolName: "Bash",
        inputJson: '{\n  "command": "rm -rf tmp"\n}',
        reason: "Needs shell permission",
        at: "2026-12-13T10:00:02.000Z",
      },
      {
        requestId: "req-2",
        toolName: "Write",
        inputJson: '{\n  "path": "a.txt"\n}',
        reason: null,
        at: "2026-12-13T10:00:03.000Z",
      },
    ],
  })

  Effect.gen(function*() {
    const s = yield* HtmlScene.make(ThreadPanelNoDeps, {
      thread,
      connected: true,
    })

    s.expectBound({
      composer: { key: "composer" },
      approvals: ["req-1", "req-2"],
    })
    expect(childProps(s, ThreadTimeline)).toEqual({
      threadId: thread.threadId,
      provider: thread.provider,
      cwd: thread.cwd,
      pendingApprovalsCount: 2,
    })
    expect(childProps(s, ThreadComposerNoDeps, "composer")).toEqual({
      threadId: "t1",
      cwd: thread.cwd,
      provider: "claude",
      status: "running",
      model: thread.model,
      effort: thread.effort,
      connected: true,
    })

    s.childEmit(ThreadComposerNoDeps, "composer", ThreadComposerEvents.Failed({ message: "Turn failed" }))
      .expect(HtmlLocator.role("alert")).toHaveText(/Turn failed/)
      .childEmit(ThreadComposerNoDeps, "composer", ThreadComposerEvents.ClearedError())
      .expect(HtmlLocator.role("alert")).toBeAbsent()

    s.childEmit(ApprovalCardNoDeps, "req-1", ApprovalCardEvents.Failed({ message: "Approval failed" }))
      .expect(HtmlLocator.role("alert")).toHaveText(/Approval failed/)
      .click(HtmlLocator.role("button", { name: "エラーを閉じる" }))
      .expect(HtmlLocator.role("alert")).toBeAbsent()
  }).pipe(Effect.scoped, Effect.runSync)
})

test("ThreadComposer supports interrupt with no session controls", () => {
  Effect.gen(function*() {
    const s = yield* HtmlScene.make(ThreadComposerNoDeps, {
      threadId: "t1",
      cwd: "/repo",
      provider: "claude",
      status: "running",
      model: "default",
      effort: "high",
      connected: true,
    })
    s.click(HtmlLocator.role("button", { name: "中断" }))
      .expectExact(InterruptThread)
      .emitted(ThreadComposerEvents.ClearedError())
    expect(s.pending[0]?.command.args).toEqual({ threadId: "t1" })
    s.resolve(InterruptThread, { threadId: "t1" })
      .expect(HtmlLocator.role("button", { name: "Stop Thread" })).toBeAbsent()
      .expect(HtmlLocator.role("button", { name: "Resume Thread" })).toBeAbsent()
  }).pipe(Effect.scoped, Effect.runSync)
})

test("ApprovalCard supports allow/deny with reason and emits Failed/ClearedError", () => {
  const bashApproval = {
    requestId: "req-1",
    toolName: "Bash",
    inputJson: '{\n  "command": "rm -rf tmp"\n}',
    reason: "Needs shell permission",
    at: "2026-12-13T10:00:02.000Z",
  }
  const writeApproval = {
    requestId: "req-2",
    toolName: "Write",
    inputJson: '{\n  "path": "a.txt"\n}',
    reason: null,
    at: "2026-12-13T10:00:03.000Z",
  }

  Effect.gen(function*() {
    const denyScene = yield* HtmlScene.make(ApprovalCardNoDeps, {
      threadId: "t1",
      cwd: "/repo",
      approval: bashApproval,
      connected: true,
    })
    const denyInput = HtmlLocator.label("Bash の拒否理由")
    denyScene.type(denyInput, "Too risky")
      .click(HtmlLocator.role("button", { name: "拒否" }))
      .expectExact(RespondToApproval)
      .emitted(ApprovalCardEvents.ClearedError())
    expect(denyScene.pending[0]?.command.args).toEqual({
      threadId: "t1",
      requestId: "req-1",
      decision: "deny",
      message: "Too risky",
    })
    denyScene.resolve(RespondToApproval, { requestId: "req-1" })

    const allowScene = yield* HtmlScene.make(ApprovalCardNoDeps, {
      threadId: "t1",
      cwd: "/repo",
      approval: writeApproval,
      connected: true,
    })
    allowScene.click(HtmlLocator.role("button", { name: "許可" }))
      .expectExact(RespondToApproval)
      .emitted(ApprovalCardEvents.ClearedError())
    expect(allowScene.pending[0]?.command.args).toEqual({
      threadId: "t1",
      requestId: "req-2",
      decision: "allow",
      message: null,
    })
    allowScene.fail(RespondToApproval, new CommandError({ message: "deny error" }))
      .emitted(ApprovalCardEvents.Failed({ message: "deny error" }))
  }).pipe(Effect.scoped, Effect.runSync)
})

test("TimelineList shows empty state and scrolls to bottom when items or pending approvals increase", () => {
  Effect.gen(function*() {
    const s = yield* HtmlScene.make(TimelineList, {
      items: [],
      provider: "claude",
      cwd: "/repo",
      pendingApprovalsCount: 0,
    })
    s.expect(Locator.text("下の入力欄からメッセージを送って作業を開始してください。")).toExist()
      .expectNone()

    const first = userMessage("First prompt")
    s.props({
      items: [first],
      provider: "claude",
      cwd: "/repo",
      pendingApprovalsCount: 0,
    })
      .expectExact(HtmlCommand.ScrollIntoView)
      .resolve(HtmlCommand.ScrollIntoView, { found: true })
    expect(hasChild(s, TimelineItemView, first.id)).toBe(true)

    s.props({
      items: [first],
      provider: "claude",
      cwd: "/repo",
      pendingApprovalsCount: 1,
    })
      .expectExact(HtmlCommand.ScrollIntoView)
      .resolve(HtmlCommand.ScrollIntoView, { found: true })
  }).pipe(Effect.scoped, Effect.runSync)
})

test("TimelineList opens at its last item", () => {
  Effect.gen(function*() {
    const s = yield* HtmlScene.make(TimelineList, {
      items: [userMessage("First prompt")],
      provider: "claude",
      cwd: "/repo",
      pendingApprovalsCount: 0,
    })
    s.expectExact(HtmlCommand.ScrollIntoView).resolve(HtmlCommand.ScrollIntoView, { found: true })
  }).pipe(Effect.scoped, Effect.runSync)
})

test("ThreadTimeline loads the thread's items, and draws the list once they are here", () => {
  Effect.gen(function*() {
    const s = yield* HtmlScene.make(ThreadTimeline, {
      threadId: "t1",
      provider: "claude",
      cwd: "/repo",
      pendingApprovalsCount: 2,
    })
    s.expect(HtmlLocator.role("status")).toHaveText("会話を読み込み中…")
    const items = [userMessage("First prompt")]
    s.loaded("items", items).expect(HtmlLocator.role("status")).toBeAbsent()
    expect(childProps(s, TimelineList)).toEqual({
      items,
      provider: "claude",
      cwd: "/repo",
      pendingApprovalsCount: 2,
    })
  }).pipe(Effect.scoped, Effect.runSync)
})

test("TimelineItemView renders Markdown, thinking cards, and subagent badges", () => {
  const items = [
    {
      _tag: "Thinking",
      id: "seq-2",
      turnId: "turn-1",
      text: "Inspecting workspace first",
      streaming: false,
      parentToolUseId: null,
      at: "2026-12-13T10:00:02.000Z",
    },
    {
      _tag: "AssistantMessage",
      id: "seq-3",
      turnId: "turn-1",
      text: "# Summary\n\n- Check [docs](https://example.com)\n\n```ts\nconst x = 1\n```\n\n<div>raw</div>",
      streaming: false,
      parentToolUseId: null,
      at: "2026-12-13T10:00:03.000Z",
    },
    {
      _tag: "AssistantMessage",
      id: "seq-4",
      turnId: "turn-1",
      text: "Subagent **result**",
      streaming: false,
      parentToolUseId: "tu-agent",
      at: "2026-12-13T10:00:04.000Z",
    },
    {
      _tag: "ToolCall",
      id: "seq-5",
      turnId: "turn-1",
      toolUseId: "tu-sub-1",
      name: "Read",
      inputJson: "{}",
      status: "completed",
      output: "ok",
      parentToolUseId: "tu-agent",
      at: "2026-12-13T10:00:05.000Z",
    },
  ] as const

  Effect.gen(function*() {
    const thinkingScene = yield* HtmlScene.make(TimelineItemView, {
      item: items[0],
      provider: "claude",
      cwd: "/repo",
    })
    thinkingScene.expect(Locator.text("思考プロセス")).toExist()
      .expect(Locator.text("Inspecting workspace first")).toExist()

    const assistantScene = yield* HtmlScene.make(TimelineItemView, {
      item: items[1],
      provider: "claude",
      cwd: "/repo",
    })
    assistantScene.expect(HtmlLocator.role("heading", { name: "Summary" })).toExist()
      .expect(HtmlLocator.role("heading", { name: "Summary" })).toHaveAttribute("class", /\S/)
      .expect(Locator.testId("md-code-header")).toHaveText("ts")
      .expect(HtmlLocator.role("link", { name: "docs" })).toHaveAttributes({
        href: "https://example.com",
        target: "_blank",
        rel: "noopener noreferrer",
      })

    const subagentMsgScene = yield* HtmlScene.make(TimelineItemView, {
      item: items[2],
      provider: "claude",
      cwd: "/repo",
    })
    subagentMsgScene.expect(Locator.text("Subagent")).toExist()

    const subagentToolScene = yield* HtmlScene.make(TimelineItemView, {
      item: items[3],
      provider: "claude",
      cwd: "/repo",
    })
    subagentToolScene.expect(Locator.testId("badge-subagent")).toHaveText("subagent")
  }).pipe(Effect.scoped, Effect.runSync)
})

test("TimelineItemView draws a tool call's input and output only while its fold is open", () => {
  const item = {
    _tag: "ToolCall",
    id: "seq-1",
    turnId: "turn-1",
    toolUseId: "tu-bash",
    name: "Bash",
    inputJson: JSON.stringify({ command: "bun test" }),
    status: "completed",
    output: "12 pass",
    parentToolUseId: null,
    at: "2026-12-13T10:00:01.000Z",
  } as const

  Effect.gen(function*() {
    const s = yield* HtmlScene.make(TimelineItemView, { item, provider: "claude", cwd: "/repo" })
    s.expect(Locator.testId("tool-summary-preview")).toHaveText("$ bun test")
      .expect(Locator.testId("tool-bash-command")).toBeAbsent()
      .expect(Locator.text("12 pass")).toBeAbsent()
      .fire(toolCallFold, "toggle", { open: true })
      .expect(Locator.testId("tool-bash-command")).toExist()
      .expect(Locator.text("12 pass")).toExist()
      .fire(toolCallFold, "toggle", { open: false })
      .expect(Locator.testId("tool-bash-command")).toBeAbsent()
  }).pipe(Effect.scoped, Effect.runSync)
})

test("ThreadComposer switches model via composer select without Permission mode", () => {
  Effect.gen(function*() {
    const claudeCatalog = sampleProviderCatalog.find((p) => p.provider === "claude")!
    const s = yield* HtmlScene.make(ThreadComposerNoDeps, {
      threadId: "t1",
      cwd: "/repo",
      provider: "claude",
      status: "idle",
      model: "claude-opus-5-5",
      effort: "high",
      connected: true,
      agentSettings: defaultSettings.agents.claude,
      providerCatalog: claudeCatalog,
    })
    const modelSelect = HtmlLocator.role("combobox", { name: "Model" })

    s.expect(HtmlLocator.role("combobox", { name: "権限モード" })).toBeAbsent()
      .expect(modelSelect).toExist()
    expect(selectedValue(s, "model", "Model")).toBe("opus")
    expect(selectValues(s, "model", "Model")).toEqual(["default", "opus", "sonnet", "haiku"])

    s.childEmit(SelectMenu, "model", pick("sonnet"))
      .expectExact(SetModel)
      .emitted(ThreadComposerEvents.ClearedError())
    expect(s.pending[0]?.command.args).toEqual({ threadId: "t1", model: "sonnet" })
    s.resolve(SetModel, { model: "sonnet" })
  }).pipe(Effect.scoped, Effect.runSync)
})

test("ThreadComposer keeps hidden current model selectable and disables model/effort selects while running", () => {
  const claudeCatalog = sampleProviderCatalog.find((p) => p.provider === "claude")!
  Effect.gen(function*() {
    const s = yield* HtmlScene.make(ThreadComposerNoDeps, {
      threadId: "t1",
      cwd: "/repo",
      provider: "claude",
      status: "idle",
      model: "claude-opus-5-5",
      effort: "high",
      connected: true,
      agentSettings: { permissionMode: "default", defaultModel: null, defaultEffort: null, visibleModels: ["sonnet"] },
      providerCatalog: claudeCatalog,
    })
    const modelSelect = HtmlLocator.role("combobox", { name: "Model" })
    const effortSelect = HtmlLocator.role("combobox", { name: "Effort" })
    expect(selectValues(s, "model", "Model")).toEqual(["claude-opus-5-5", "sonnet"])
    expect(selectedValue(s, "model", "Model")).toBe("claude-opus-5-5")
    expect(selectedValue(s, "effort", "Effort")).toBe("high")
    s.expect(modelSelect).toBeDisabled(false)
      .expect(effortSelect).toBeDisabled(false)
      .childEmit(SelectMenu, "effort", pick("xhigh"))
      .expectExact(SetEffort)
      .emitted(ThreadComposerEvents.ClearedError())
    expect(s.pending[0]?.command.args).toEqual({ threadId: "t1", effort: "xhigh" })
    s.resolve(SetEffort, { effort: "xhigh" })
      .props({
        threadId: "t1",
        cwd: "/repo",
        provider: "claude",
        status: "running",
        model: "claude-opus-5-5",
        effort: "xhigh",
        connected: true,
        agentSettings: { permissionMode: "default", defaultModel: null, defaultEffort: null, visibleModels: ["sonnet"] },
        providerCatalog: claudeCatalog,
      })
      .expect(modelSelect).toBeDisabled()
      .expect(effortSelect).toBeDisabled()
  }).pipe(Effect.scoped, Effect.runSync)
})

test("TimelineItemView safely renders incomplete Markdown code fences during streaming", () => {
  Effect.gen(function*() {
    const s = yield* HtmlScene.make(TimelineItemView, {
      item: {
        _tag: "AssistantMessage",
        id: "seq-2",
        turnId: "turn-1",
        text: "Here is partial code:\n```ts\nconst partial = 42",
        streaming: true,
        parentToolUseId: null,
        at: "2026-12-13T10:00:02.000Z",
      },
      provider: "claude",
      cwd: "/repo",
    })
    s.expect(Locator.text("const partial = 42")).toExist()
  }).pipe(Effect.scoped, Effect.runSync)
})

test("App keeps each worktree's tabs and drafts across worktree switches via bound children", async () => {
  const fakeWorkspace = makeWorkspace({
    lastSeq: 5,
    projects: new Map([
      ["/tmp/repo-one", makeProject("/tmp/repo-one", { addedSeq: 1 })],
      ["/tmp/repo-two", makeProject("/tmp/repo-two", { addedSeq: 2, branch: "trunk" })],
    ]),
    worktrees: new Map([["/tmp/wt/repo-one/feat", makeWorktree("/tmp/wt/repo-one/feat", "/tmp/repo-one", "feat/login", 3)]]),
    threads: new Map([
      ["t1", makeThread({ threadId: "t1", projectId: "/tmp/repo-one", worktreeId: "/tmp/wt/repo-one/feat", cwd: "/tmp/wt/repo-one/feat", createdSeq: 4, title: "Work on feat" })],
      ["t2", makeThread({ threadId: "t2", cwd: "/tmp/repo-two", createdSeq: 5, title: "Work on repo-two" })],
    ]),
  })

  const AppTest = AppNoDeps.pipe(
    Component.provide(
      Layer.mergeAll(
        liveWorkspaceLayer(fakeWorkspace),
        liveThreadsLayer(() => []),
        ProviderModels.toLayer(() => Effect.succeed({ providers: sampleProviderCatalog })),
        AddProject.toLayer(({ cwd }) => Effect.succeed({ cwd, seq: 10 })),
        RemoveProject.toLayer(({ cwd }) => Effect.succeed({ cwd })),
        CreateWorktree.toLayer(() => Effect.die("unused")),
        RemoveWorktree.toLayer(() => Effect.die("unused")),
        DiscardWorktree.toLayer(() => Effect.die("unused")),
        RunWorktreeSetup.toLayer(() => Effect.die("unused")),
        ConfirmRemoveProject.toLayer(() => Effect.succeed(false)),
        ConfirmRemoveWorktree.toLayer(() => Effect.succeed(false)),
        ConfirmDeleteThread.toLayer(() => Effect.succeed(false)),
        DeleteThread.toLayer(() => Effect.die("unused")),
        PickDirectory.toLayer(() => Effect.succeed(null)),
        unusedGitLayers,
        unusedTerminalLayers,
      ),
    ),
  )

  const PlatformTest = Layer.mergeAll(
    DesktopBridge.layer({ serverUrl: "http://127.0.0.1:4100", serverToken: "token", defaultCwd: "/tmp", homeDir: null }),
    Layer.succeed(
      HttpClient.HttpClient,
      HttpClient.make((req) => Effect.succeed(HttpClientResponse.fromWeb(req, new Response("", { status: 204 })))),
    ),
  ).pipe(Layer.provideMerge(TestHost.layer()))

  await Effect.gen(function*() {
    const play = yield* HtmlPlay.make(AppTest, {})
    // repo-two has the most recent thread, so its folder opens first, on a new-thread composer
    yield* play.expect(HtmlLocator.role("heading", { name: "repo-two · trunk" })).toExist()
    yield* play.mounted(EditPrompt, typedPrompt("Composer draft in repo-two"))

    // Open the feat worktree's thread from its history and type a draft into it
    yield* play.click(HtmlLocator.role("button", { name: /^feat/ }))
    yield* play.expectMount(shownPrompt(""))
    yield* play.click(railButton("履歴"))
    yield* play.click(HtmlLocator.role("button", { name: /^Claude.*Work on feat/ }))
    yield* play.expect(HtmlLocator.role("tab", { name: /Work on feat/ })).toHaveAttribute("aria-selected", "true")
    yield* play.mounted(EditPrompt, typedPrompt("Reply draft in feat"))

    // Back to repo-two: its composer draft is intact
    yield* play.click(HtmlLocator.role("button", { name: /^trunk/ }))
    yield* play.expectMount(shownPrompt("Composer draft in repo-two"))

    // And feat still has its thread tab and reply draft
    yield* play.click(HtmlLocator.role("button", { name: /^feat/ }))
    yield* play.expect(HtmlLocator.role("tab", { name: /Work on feat/ })).toHaveAttribute("aria-selected", "true")
    yield* play.expectMount(shownPrompt("Reply draft in feat"))
  }).pipe(Effect.scoped, Effect.provide(PlatformTest), Effect.runPromise)
})

test("App submits NewThreadPanel through HiramakeClient POST /threads with initialMessage", async () => {
  const requests: Array<{ method: string; url: string; body: unknown }> = []
  const fakeWorkspace = makeWorkspace({
    lastSeq: 1,
    projects: new Map([["/tmp/my-app", makeProject("/tmp/my-app", { addedSeq: 1 })]]),
  })

  const AppTest = AppNoDeps.pipe(
    Component.provide(
      Layer.mergeAll(
        liveWorkspaceLayer(fakeWorkspace),
        liveThreadsLayer(() => []),
        ProviderModels.toLayer(() => Effect.succeed({ providers: sampleProviderCatalog })),
        AddProject.toLayer(({ cwd }) => Effect.succeed({ cwd, seq: 1 })),
        RemoveProject.toLayer(({ cwd }) => Effect.succeed({ cwd })),
        CreateWorktree.toLayer(() => Effect.die("unused")),
        RemoveWorktree.toLayer(() => Effect.die("unused")),
        DiscardWorktree.toLayer(() => Effect.die("unused")),
        RunWorktreeSetup.toLayer(() => Effect.die("unused")),
        ConfirmRemoveProject.toLayer(() => Effect.succeed(false)),
        ConfirmRemoveWorktree.toLayer(() => Effect.succeed(false)),
        ConfirmDeleteThread.toLayer(() => Effect.succeed(false)),
        DeleteThread.toLayer(() => Effect.die("unused")),
        PickDirectory.toLayer(() => Effect.succeed(null)),
        unusedGitLayers,
        unusedTerminalLayers,
      ),
    ),
  )

  const PlatformTest = Layer.mergeAll(
    DesktopBridge.layer({ serverUrl: "http://127.0.0.1:4100", serverToken: "token", defaultCwd: "/tmp", homeDir: null }),
    Layer.succeed(
      HttpClient.HttpClient,
      HttpClient.make((req, url) => {
        const body = req.body._tag === "Uint8Array"
          ? JSON.parse(req.body.text ?? new TextDecoder().decode(req.body.body))
          : undefined
        requests.push({ method: req.method, url: url.toString(), body })
        if (req.method === "POST" && url.pathname === "/threads") {
          return Effect.succeed(
            HttpClientResponse.fromWeb(
              req,
              new Response(JSON.stringify({ threadId: "t-created" }), {
                status: 200,
                headers: { "content-type": "application/json" },
              }),
            ),
          )
        }
        return Effect.succeed(HttpClientResponse.fromWeb(req, new Response("", { status: 204 })))
      }),
    ),
  ).pipe(Layer.provideMerge(TestHost.layer()))

  await Effect.gen(function*() {
    const play = yield* HtmlPlay.make(AppTest, {})
    const modelSelect = HtmlLocator.role("combobox", { name: "Model" })
    const sendBtn = HtmlLocator.role("button", { name: "送信" })

    yield* play.expect(HtmlLocator.role("heading", { name: "my-app · main" })).toExist()
    yield* play.click(modelSelect)
    yield* play.click(HtmlLocator.role("option", { name: "Sonnet 5.5" }))
    yield* play.expect(modelSelect).toHaveText(showing("Sonnet 5.5"))
    yield* play.mounted(EditPrompt, typedPrompt("Build sidebar"))
    yield* play.click(sendBtn)
    yield* play.expect(HtmlLocator.role("heading", { name: "スレッドを開始中…" })).toExist()

    expect(requests).toEqual([
      {
        method: "POST",
        url: "http://127.0.0.1:4100/threads",
        body: {
          provider: "claude",
          cwd: "/tmp/my-app",
          model: "sonnet",
          initialMessage: { text: "Build sidebar" },
        },
      },
    ])
  }).pipe(Effect.scoped, Effect.provide(PlatformTest), Effect.runPromise)
})

test("ThreadComposer, TimelineItemView, and ThreadPanel render Antigravity role label, placeholder, model, and effort options", () => {
  const antigravityCatalog = sampleProviderCatalog.find((p) => p.provider === "antigravity")!
  const thread = makeThread({
    provider: "antigravity",
    model: "gemini-4-neon",
    effort: "high",
  })
  const reply = {
    _tag: "AssistantMessage",
    id: "seq-2",
    turnId: "turn-1",
    text: "Hello from Antigravity",
    streaming: false,
    parentToolUseId: null,
    at: "2026-12-13T10:00:02.000Z",
  } as const

  Effect.gen(function*() {
    const composerScene = yield* HtmlScene.make(ThreadComposerNoDeps, {
      threadId: thread.threadId,
      cwd: thread.cwd,
      provider: "antigravity",
      status: "idle",
      model: "gemini-4-neon",
      effort: "high",
      connected: true,
      agentSettings: defaultSettings.agents.antigravity,
      providerCatalog: antigravityCatalog,
    })
    const modelSelect = HtmlLocator.role("combobox", { name: "Model" })

    composerScene.expect(modelSelect).toExist()
    expect(selectValues(composerScene, "model", "Model")).toEqual([
      "gemini-4-neon",
      "gemini-4-carbon",
      "gemini-pro-orchestrator-neon",
      "claude-opus-5-5",
    ])
    expect(selectValues(composerScene, "effort", "Effort")).toEqual(["low", "medium", "high", "xhigh"])
    expect(selectedValue(composerScene, "effort", "Effort")).toBe("high")
    composerScene.expect(HtmlLocator.role("combobox", { name: "権限モード" })).toBeAbsent()
      .expect(Locator.testId("thread-provider")).toHaveText("Antigravity")
    expect(childProps(composerScene, PromptInput).placeholder).toBe(
      "Antigravity に調査・編集・コマンド実行を依頼… (Cmd/Ctrl+Enter で送信、Enter で改行)",
    )
    composerScene.props({
        threadId: thread.threadId,
        cwd: thread.cwd,
        provider: "antigravity",
        status: "idle",
        model: "gemini-4-neon",
        effort: "high",
        connected: true,
        sendKey: "enter",
      })
    expect(childProps(composerScene, PromptInput)).toMatchObject({
      sendKey: "enter",
      placeholder: "Antigravity に調査・編集・コマンド実行を依頼… (Enter で送信、Shift+Enter で改行)",
    })

    const panelScene = yield* HtmlScene.make(ThreadPanelNoDeps, {
      thread,
      connected: true,
      agentSettings: defaultSettings.agents.antigravity,
      providerCatalog: antigravityCatalog,
    })
    panelScene.expect(Locator.text(thread.cwd)).toExist()

    const itemScene = yield* HtmlScene.make(TimelineItemView, {
      item: reply,
      provider: "antigravity",
      cwd: thread.cwd,
    })
    itemScene.expect(Locator.testId("msg-role")).toHaveText("Antigravity")
  }).pipe(Effect.scoped, Effect.runSync)
})

test("TimelineItemView renders Markdown tables, lists, and blockquotes with CSS classes", () => {
  Effect.gen(function*() {
    const s = yield* HtmlScene.make(TimelineItemView, {
      item: {
        _tag: "AssistantMessage",
        id: "seq-2",
        turnId: "turn-1",
        text: [
          "> Important note",
          "",
          "- First item",
          "- Second item",
          "",
          "| Name | Status |",
          "| :--- | ---: |",
          "| build | ok |",
        ].join("\n"),
        streaming: false,
        parentToolUseId: null,
        at: "2026-12-13T10:00:02.000Z",
      },
      provider: "claude",
      cwd: "/repo",
    })
    s.expect(HtmlLocator.role("blockquote")).toHaveAttribute("class", /\S/)
      .expect(HtmlLocator.role("list")).toHaveAttribute("class", /\S/)
      .expect(HtmlLocator.role("table")).toHaveAttribute("class", /\S/)
      .expect(HtmlLocator.role("columnheader", { name: "Name" })).toHaveAttribute("class", /\S/)
      .expect(HtmlLocator.role("cell", { name: "ok" })).toHaveAttribute("class", /\S/)
  }).pipe(Effect.scoped, Effect.runSync)
})

test("ThreadPanel for a thread kept from a deleted worktree is read-only", () => {
  const archivedThread = makeThread()
  Effect.gen(function*() {
    const s = yield* HtmlScene.make(ThreadPanelNoDeps, {
      thread: archivedThread,
      connected: true,
      archived: true,
    })
    s.expect(HtmlLocator.role("note")).toHaveText(/Worktree は削除されています/)
    expect(hasChild(s, ThreadComposerNoDeps, "composer")).toBe(false)
    expect(childProps(s, ThreadTimeline).threadId).toBe(archivedThread.threadId)
  }).pipe(Effect.scoped, Effect.runSync)
})

test("WorktreeGitBadgeNoDeps renders clean vs dirty change count and upstream ahead/behind", () => {
  const clean = makeGitStatus("/Users/me/hiramake")
  const dirty = makeGitStatus("/Users/me/hiramake", {
    upstream: "origin/main",
    ahead: 2,
    behind: 1,
    files: [
      {
        path: "src/a.ts",
        origPath: null,
        staged: "modified",
        unstaged: null,
        stagedAdditions: 3,
        stagedDeletions: 1,
        unstagedAdditions: null,
        unstagedDeletions: null,
        binary: false,
      },
      {
        path: "src/b.ts",
        origPath: null,
        staged: null,
        unstaged: "untracked",
        stagedAdditions: null,
        stagedDeletions: null,
        unstagedAdditions: null,
        unstagedDeletions: null,
        binary: false,
      },
    ],
  })

  Effect.gen(function*() {
    const s = yield* HtmlScene.make(WorktreeGitBadgeNoDeps, {
      path: "/Users/me/hiramake",
      connected: true,
    })
    s.loaded("status", clean)
      .expect(Locator.testId("git-changes-badge")).toBeAbsent()
      .expect(Locator.testId("git-ahead-behind")).toBeAbsent()
      .loaded("status", dirty)
      .expect(Locator.testId("git-changes-badge")).toHaveText("2")
      .expect(Locator.testId("git-ahead-behind")).toHaveText("↑2 ↓1")
      .loaded(
        "status",
        makeGitStatus("/Users/me/hiramake", {
          files: dirty.files,
          totalFiles: 750,
          filesTruncated: true,
        }),
      )
      .expect(Locator.testId("git-changes-badge")).toHaveText("750")
  }).pipe(Effect.scoped, Effect.runSync)
})

test("PrimaryBranchMarkNoDeps marks only the primary branch", () => {
  const path = "/Users/me/hiramake"
  const mark = HtmlLocator.role("img", { name: "プライマリブランチ" })

  Effect.gen(function*() {
    const s = yield* HtmlScene.make(PrimaryBranchMarkNoDeps, { path, branch: "main", connected: true })
    s.loaded("status", makeGitStatus(path, { primaryBranch: "main" }))
      .expect(mark).toExist()
      .props({ path, branch: "develop", connected: true })
      .expect(mark).toBeAbsent()
      .loaded("status", makeGitStatus(path))
      .expect(mark).toBeAbsent()
      .props({ path, branch: null, connected: true })
      .expect(mark).toBeAbsent()
  }).pipe(Effect.scoped, Effect.runSync)
})

test("DiffFileList renders Staged/Changes groups, aria-current, emits SelectedFile on click, and filters files", () => {
  const files = [
    {
      path: "src/staged.ts",
      origPath: null,
      staged: "modified",
      unstaged: null,
      stagedAdditions: 2,
      stagedDeletions: 1,
      unstagedAdditions: null,
      unstagedDeletions: null,
      binary: false,
    },
    {
      path: "docs/notes.md",
      origPath: null,
      staged: null,
      unstaged: "untracked",
      stagedAdditions: null,
      stagedDeletions: null,
      unstagedAdditions: null,
      unstagedDeletions: null,
      binary: false,
    },
  ] as const

  Effect.gen(function*() {
    const s = yield* HtmlScene.make(DiffFileList, {
      groups: uncommittedGroups(files),
      selectedFile: "src/staged.ts",
      selectedScope: "staged",
    })
    s.expect(Locator.text("ステージ済み 1 件")).toExist()
      .expect(Locator.text("1 件のファイルを変更")).toExist()
      .expect(HtmlLocator.role("button", { name: /staged\.ts/ })).toHaveAttribute("aria-current", "true")
      .click(HtmlLocator.role("button", { name: /notes\.md/ }))
      .emitted(DiffFileListEvents.SelectedFile({ file: "docs/notes.md", scope: "untracked" }))
      // A closed folder hides its files, until a filter looks for them
      .click(HtmlLocator.role("button", { name: /^docs/ }))
      .expect(HtmlLocator.role("button", { name: /notes\.md/ })).toBeAbsent()

    const filterBox = HtmlLocator.role("searchbox", { name: "変更ファイルを絞り込み" })
    s.type(filterBox, "notes")
      .expect(HtmlLocator.role("button", { name: /notes\.md/ })).toExist()
      .expect(HtmlLocator.role("button", { name: /staged\.ts/ })).toBeAbsent()
      .type(filterBox, "nonexistent")
      .expect(Locator.text("一致するファイルがありません")).toExist()
  }).pipe(Effect.scoped, Effect.runSync)
})

test("DiffBodyView renders parsed diff lines with CSS class, binary state, and zero-hunk headers", () => {
  Effect.gen(function*() {
    const s = yield* HtmlScene.make(DiffBodyView, {
      file: "src/staged.ts",
      patch: [
        "diff --git a/src/staged.ts b/src/staged.ts",
        "--- a/src/staged.ts",
        "+++ b/src/staged.ts",
        "@@ -1,2 +1,3 @@",
        " const keep = true",
        "-const oldVal = 1",
        "+const newVal = 2",
        "+const extra = 3",
        "",
      ].join("\n"),
      binary: false,
    })
    s.expect(Locator.testId("diff-lines")).toHaveAttribute("class", /\S/)
      .expect(Locator.text("const newVal = 2")).toExist()
      .props({
        file: "assets/logo.png",
        patch: "Binary files a/assets/logo.png and b/assets/logo.png differ\n",
        binary: true,
      })
      .expect(HtmlLocator.role("heading", { name: "バイナリファイルが変更されています" })).toExist()
      .props({
        file: "script.sh",
        patch: [
          "diff --git a/script.sh b/script.sh",
          "old mode 100644",
          "new mode 100755",
          "",
        ].join("\n"),
        binary: false,
      })
      .expect(Locator.text("old mode 100644")).toExist()
      .expect(Locator.text("new mode 100755")).toExist()
  }).pipe(Effect.scoped, Effect.runSync)
})

test("GitDiffPanelNoDeps shows clean state, grouped files, delegates to DiffFileList and DiffBodyView, refresh, copy, and errors", () => {
  const wtPath = "/Users/me/wt/feat"
  const clean = makeGitStatus(wtPath, {
    branch: "feat",
    baseBranch: "main",
    commitsAheadOfBase: 3,
    files: [],
  })
  const dirty = makeGitStatus(wtPath, {
    branch: "feat",
    upstream: "origin/feat",
    ahead: 1,
    behind: 0,
    baseBranch: "main",
    commitsAheadOfBase: 2,
    files: [
      {
        path: "src/staged.ts",
        origPath: null,
        staged: "modified",
        unstaged: null,
        stagedAdditions: 2,
        stagedDeletions: 1,
        unstagedAdditions: null,
        unstagedDeletions: null,
        binary: false,
      },
      {
        path: "docs/notes.md",
        origPath: null,
        staged: null,
        unstaged: "untracked",
        stagedAdditions: null,
        stagedDeletions: null,
        unstagedAdditions: null,
        unstagedDeletions: null,
        binary: false,
      },
      {
        path: "assets/logo.png",
        origPath: null,
        staged: null,
        unstaged: "modified",
        stagedAdditions: null,
        stagedDeletions: null,
        unstagedAdditions: null,
        unstagedDeletions: null,
        binary: true,
      },
    ],
  })

  const stagedDiff: GitFileDiff = {
    path: wtPath,
    file: "src/staged.ts",
    scope: "staged",
    patch: [
      "diff --git a/src/staged.ts b/src/staged.ts",
      "--- a/src/staged.ts",
      "+++ b/src/staged.ts",
      "@@ -1,2 +1,3 @@",
      " const keep = true",
      "-const oldVal = 1",
      "+const newVal = 2",
      "+const extra = 3",
      "",
    ].join("\n"),
    binary: false,
    truncated: true,
  }

  const notesDiff: GitFileDiff = {
    path: wtPath,
    file: "docs/notes.md",
    scope: "untracked",
    patch: [
      "diff --git a/docs/notes.md b/docs/notes.md",
      "new file mode 100644",
      "--- /dev/null",
      "+++ b/docs/notes.md",
      "@@ -0,0 +1,1 @@",
      "+hello world",
      "",
    ].join("\n"),
    binary: false,
    truncated: false,
  }

  const binDiff: GitFileDiff = {
    path: wtPath,
    file: "assets/logo.png",
    scope: "unstaged",
    patch: "Binary files a/assets/logo.png and b/assets/logo.png differ\n",
    binary: true,
    truncated: false,
  }

  Effect.gen(function*() {
    const s = yield* HtmlScene.make(GitDiffPanelNoDeps, {
      path: wtPath,
      connected: true,
      active: true,
    })

    // Initial loading, then clean state
    s.keepPending("status")
      .expect(Locator.text("Git ステータスを読み込み中…")).toExist()
      .loaded("status", clean)
      .expect(HtmlLocator.role("heading", { name: "変更はありません" })).toExist()
      .expect(Locator.text("main より 3 コミット進んでいます（未コミットの変更はありません）。")).toExist()

    // Error state
    s.loadFailed("status", new CommandError({ message: "git failed" }))
      .expect(HtmlLocator.role("alert")).toHaveText(/git failed/)
      .click(HtmlLocator.role("button", { name: "再試行" }))
      .expectExact(RefreshWorktreeGit)
    expect(s.pending[0]?.command.args).toEqual({ path: wtPath })
    s.resolve(RefreshWorktreeGit, Component.noop)

    // Dirty state: auto-selects first staged file, binds DiffFileList, and passes patch to DiffBodyView
    s.loaded("status", dirty)
      .keepPending("diff")
      .expect(Locator.text("Diff を読み込み中…")).toExist()
      .expectBound({ fileList: { key: "file-list" } })
    expect(childProps(s, DiffFileList, "file-list")).toEqual({
      groups: uncommittedGroups(dirty.files),
      selectedFile: "src/staged.ts",
      selectedScope: "staged",
    })
    s.loaded("diff", stagedDiff)
      .expect(Locator.text("Diff は 256 KB で省略されました。変更全体を確認するにはエディタで開いてください。")).toExist()
    expect(childProps(s, DiffBodyView)).toEqual({ file: "src/staged.ts", patch: stagedDiff.patch, binary: false })

    // Switch to untracked file and test Copy path (success + error)
    s.childEmit(DiffFileList, "file-list", DiffFileListEvents.SelectedFile({ file: "docs/notes.md", scope: "untracked" }))
      .keepPending("diff")
    expect(childProps(s, DiffFileList, "file-list")?.selectedFile).toBe("docs/notes.md")
    s.loaded("diff", notesDiff)
    expect(childProps(s, DiffBodyView)).toEqual({ file: "docs/notes.md", patch: notesDiff.patch, binary: false })
    s.click(HtmlLocator.role("button", { name: "ファイルパスをコピー" }))
      .expectExact(CopyText)
    expect(s.pending[0]?.command.args).toEqual({ text: "docs/notes.md" })
    s.resolve(CopyText, { text: "docs/notes.md" })
      .expectExact(ShowToast)
    expect(s.pending[0]?.command.args).toEqual({ id: "copied-path", title: "パスをコピーしました", description: "docs/notes.md" })
    s.resolve(ShowToast, Component.noop)

    s.click(HtmlLocator.role("button", { name: "ファイルパスをコピー" }))
      .fail(CopyText, new CommandError({ message: "Clipboard unavailable" }))
      .expect(HtmlLocator.role("alert")).toHaveText("Clipboard unavailable")

    // Switch to binary file
    s.childEmit(DiffFileList, "file-list", DiffFileListEvents.SelectedFile({ file: "assets/logo.png", scope: "unstaged" }))
      .loaded("diff", binDiff)
    expect(childProps(s, DiffBodyView)).toEqual({ file: "assets/logo.png", patch: binDiff.patch, binary: true })

    // Truncated file list banner shows true total count
    s.loaded(
      "status",
      makeGitStatus(wtPath, {
        files: dirty.files,
        totalFiles: 750,
        filesTruncated: true,
      }),
    )
      .expect(
        Locator.text("変更ファイル 750 件のうち先頭 3 件を表示しています。.gitignore を確認するか、Worktree をエディタで開いてください。"),
      )
      .toExist()

    // The list can be put away
    s.click(HtmlLocator.role("button", { name: "ファイルツリー" }))
    expect(hasChild(s, DiffFileList)).toBe(false)
    expect(hasChild(s, DiffBodyView)).toBe(true)
  }).pipe(Effect.scoped, Effect.runSync)
})

test("GitDiffPanelNoDeps switches between uncommitted changes and the whole branch's", () => {
  const path = "/Users/me/wt/feat"
  const clean = makeGitStatus(path, { branch: "feat", baseBranch: "main", commitsAheadOfBase: 3 })
  const files = [
    { path: "src/new.ts", origPath: "src/old.ts", kind: "renamed", additions: 2, deletions: 1, binary: false },
    { path: "docs/notes.md", origPath: null, kind: "untracked", additions: 4, deletions: 0, binary: false },
  ] as const
  const changes = { path, baseBranch: "main", files, totalFiles: 2, filesTruncated: false }
  const heading = HtmlLocator.role("heading", { name: "変更はありません" })

  Effect.gen(function*() {
    const s = yield* HtmlScene.make(GitDiffPanelNoDeps, { path, connected: true, active: true })
    s.loaded("status", clean).expect(heading).toExist()
    expect(selectValues(s, "view", "表示する変更")).toEqual(["uncommitted", "branch"])
    expect(selectedValue(s, "view", "表示する変更")).toBe("uncommitted")

    // What is committed is one press away from the clean state
    s.click(HtmlLocator.role("button", { name: "main との差分を表示" }))
      .keepPending("branchChanges")
      .expect(Locator.text("main との差分を読み込み中…")).toExist()
      .loadFailed("branchChanges", new CommandError({ message: "git failed" }))
      .expect(HtmlLocator.role("alert")).toHaveText(/main との差分を読み込めませんでした.*git failed/)
      .loaded("branchChanges", changes)
      .keepPending("diff")
      .expect(Locator.text("+6")).toExist()
    expect(selectedValue(s, "view", "表示する変更")).toBe("branch")
    expect(childProps(s, DiffFileList, "file-list")).toEqual({
      groups: branchGroups(files),
      selectedFile: "src/new.ts",
      selectedScope: "branch",
    })
    expect(branchGroups(files)[0]?.entries.map(({ file, scope }) => `${scope} ${file}`)).toEqual([
      "branch src/new.ts",
      "untracked docs/notes.md",
    ])
    s.loaded("branchChanges", { ...changes, files: [], totalFiles: 0 })
      .expect(Locator.text("main から分岐した後の変更はありません。")).toExist()

    s.childEmit(SelectMenu, "view", pick("uncommitted"))
      .expect(Locator.text("main より 3 コミット進んでいます（未コミットの変更はありません）。")).toExist()

    // Without a base branch there is nothing to pick, whatever was picked before
    s.childEmit(SelectMenu, "view", pick("branch"))
      .loaded("status", makeGitStatus(path, { branch: "feat" }))
      .expect(HtmlLocator.role("heading", { name: "未コミット" })).toExist()
      .expect(heading).toExist()
      .expect(HtmlLocator.role("combobox", { name: "表示する変更" })).toBeAbsent()
  }).pipe(Effect.scoped, Effect.runSync)
})

test("App opens the side panel beside the chat, resizes and closes it, and triggers external editor, terminal, and copy path actions", () => {
  const repoPath = "/Users/me/hiramake"
  const wtPath = "/Users/me/wt/feat"
  const featView = `worktree:${wtPath}`
  const workspace = makeWorkspace({
    lastSeq: 2,
    projects: new Map([[repoPath, makeProject(repoPath, { addedSeq: 1 })]]),
    worktrees: new Map([[wtPath, makeWorktree(wtPath, repoPath, "feat/login", 2)]]),
    threads: new Map([
      ["t1", makeThread({ threadId: "t1", projectId: repoPath, worktreeId: wtPath, cwd: wtPath, createdSeq: 2, title: "Check git diff" })],
    ]),
  })

  Effect.gen(function*() {
    const s = yield* HtmlScene.make(AppNoDeps, {})

    s.loaded("workspace", workspace)
      .loaded("providerModels", { providers: sampleProviderCatalog })
      .expectBound({ newThreads: [`auto:${wtPath}`], ...sidePanelChildren(wtPath) })
    expect(childProps(s, SidebarNoDeps)?.activePath).toBe(wtPath)

    expect(childProps(s, SidePanelNoDeps).open).toBe(false)
    expect(childProps(s, FilesPanelNoDeps).active).toBe(false)
    for (const name of ["ターミナル", "変更", "ファイル", "履歴"]) s.expect(railButton(name)).toExist()

    // The button at the top right opens it on the files
    const toggle = HtmlLocator.role("button", { name: "サイドパネル" })
    s.expect(toggle).toHaveAttribute("aria-expanded", "false")
      .click(toggle).resolve(SaveLayout, Component.noop)
      .expect(toggle).toHaveAttribute("aria-expanded", "true")
      .expect(railButton("ファイル")).toBeAbsent()
      .expect(railButton("ターミナル")).toExist()
    expect(childProps(s, SidePanelNoDeps)).toEqual({
      open: true,
      peeking: false,
      tab: "files",
      width: defaultLayout.sidePanelWidth,
    })
    expect(childProps(s, FilesPanelNoDeps, wtPath)).toEqual({ path: wtPath, connected: true, active: true })
    expect(hasChild(s, GitDiffPanelNoDeps)).toBe(false)

    // Its tabs switch what it shows, and leave the chat's tabs alone
    s.childEmit(SidePanelNoDeps, "side-panel", SidePanelEvents.SelectedTab({ tab: "changes" }))
      .resolve(SaveLayout, Component.noop)
    expect(childProps(s, GitDiffPanelNoDeps, wtPath)).toEqual({ path: wtPath, connected: true, active: true })
    expect(hasChild(s, FilesPanelNoDeps)).toBe(false)
    expect(childProps(s, WorktreeViewNoDeps, featView)).toMatchObject({
      activeKey: `auto:${wtPath}`,
      tabs: [{ key: `auto:${wtPath}` }],
    })

    // Dragging its edge resizes it, down to its smallest width
    s.childEmit(SidePanelNoDeps, "side-panel", SidePanelEvents.Resized({ width: 700 }))
    expect(childProps(s, SidePanelNoDeps).width).toBe(700)
    s.childEmit(SidePanelNoDeps, "side-panel", SidePanelEvents.Resized({ width: 10 }))
    expect(childProps(s, SidePanelNoDeps).width).toBe(MIN_SIDE_PANEL_WIDTH)

    // The width is saved once the edge is let go, not at each step
    s.expectNone()
      .childEmit(SidePanelNoDeps, "side-panel", SidePanelEvents.FinishedResizing())
      .expectExact(SaveLayout)
    expect(s.pending[0]?.command.args).toEqual({
      layout: { ...defaultLayout, sidePanelOpen: true, sidePanelTab: "changes", sidePanelWidth: MIN_SIDE_PANEL_WIDTH },
    })
    s.resolve(SaveLayout, Component.noop)

    // It stays active while it slides out, and reads nothing once it is gone
    s.click(toggle).resolve(SaveLayout, Component.noop)
    expect(childProps(s, SidePanelNoDeps).open).toBe(false)
    expect(childProps(s, GitDiffPanelNoDeps).active).toBe(true)
    s.childEmit(SidePanelNoDeps, "side-panel", SidePanelEvents.Closed())
    expect(childProps(s, GitDiffPanelNoDeps).active).toBe(false)

    // It opens again on the tab it was closed on
    s.click(toggle).resolve(SaveLayout, Component.noop)
    expect(childProps(s, SidePanelNoDeps)).toMatchObject({ open: true, tab: "changes" })

    // So do the rail's buttons and the branch's menu, each on its own tab
    s.click(toggle).resolve(SaveLayout, Component.noop).click(railButton("ファイル")).resolve(SaveLayout, Component.noop)
    expect(childProps(s, SidePanelNoDeps)).toMatchObject({ open: true, tab: "files" })
    s.click(toggle).resolve(SaveLayout, Component.noop).childEmit(BranchMenuNoDeps, `branch:${wtPath}`, BranchMenuEvents.ClickedChanges())
      .resolve(SaveLayout, Component.noop)
    expect(childProps(s, SidePanelNoDeps)).toMatchObject({ open: true, tab: "changes" })

    // External actions
    expect(childProps(s, BranchMenuNoDeps)).toEqual({
      path: wtPath,
      connected: true,
      running: null,
      hasSetup: false,
      setupRunning: false,
    })
    s.childEmit(BranchMenuNoDeps, `branch:${wtPath}`, BranchMenuEvents.ClickedOpenInEditor())
      .expectExact(OpenInEditor)
    expect(s.pending[0]?.command.args).toEqual({ path: wtPath })
    s.resolve(OpenInEditor, { path: wtPath })

    s.childEmit(BranchMenuNoDeps, `branch:${wtPath}`, BranchMenuEvents.ClickedOpenInEditor())
      .fail(OpenInEditor, new CommandError({ message: "Editor failed to launch" }))
    expect(childProps(s, SidebarNoDeps)?.error).toMatch(/Editor failed to launch/)
    s.childEmit(SidebarNoDeps, SidebarEvents.DismissedError())
    expect(childProps(s, SidebarNoDeps)?.error).toBeNull()

    s.childEmit(BranchMenuNoDeps, `branch:${wtPath}`, BranchMenuEvents.ClickedOpenInTerminal())
      .expectExact(OpenInTerminal)
    expect(s.pending[0]?.command.args).toEqual({ path: wtPath })
    s.resolve(OpenInTerminal, { path: wtPath })

    s.childEmit(BranchMenuNoDeps, `branch:${wtPath}`, BranchMenuEvents.ClickedCopyPath())
      .expectExact(CopyText)
    expect(s.pending[0]?.command.args).toEqual({ text: wtPath })
    s.resolve(CopyText, { text: wtPath })
      .expectExact(ShowToast)
    expect(s.pending[0]?.command.args).toEqual({ id: "copied-path", title: "パスをコピーしました", description: wtPath })
    s.resolve(ShowToast, Component.noop)

    // Window focus refreshes watched git queries, and asks the server to pull the primary branches
    s.fireWindow("focus")
      .expectExact(RefreshAllWorktreeGit, PullPrimaryBranches)
      .resolve(RefreshAllWorktreeGit, Component.noop)
      .resolve(PullPrimaryBranches, Component.noop)
  }).pipe(Effect.scoped, Effect.runSync)
})

test("App closes the sidebar, floats it while the pointer is at the left edge, and docks it again", () => {
  const path = "/Users/me/hiramake"
  Effect.gen(function*() {
    const s = yield* HtmlScene.make(AppNoDeps, {})
    s.loaded("workspace", makeWorkspace({ lastSeq: 1, projects: new Map([[path, makeProject(path, { addedSeq: 1 })]]) }))
      .loaded("providerModels", { providers: sampleProviderCatalog })
      .expectBound({ newThreads: [`auto:${path}`], ...sidePanelChildren(path) })

    const toggle = HtmlLocator.role("button", { name: "サイドバー" })
    const edge = Locator.testId("sidebar-edge")
    const frame = Locator.testId("sidebar-frame")
    const backdrop = Locator.testId("sidebar-backdrop")
    const sidebarOpen = () => childProps(s, WorktreeViewNoDeps, `worktree:${path}`).sidebarOpen
    s.expect(toggle).toHaveAttribute("aria-expanded", "true")
      .expect(edge).toBeAbsent()
      .expect(frame).toHaveAttribute("class", /(^| )top-0/)
      .expect(frame).toHaveAttribute("class", /(^| )translate-x-0/)

    // Closed, it makes room for the main pane but stays mounted
    s.click(toggle).resolve(SaveLayout, Component.noop)
      .expect(toggle).toHaveAttribute("aria-expanded", "false")
      .expect(frame).toHaveAttribute("class", /invisible/)
    expect(sidebarOpen()).toBe(false)
    expect(childProps(s, SidebarNoDeps).activePath).toBe(path)

    // The pointer at the edge brings it out over the main pane, but not its tabs, until it is elsewhere in the window
    s.fire(edge, "pointerenter", { pointerType: "mouse" })
      .expect(frame).toHaveAttribute("class", /(^| )top-\[calc\(var\(--titlebar-height\)-1px\)\]/)
      .expect(frame).toHaveAttribute("class", /(^| )translate-x-0/)
    expect(sidebarOpen()).toBe(false)
    s.fire(backdrop, "pointerenter", { pointerType: "mouse" })
      .expect(frame).toHaveAttribute("class", /invisible/)
      .expect(backdrop).toBeAbsent()

    // So does leaving for another window
    s.fire(edge, "pointerenter", { pointerType: "mouse" })
      .expect(backdrop).toExist()
      .fireWindow("blur")
      .expect(frame).toHaveAttribute("class", /invisible/)

    // An error, shown only in the sidebar, brings it out too
    s.childEmit(BranchMenuNoDeps, `branch:${path}`, BranchMenuEvents.ClickedOpenInEditor())
      .fail(OpenInEditor, new CommandError({ message: "Editor failed to launch" }))
      .expect(frame).toHaveAttribute("class", /(^| )translate-x-0/)
      .childEmit(SidebarNoDeps, SidebarEvents.DismissedError())
      .expect(frame).toHaveAttribute("class", /invisible/)

    // The toggle docks the floating sidebar
    s.fire(edge, "pointerenter", { pointerType: "mouse" })
      .click(toggle).resolve(SaveLayout, Component.noop)
      .expect(toggle).toHaveAttribute("aria-expanded", "true")
      .expect(edge).toBeAbsent()
    expect(sidebarOpen()).toBe(true)
  }).pipe(Effect.scoped, Effect.runSync)
})

test("App floats the closed side panel while the pointer is at the right edge, and docks it", () => {
  const path = "/Users/me/hiramake"
  Effect.gen(function*() {
    const s = yield* HtmlScene.make(AppNoDeps, {})
    s.loaded("workspace", makeWorkspace({ lastSeq: 1, projects: new Map([[path, makeProject(path, { addedSeq: 1 })]]) }))
      .loaded("providerModels", { providers: sampleProviderCatalog })
      .expectBound({ newThreads: [`auto:${path}`], ...sidePanelChildren(path) })
    const panel = () => childProps(s, SidePanelNoDeps)
    const emit = (event: SidePanelEvents) => s.childEmit(SidePanelNoDeps, "side-panel", event)

    // Held out, it shows its content but leaves the chat's width, and so the rail, alone
    emit(SidePanelEvents.EnteredEdge())
    expect(panel()).toMatchObject({ open: false, peeking: true })
    expect(childProps(s, FilesPanelNoDeps).active).toBe(true)
    s.expect(railButton("ファイル")).toExist()

    // Its tabs switch what it shows without docking it
    emit(SidePanelEvents.SelectedTab({ tab: "changes" })).resolve(SaveLayout, Component.noop)
    expect(panel()).toMatchObject({ open: false, peeking: true, tab: "changes" })

    // The end of an earlier slide does not stop what it reads, and that of its own does
    emit(SidePanelEvents.Closed())
    expect(childProps(s, GitDiffPanelNoDeps).active).toBe(true)
    emit(SidePanelEvents.Left())
    expect(panel()).toMatchObject({ open: false, peeking: false })
    expect(childProps(s, GitDiffPanelNoDeps).active).toBe(true)
    emit(SidePanelEvents.Closed())
    expect(childProps(s, GitDiffPanelNoDeps).active).toBe(false)

    // Leaving for another window sends it away too
    emit(SidePanelEvents.EnteredEdge())
    s.fireWindow("blur")
    expect(panel().peeking).toBe(false)

    // The toggle docks the floating panel
    emit(SidePanelEvents.EnteredEdge())
    s.click(HtmlLocator.role("button", { name: "サイドパネル" })).resolve(SaveLayout, Component.noop)
    expect(panel()).toMatchObject({ open: true, peeking: false })
  }).pipe(Effect.scoped, Effect.runSync)
})

test("SidePanel reports the pointer at its edge while it is closed, and elsewhere while it is held out", () => {
  const closed = { open: false, peeking: false, tab: "files", width: 520 } as const
  const edge = Locator.testId("side-panel-edge")
  const backdrop = Locator.testId("side-panel-backdrop")
  Effect.gen(function*() {
    const s = yield* HtmlScene.make(SidePanelNoDeps, closed, { slots: () => ({ content: [] }) })
    s.expect(backdrop).toBeAbsent()
      .fire(edge, "pointerenter", { pointerType: "touch" })
      .expectIgnored()
      .fire(edge, "pointerenter", { pointerType: "mouse" })
      .emitted(SidePanelEvents.EnteredEdge())
  }).pipe(Effect.scoped, Effect.runSync)
  Effect.gen(function*() {
    const s = yield* HtmlScene.make(SidePanelNoDeps, { ...closed, peeking: true }, { slots: () => ({ content: [] }) })
    s.expectMount(RevealSelected({ selected: false, label: "変更" }))
      .expectMount(RevealSelected({ selected: true, label: "ファイル" }))
      .expectMount(RevealSelected({ selected: false, label: "履歴" }))
      .expectMount(DragPanelEdge())
      .fire(backdrop, "pointerenter", { pointerType: "mouse" })
      .emitted(SidePanelEvents.Left())
  }).pipe(Effect.scoped, Effect.runSync)
})

test("SidePanel reports its tabs, the drag of its edge, and the end of its slide", () => {
  Effect.gen(function*() {
    const s = yield* HtmlScene.make(SidePanelNoDeps, { open: true, peeking: false, tab: "files", width: 520 }, {
      slots: (h) => ({ content: h.div.attr("data-testid", "slot").children("Content") }),
    })
    const edge = HtmlLocator.role("separator", { name: "サイドパネルの幅を調整" })
    s.expect(HtmlLocator.role("tab", { name: "ファイル" })).toHaveAttribute("aria-selected", "true")
      .expect(HtmlLocator.role("tab", { name: "変更" })).toHaveAttribute("aria-selected", "false")
      .expect(Locator.testId("slot")).toHaveText("Content")
      .expectMount(RevealSelected({ selected: false, label: "変更" }))
      .expectMount(RevealSelected({ selected: true, label: "ファイル" }))
      .expectMount(RevealSelected({ selected: false, label: "履歴" }))
      .expectMount(DragPanelEdge())
      .childEmit(Tabs, selectTab("changes"))
      .emitted(SidePanelEvents.SelectedTab({ tab: "changes" }))
      .mounted(DragPanelEdge, PanelEdgeDrag.Started())
      .expect(edge).toHaveAttribute("class", /(^| )border-bl/)
      .mounted(DragPanelEdge, PanelEdgeDrag.Moved({ width: 480 }))
      .emitted(SidePanelEvents.Resized({ width: 480 }))
      .mounted(DragPanelEdge, PanelEdgeDrag.Ended())
      .emitted(SidePanelEvents.FinishedResizing())
      .expect(edge).toHaveAttribute("class", /border-transparent/)
      .childEmit(Collapsible, CollapsibleEvents.Settled({ open: true }))
      .childEmit(Collapsible, CollapsibleEvents.Settled({ open: false }))
      .emitted(SidePanelEvents.Closed())
  }).pipe(Effect.scoped, Effect.runSync)
})

test("FileTree opens folders, finds files by name, and reports the one picked", () => {
  const files = ["README.md", "src/app/App.ts", "src/app/Sidebar.ts", "src/index.ts"]
  const button = (name: RegExp) => HtmlLocator.role("button", { name })
  Effect.gen(function*() {
    const s = yield* HtmlScene.make(FileTree, { files, selected: "README.md" })
    s.expect(button(/README\.md/)).toHaveAttribute("aria-current", "true")
      .expect(button(/index\.ts/)).toBeAbsent()
      .click(button(/^src/))
      .expect(button(/index\.ts/)).toExist()
      .expect(button(/App\.ts/)).toBeAbsent()
      .click(button(/^app/))
      .click(button(/App\.ts/))
      .emitted(FileTreeEvents.SelectedFile({ file: "src/app/App.ts" }))
      .click(button(/^src/))
      .expect(button(/App\.ts/)).toBeAbsent()

    const filter = HtmlLocator.role("searchbox", { name: "ファイルを絞り込み" })
    s.type(filter, "side")
      .expect(button(/Sidebar\.ts/)).toExist()
      .expect(button(/README\.md/)).toBeAbsent()
      .type(filter, "nonexistent")
      .expect(Locator.text("一致するファイルがありません")).toExist()
  }).pipe(Effect.scoped, Effect.runSync)
})

test("FilesPanel lists a worktree's files and shows the picked one's content", () => {
  const path = "/Users/me/wt/feat"
  const content = (file: string, overrides: Partial<FileContent> = {}): FileContent => ({
    path,
    file,
    content: "",
    binary: false,
    truncated: false,
    ...overrides,
  })
  Effect.gen(function*() {
    const s = yield* HtmlScene.make(FilesPanelNoDeps, { path, connected: true, active: true })
    s.loaded("files", ["README.md", "logo.png", "src/index.ts"])
      .expect(Locator.text("ファイルを選択すると内容を表示します。")).toExist()
      .childEmit(FileTree, "file-tree", FileTreeEvents.SelectedFile({ file: "src/index.ts" }))
      .loaded("content", content("src/index.ts", { content: "const a = 1\nconst b = 2\n", truncated: true }))
      .expect(Locator.text("大きなファイルのため、先頭の 512 KB だけを表示しています。")).toExist()
    expect(childProps(s, FileLines)).toEqual({ file: "src/index.ts", content: "const a = 1\nconst b = 2\n" })
    expect(childProps(s, FileTree).selected).toBe("src/index.ts")

    s.childEmit(FileTree, "file-tree", FileTreeEvents.SelectedFile({ file: "logo.png" }))
      .loaded("content", content("logo.png", { binary: true }))
      .expect(Locator.text("バイナリファイルの内容は表示できません。")).toExist()
      .loadFailed("content", new CommandError({ message: "ファイルが見つかりません: logo.png" }))
      .expect(HtmlLocator.role("alert")).toHaveText(/logo\.png/)
      .click(HtmlLocator.role("button", { name: "ファイルパスをコピー" }))
      .expectExact(CopyText)
    expect(s.pending[0]?.command.args).toEqual({ text: "logo.png" })
    s.resolve(CopyText, { text: "logo.png" }).resolve(ShowToast, Component.noop)

    s.click(HtmlLocator.role("button", { name: "ファイルツリー" }))
    expect(hasChild(s, FileTree)).toBe(false)

    // The tree stays bound while the panel is off screen, so its filter and open folders survive
    s.props({ path, connected: true, active: false })
      .expectBound({ tree: { key: "file-tree" } })
  }).pipe(Effect.scoped, Effect.runSync)
})

test("App Play integrates HiramakeClient /git/status sidebar badges and /git/diff view", async () => {
  const repoPath = "/tmp/git-app"
  const fakeWorkspace = makeWorkspace({
    lastSeq: 1,
    projects: new Map([[repoPath, makeProject(repoPath, { addedSeq: 1 })]]),
  })

  const liveStatus = makeGitStatus(repoPath, {
    branch: "main",
    upstream: "origin/main",
    ahead: 2,
    behind: 0,
    files: [
      {
        path: "src/index.ts",
        origPath: null,
        staged: null,
        unstaged: "modified",
        stagedAdditions: null,
        stagedDeletions: null,
        unstagedAdditions: 1,
        unstagedDeletions: 1,
        binary: false,
      },
    ],
  })

  const liveDiff: GitFileDiff = {
    path: repoPath,
    file: "src/index.ts",
    scope: "unstaged",
    patch: [
      "diff --git a/src/index.ts b/src/index.ts",
      "--- a/src/index.ts",
      "+++ b/src/index.ts",
      "@@ -1 +1 @@",
      "-const v = 1",
      "+const v = 2",
      "",
    ].join("\n"),
    binary: false,
    truncated: false,
  }

  const AppLiveGit = AppNoDeps.pipe(
    Component.provide(
      Layer.mergeAll(
        liveWorkspaceLayer(fakeWorkspace),
        liveThreadsLayer(() => []),
        ProviderModels.toLayer(() => Effect.succeed({ providers: sampleProviderCatalog })),
        WorktreeGitStatus.layer.pipe(Layer.provide(HiramakeClient.layer)),
        WorktreeGitBranchChanges.layer.pipe(Layer.provide(HiramakeClient.layer)),
        WorktreeGitDiff.layer.pipe(Layer.provide(HiramakeClient.layer)),
        fileQueriesLayer({ contents: {} }),
        RefreshWorktreeGit.layer,
        RefreshAllWorktreeGit.layer,
        PullPrimaryBranches.toLayer(() => Effect.void),
  StartGitAction.toLayer(() => Effect.die("unused")),
  PushBranch.toLayer(() => Effect.die("unused")),
  MergeFromBase.toLayer(() => Effect.die("unused")),
  MergeIntoBase.toLayer(() => Effect.die("unused")),
        AddProject.toLayer(({ cwd }) => Effect.succeed({ cwd, seq: 1 })),
        RemoveProject.toLayer(({ cwd }) => Effect.succeed({ cwd })),
        CreateWorktree.toLayer(() => Effect.die("unused")),
        RemoveWorktree.toLayer(() => Effect.die("unused")),
        DiscardWorktree.toLayer(() => Effect.die("unused")),
        RunWorktreeSetup.toLayer(() => Effect.die("unused")),
        ConfirmRemoveProject.toLayer(() => Effect.succeed(false)),
        ConfirmRemoveWorktree.toLayer(() => Effect.succeed(false)),
        ConfirmDeleteThread.toLayer(() => Effect.succeed(false)),
        DeleteThread.toLayer(() => Effect.die("unused")),
        PickDirectory.toLayer(() => Effect.succeed(null)),
        OpenInEditor.toLayer(({ path }) => Effect.succeed({ path })),
        OpenInTerminal.toLayer(({ path }) => Effect.succeed({ path })),
        CopyText.toLayer(({ text }) => Effect.succeed({ text })),
        SavePreferences.toLayer(() => Effect.void),
        SaveOpenTabs.toLayer(() => Effect.void),
        SaveLayout.toLayer(() => Effect.void),
        unusedTerminalLayers,
      ),
    ),
  )

  const PlatformTest = Layer.mergeAll(
    DesktopBridge.layer({ serverUrl: "http://127.0.0.1:4100", serverToken: "token", defaultCwd: "/tmp", homeDir: null }),
    Layer.succeed(
      HttpClient.HttpClient,
      HttpClient.make((req, url) => {
        if (req.method === "GET" && url.pathname === "/git/status") {
          return Effect.succeed(
            HttpClientResponse.fromWeb(
              req,
              new Response(JSON.stringify(liveStatus), {
                status: 200,
                headers: { "content-type": "application/json" },
              }),
            ),
          )
        }
        if (req.method === "GET" && url.pathname === "/git/diff") {
          return Effect.succeed(
            HttpClientResponse.fromWeb(
              req,
              new Response(JSON.stringify(liveDiff), {
                status: 200,
                headers: { "content-type": "application/json" },
              }),
            ),
          )
        }
        return Effect.succeed(HttpClientResponse.fromWeb(req, new Response("", { status: 204 })))
      }),
    ),
  ).pipe(Layer.provideMerge(TestHost.layer()))

  await Effect.gen(function*() {
    const play = yield* HtmlPlay.make(AppLiveGit, {})
    yield* play.expect(Locator.testId("git-changes-badge")).toHaveText("1")
    yield* play.expect(Locator.testId("git-ahead-behind")).toHaveText("↑2")

    yield* play.click(HtmlLocator.role("button", { name: "サイドパネル" }))
    yield* play.click(HtmlLocator.role("tab", { name: "変更" }))
    yield* play.expect(HtmlLocator.role("tab", { name: /変更/ })).toHaveAttribute("aria-selected", "true")
    yield* play.expect(Locator.text("const v = 2")).toExist()
  }).pipe(Effect.scoped, Effect.provide(PlatformTest), Effect.runPromise)
})

test("TimelineItemView and ApprovalCard render rich Edit diffs and Bash commands", () => {
  const editItem = {
    _tag: "ToolCall",
    id: "seq-1",
    turnId: "turn-1",
    toolUseId: "tu-edit",
    name: "Edit",
    inputJson: JSON.stringify({
      file_path: "/Users/me/hiramake/src/app.ts",
      old_string: "const count = 1",
      new_string: "const count = 2\nconst ready = true",
      replace_all: true,
    }),
    status: "completed",
    output: "Updated /Users/me/hiramake/src/app.ts",
    parentToolUseId: "tu-agent",
    at: "2026-12-13T10:00:01.000Z",
  } as const
  const bashItem = {
    _tag: "ToolCall",
    id: "seq-2",
    turnId: "turn-1",
    toolUseId: "tu-bash",
    name: "Bash",
    inputJson: JSON.stringify({
      command: "bun test",
      description: "Run desktop tests",
      dangerouslyDisableSandbox: true,
    }),
    status: "error",
    output: "1 test failed",
    parentToolUseId: null,
    at: "2026-12-13T10:00:02.000Z",
  } as const
  const editApproval = {
    requestId: "req-edit",
    toolName: "Edit",
    inputJson: JSON.stringify({
      file_path: "/Users/me/hiramake/src/config.ts",
      old_string: "export const debug = false",
      new_string: "export const debug = true",
    }),
    reason: "Modify config",
    at: "2026-12-13T10:00:03.000Z",
  } as const
  const bashApproval = {
    requestId: "req-bash",
    toolName: "Bash",
    inputJson: JSON.stringify({
      command: "rm -rf dist",
      description: "Clean build output",
      dangerouslyDisableSandbox: true,
    }),
    reason: null,
    at: "2026-12-13T10:00:04.000Z",
  } as const

  Effect.gen(function*() {
    const editItemScene = yield* openedToolCall({
      item: editItem,
      provider: "claude",
      cwd: "/Users/me/hiramake",
    })
    editItemScene.expect(Locator.testId("tool-summary-preview")).toHaveText("src/app.ts")
      .expect(Locator.testId("badge-subagent")).toHaveText("subagent")
      .expect(Locator.testId("tool-edit-diff")).toHaveAttribute("class", /\S/)
      .expect(Locator.text("src/app.ts")).toExist()
      .expect(Locator.text("replace all")).toExist()
      .expect(Locator.text("const ready = true")).toExist()
      .expect(Locator.text("Raw JSON")).toExist()

    const bashItemScene = yield* openedToolCall({
      item: bashItem,
      provider: "claude",
      cwd: "/Users/me/hiramake",
    })
    bashItemScene.expect(Locator.testId("tool-summary-preview")).toHaveText("$ bun test")
      .expect(Locator.testId("tool-bash-command")).toHaveAttribute("class", /\S/)
      .expect(Locator.text("Run desktop tests")).toExist()
      .expect(Locator.text("no sandbox")).toExist()
      .expect(Locator.text("Raw JSON")).toExist()

    const editApprovalScene = yield* HtmlScene.make(ApprovalCardNoDeps, {
      threadId: "t1",
      cwd: "/Users/me/hiramake",
      approval: editApproval,
      connected: true,
    })
    editApprovalScene.expect(Locator.testId("tool-edit-diff")).toExist()
      .expect(Locator.text("src/config.ts")).toExist()
      .expect(Locator.text("export const debug = true")).toExist()
      .expect(Locator.text("Raw JSON")).toExist()
      .expect(HtmlLocator.role("button", { name: "許可" })).toExist()
      .expect(HtmlLocator.role("button", { name: "拒否" })).toExist()
      .expect(HtmlLocator.label("Edit の拒否理由")).toExist()

    const bashApprovalScene = yield* HtmlScene.make(ApprovalCardNoDeps, {
      threadId: "t1",
      cwd: "/Users/me/hiramake",
      approval: bashApproval,
      connected: true,
    })
    bashApprovalScene.expect(Locator.testId("tool-bash-command")).toExist()
      .expect(Locator.text("Clean build output")).toExist()
      .expect(Locator.text("rm -rf dist")).toExist()
      .expect(Locator.text("no sandbox")).toExist()
      .expect(Locator.text("Raw JSON")).toExist()
      .expect(HtmlLocator.role("button", { name: "許可" })).toExist()
      .expect(HtmlLocator.role("button", { name: "拒否" })).toExist()
      .expect(HtmlLocator.label("Bash の拒否理由")).toExist()
  }).pipe(Effect.scoped, Effect.runSync)
})

test("TimelineItemView renders Antigravity, search, and todo tools richly and falls back to raw JSON safely", () => {
  const items = [
    {
      _tag: "ToolCall",
      id: "seq-1",
      turnId: "turn-1",
      toolUseId: "tu-agy-run",
      name: "run_command",
      inputJson: JSON.stringify({ CommandLine: "git status", toolSummary: "Check git status" }),
      status: "completed",
      output: "clean",
      parentToolUseId: null,
      at: "2026-12-13T10:00:01.000Z",
    },
    {
      _tag: "ToolCall",
      id: "seq-2",
      turnId: "turn-1",
      toolUseId: "tu-agy-edit",
      name: "edit_file",
      inputJson: JSON.stringify({
        Path: "/Users/me/hiramake/a.ts",
        Edits: [
          { Target: "one", Replacement: "two" },
          { Target: "three", Replacement: "four" },
        ],
      }),
      status: "completed",
      output: "ok",
      parentToolUseId: null,
      at: "2026-12-13T10:00:02.000Z",
    },
    {
      _tag: "ToolCall",
      id: "seq-3",
      turnId: "turn-1",
      toolUseId: "tu-agy-write",
      name: "write_file",
      inputJson: JSON.stringify({
        Path: "/Users/me/hiramake/new.ts",
        Content: "export const n = 1",
        Overwrite: true,
      }),
      status: "completed",
      output: "ok",
      parentToolUseId: null,
      at: "2026-12-13T10:00:03.000Z",
    },
    {
      _tag: "ToolCall",
      id: "seq-4",
      turnId: "turn-1",
      toolUseId: "tu-agy-read",
      name: "read_file",
      inputJson: JSON.stringify({ Path: "/Users/me/hiramake/b.ts", StartLine: 10, EndLine: 20 }),
      status: "completed",
      output: "ok",
      parentToolUseId: null,
      at: "2026-12-13T10:00:04.000Z",
    },
    {
      _tag: "ToolCall",
      id: "seq-5",
      turnId: "turn-1",
      toolUseId: "tu-grep",
      name: "Grep",
      inputJson: JSON.stringify({ pattern: "ThreadPanel", path: "/Users/me/hiramake/apps", glob: "*.ts" }),
      status: "completed",
      output: "matches",
      parentToolUseId: null,
      at: "2026-12-13T10:00:05.000Z",
    },
    {
      _tag: "ToolCall",
      id: "seq-6",
      turnId: "turn-1",
      toolUseId: "tu-glob",
      name: "Glob",
      inputJson: JSON.stringify({ pattern: "**/*.test.ts", path: "/Users/me/hiramake/apps" }),
      status: "completed",
      output: "files",
      parentToolUseId: null,
      at: "2026-12-13T10:00:06.000Z",
    },
    {
      _tag: "ToolCall",
      id: "seq-7",
      turnId: "turn-1",
      toolUseId: "tu-todo",
      name: "TodoWrite",
      inputJson: JSON.stringify({
        todos: [
          { content: "Implement parser", status: "completed", activeForm: "Implementing parser" },
          { content: "Run build", status: "in_progress", activeForm: "Running build" },
        ],
      }),
      status: "completed",
      output: "ok",
      parentToolUseId: null,
      at: "2026-12-13T10:00:07.000Z",
    },
    {
      _tag: "ToolCall",
      id: "seq-8",
      turnId: "turn-1",
      toolUseId: "tu-mcp",
      name: "mcp__custom__ping",
      inputJson: '{"command":"not-a-bash-card"}',
      status: "completed",
      output: "pong",
      parentToolUseId: null,
      at: "2026-12-13T10:00:08.000Z",
    },
    {
      _tag: "ToolCall",
      id: "seq-9",
      turnId: "turn-1",
      toolUseId: "tu-invalid",
      name: "Edit",
      inputJson: "{broken-json",
      status: "error",
      output: "parse error",
      parentToolUseId: null,
      at: "2026-12-13T10:00:09.000Z",
    },
  ] as const

  Effect.gen(function*() {
    const runCmd = yield* openedToolCall({ item: items[0], provider: "claude", cwd: "/Users/me/hiramake" })
    runCmd.expect(Locator.testId("tool-bash-command")).toExist()
      .expect(Locator.text("Check git status")).toExist()

    const editMulti = yield* openedToolCall({ item: items[1], provider: "claude", cwd: "/Users/me/hiramake" })
    editMulti.expect(Locator.testId("tool-edit-diff")).toExist()
      .expect(Locator.text("編集 1 / 2")).toExist()
      .expect(Locator.text("編集 2 / 2")).toExist()

    const writePreview = yield* openedToolCall({ item: items[2], provider: "claude", cwd: "/Users/me/hiramake" })
    writePreview.expect(Locator.testId("tool-write-preview")).toExist()
      .expect(Locator.text("overwrite")).toExist()
      .expect(Locator.text("export const n = 1")).toExist()

    const readRef = yield* openedToolCall({ item: items[3], provider: "claude", cwd: "/Users/me/hiramake" })
    readRef.expect(Locator.testId("tool-read-ref")).toExist()
      .expect(Locator.text("L10-20")).toExist()

    const grepCard = yield* openedToolCall({ item: items[4], provider: "claude", cwd: "/Users/me/hiramake" })
    grepCard.expect(Locator.testId("tool-grep")).toExist()
      .expect(Locator.text("glob: *.ts")).toExist()

    const globCard = yield* openedToolCall({ item: items[5], provider: "claude", cwd: "/Users/me/hiramake" })
    globCard.expect(Locator.testId("tool-glob")).toExist()
      .expect(Locator.text("**/*.test.ts")).toExist()

    const todoCard = yield* openedToolCall({ item: items[6], provider: "claude", cwd: "/Users/me/hiramake" })
    todoCard.expect(Locator.testId("tool-todo-list")).toExist()
      .expect(Locator.text("Implement parser")).toExist()
      .expect(Locator.text("Run build")).toExist()

    const mcpCard = yield* openedToolCall({ item: items[7], provider: "claude", cwd: "/Users/me/hiramake" })
    mcpCard.expect(Locator.text('{"command":"not-a-bash-card"}')).toExist()

    const invalidCard = yield* openedToolCall({ item: items[8], provider: "claude", cwd: "/Users/me/hiramake" })
    invalidCard.expect(Locator.text("{broken-json")).toExist()
  }).pipe(Effect.scoped, Effect.runSync)
})

test("ApprovalCard renders choice-based permission option buttons and dispatches selected optionId", () => {
  const approvalOne = {
    requestId: "req-opts-1",
    toolName: "Bash",
    inputJson: JSON.stringify({ command: "git status" }),
    reason: "Run git command",
    options: [
      { id: "allow_once", label: "今回のみ許可", kind: "allow_once" },
      {
        id: "allow_always",
        label: "このセッションで許可",
        kind: "allow_always",
        description: "Bash(git:*)",
      },
      { id: "deny", label: "拒否", kind: "reject_once" },
    ],
    at: "2026-12-13T10:00:01.000Z",
  } as const
  const approvalTwo = {
    requestId: "req-opts-2",
    toolName: "run_command",
    inputJson: JSON.stringify({ CommandLine: "curl https://example.com" }),
    reason: null,
    options: [
      { id: "acp-allow", label: "今回のみ許可", kind: "allow_once" },
      { id: "acp-reject-always", label: "常に拒否", kind: "reject_always" },
    ],
    at: "2026-12-13T10:00:02.000Z",
  } as const

  Effect.gen(function*() {
    const s1 = yield* HtmlScene.make(ApprovalCardNoDeps, {
      threadId: "t1",
      cwd: "/repo",
      approval: approvalOne,
      connected: true,
    })

    s1.expect(Locator.testId("approval-option-hints")).toHaveText(/このセッションで許可: Bash\(git:\*\)/)
      .expect(HtmlLocator.role("button", { name: "今回のみ許可" })).toExist()
      .click(HtmlLocator.role("button", { name: "このセッションで許可" }))
      .expectExact(RespondToApproval)
      .emitted(ApprovalCardEvents.ClearedError())
    expect(s1.pending[0]?.command.args).toEqual({
      threadId: "t1",
      requestId: "req-opts-1",
      decision: "allow",
      message: null,
      optionId: "allow_always",
    })
    s1.resolve(RespondToApproval, { requestId: "req-opts-1" })

    const s2 = yield* HtmlScene.make(ApprovalCardNoDeps, {
      threadId: "t1",
      cwd: "/repo",
      approval: approvalTwo,
      connected: true,
    })

    s2.type(HtmlLocator.label("run_command の拒否理由"), "Block external curl")
      .click(HtmlLocator.role("button", { name: "常に拒否" }))
      .expectExact(RespondToApproval)
      .emitted(ApprovalCardEvents.ClearedError())
    expect(s2.pending[0]?.command.args).toEqual({
      threadId: "t1",
      requestId: "req-opts-2",
      decision: "deny",
      message: "Block external curl",
      optionId: "acp-reject-always",
    })
    s2.resolve(RespondToApproval, { requestId: "req-opts-2" })
  }).pipe(Effect.scoped, Effect.runSync)
})

test("TimelineItemView and ApprovalCard render AskUserQuestion read-only and interactive cards", () => {
  const questionInput = {
    questions: [
      {
        question: "Which state store?",
        header: "State",
        options: [
          { label: "Option A", description: "Lightweight store", preview: "const store = create()" },
          { label: "Option B", description: "Full ORM" },
        ],
        multiSelect: false,
      },
      {
        question: "Which features?",
        header: "Features",
        options: [
          { label: "Feat 1", description: "Fast diff" },
          { label: "Feat 2", description: "Dark mode" },
          { label: "Feat 3", description: "Shortcuts" },
        ],
        multiSelect: true,
      },
    ],
  }

  const timelineItem = {
    _tag: "ToolCall",
    id: "seq-q-done",
    turnId: "turn-1",
    toolUseId: "tu-q-done",
    name: "AskUserQuestion",
    inputJson: JSON.stringify({
      ...questionInput,
      answers: { "Which state store?": "Option A", "Which features?": "Feat 1, Feat 2" },
    }),
    status: "completed",
    output: "Answered",
    parentToolUseId: null,
    at: "2026-12-13T10:00:00.000Z",
  } as const

  const pendingApproval = {
    requestId: "req-q-1",
    toolName: "AskUserQuestion",
    inputJson: JSON.stringify(questionInput),
    reason: null,
    at: "2026-12-13T10:00:01.000Z",
  } as const

  Effect.gen(function*() {
    const timelineItemScene = yield* openedToolCall({
      item: timelineItem,
      provider: "claude",
      cwd: "/repo",
    })
    timelineItemScene.expect(Locator.testId("tool-ask-question")).toExist()
      .expect(Locator.text("✓ Option A")).toExist()
      .expect(Locator.text("✓ Feat 1")).toExist()
      .expect(Locator.text("✓ Feat 2")).toExist()

    const s = yield* HtmlScene.make(ApprovalCardNoDeps, {
      threadId: "t1",
      cwd: "/repo",
      approval: pendingApproval,
      connected: true,
    })

    const card = Locator.testId("approval-question-card")
    const submitBtn = HtmlLocator.role("button", { name: "回答を送信" })
    s.expect(card).toExist()
      .expect(Locator.text("質問 (2)")).toExist()
      .expect(Locator.text("const store = create()")).toExist()
      .expect(submitBtn).toBeDisabled()

    const storeGroup = "q-req-q-1-0"
    const feat = (index: number) => `q-req-q-1-1:${index}`
    s.expect(HtmlLocator.role("radiogroup", { name: "Which state store?" })).toExist()
      .expect(HtmlLocator.role("radio", { name: "Option A" }).pipe(Locator.inside(card))).toBeChecked(false)
      .childEmit(RadioGroup, storeGroup, RadioGroupEvents.Picked({ value: "Option A" }))
      .expect(HtmlLocator.role("radio", { name: "Option A" }).pipe(Locator.inside(card))).toBeChecked()
      .expect(submitBtn).toBeDisabled()
      .childEmit(Checkbox, feat(1), toggled(true))
      .childEmit(Checkbox, feat(0), toggled(true))
      .expect(HtmlLocator.role("checkbox", { name: "Feat 1" }).pipe(Locator.inside(card))).toBeChecked()
      .expect(submitBtn).toBeDisabled(false)
      .click(submitBtn)
      .expectExact(RespondToApproval)
      .emitted(ApprovalCardEvents.ClearedError())

    expect(s.pending[0]?.command.args).toEqual({
      threadId: "t1",
      requestId: "req-q-1",
      decision: "allow",
      message: null,
      answers: {
        "Which state store?": "Option A",
        "Which features?": "Feat 1, Feat 2",
      },
    })
    // Resolving RespondToApproval clears questionDrafts, disabling submit until re-answered
    s.resolve(RespondToApproval, { requestId: "req-q-1" })
      .expect(submitBtn).toBeDisabled()

    // Typing into "Other" auto-selects it and submits the custom text; Decline sends deny with note
    const customInput = HtmlLocator.label("「Which state store?」のその他の回答")
    s.type(customInput, "Custom SQLite")
      .expect(nth(HtmlLocator.role("radio", { name: "その他" }).pipe(Locator.inside(card)), 0)).toBeChecked()
      .childEmit(Checkbox, feat(0), toggled(true))
      .childEmit(Checkbox, feat(1), toggled(true))
      .childEmit(Checkbox, feat(0), toggled(false))
      .click(submitBtn)
      .expectExact(RespondToApproval)
      .emitted(ApprovalCardEvents.ClearedError())
    expect(s.pending[0]?.command.args).toEqual({
      threadId: "t1",
      requestId: "req-q-1",
      decision: "allow",
      message: null,
      answers: {
        "Which state store?": "Custom SQLite",
        "Which features?": "Feat 2",
      },
    })
    s.resolve(RespondToApproval, { requestId: "req-q-1" })

    s.type(HtmlLocator.label("AskUserQuestion の拒否理由"), "Skip questions")
      .click(HtmlLocator.role("button", { name: "辞退" }))
      .expectExact(RespondToApproval)
      .emitted(ApprovalCardEvents.ClearedError())
    expect(s.pending[0]?.command.args).toEqual({
      threadId: "t1",
      requestId: "req-q-1",
      decision: "deny",
      message: "Skip questions",
    })
    s.resolve(RespondToApproval, { requestId: "req-q-1" })
  }).pipe(Effect.scoped, Effect.runSync)
})

test("App toggles bottom terminal drawer from its rail button and shortcuts without adding a tab", () => {
  const repoPath = "/Users/me/hiramake"
  const wtPath = "/Users/me/wt/feat"
  const featView = `worktree:${wtPath}`
  const workspace = makeWorkspace({
    lastSeq: 2,
    projects: new Map([[repoPath, makeProject(repoPath)]]),
    worktrees: new Map([[wtPath, makeWorktree(wtPath, repoPath, "feat/login")]]),
    threads: new Map([["t1", makeThread({ projectId: repoPath, worktreeId: wtPath, cwd: wtPath })]]),
  })

  Effect.gen(function*() {
    const s = yield* HtmlScene.make(AppNoDeps, {})

    s.loaded("workspace", workspace)
      .loaded("providerModels", { providers: sampleProviderCatalog })
    s.expect(railButton("ターミナル")).toHaveAttribute("aria-expanded", "false")
    expect(drawerOpen(s, wtPath)).toBe(false)

    s.click(railButton("ターミナル")).resolve(SaveLayout, Component.noop)
    s.expect(railButton("ターミナル")).toHaveAttribute("aria-expanded", "true")
    expect(childProps(s, WorktreeViewNoDeps, featView)?.tabs).toHaveLength(1)
    expect(drawerOpen(s, wtPath)).toBe(true)

    // The drawer is resized, and its panel picks a terminal and closes it, for the current worktree
    s.childEmit(TerminalDrawer, `terminal-drawer:${wtPath}`, TerminalDrawerEvents.Resized({ height: 360 }))
    expect(childProps(s, TerminalDrawer, `terminal-drawer:${wtPath}`).height).toBe(360)
    s.expectNone()
      .childEmit(TerminalDrawer, `terminal-drawer:${wtPath}`, TerminalDrawerEvents.FinishedResizing())
      .expectExact(SaveLayout)
    expect(s.pending[0]?.command.args).toEqual({
      layout: { ...defaultLayout, terminalDrawers: [wtPath], terminalHeight: 360 },
    })
    s.resolve(SaveLayout, Component.noop)
    s.childEmit(
        TerminalPanelNoDeps,
        `terminal:${wtPath}`,
        TerminalPanelEvents.SelectedTerminal({ terminalId: "term-1" }),
      )
      .childEmit(TerminalPanelNoDeps, `terminal:${wtPath}`, TerminalPanelEvents.Closed()).resolve(SaveLayout, Component.noop)
    s.expect(railButton("ターミナル")).toHaveAttribute("aria-expanded", "false")

    // Ctrl+` and Cmd+J toggle the drawer even while typing inside an editable field
    s.fireDocument("keydown", { key: "`", ctrl: true })
      .expectDefaultPrevented()
      .resolve(SaveLayout, Component.noop)
    s.expect(railButton("ターミナル")).toHaveAttribute("aria-expanded", "true")
    s.fireDocument("keydown", { key: "j", meta: true, editable: true })
      .expectDefaultPrevented()
      .resolve(SaveLayout, Component.noop)
    s.expect(railButton("ターミナル")).toHaveAttribute("aria-expanded", "false")

    // Clicking the button opens and closes cleanly
    s.click(railButton("ターミナル")).resolve(SaveLayout, Component.noop)
    s.expect(railButton("ターミナル")).toHaveAttribute("aria-expanded", "true")
    s.click(railButton("ターミナル")).resolve(SaveLayout, Component.noop)
    s.expect(railButton("ターミナル")).toHaveAttribute("aria-expanded", "false")

    // External terminal launcher remains intact
    s.childEmit(BranchMenuNoDeps, `branch:${wtPath}`, BranchMenuEvents.ClickedOpenInTerminal())
      .expectExact(OpenInTerminal)
    expect(s.pending[0]?.command.args).toEqual({ path: wtPath })
    s.resolve(OpenInTerminal, { path: wtPath })
  }).pipe(Effect.scoped, Effect.runSync)
})

test("App opens the terminal drawer in each worktree on its own and keeps it behind Settings", () => {
  const repoPath = "/Users/me/hiramake"
  const wtPath = "/Users/me/wt/feat"
  const workspace = makeWorkspace({
    lastSeq: 2,
    projects: new Map([[repoPath, makeProject(repoPath)]]),
    worktrees: new Map([[wtPath, makeWorktree(wtPath, repoPath, "feat/login")]]),
    threads: new Map([["t1", makeThread({ projectId: repoPath, worktreeId: wtPath, cwd: wtPath })]]),
  })

  Effect.gen(function*() {
    const s = yield* HtmlScene.make(AppNoDeps, {})

    s.loaded("workspace", workspace)
      .loaded("providerModels", { providers: sampleProviderCatalog })
      .click(railButton("ターミナル")).resolve(SaveLayout, Component.noop)
    s.expect(railButton("ターミナル")).toHaveAttribute("aria-expanded", "true")
    s.childEmit(
      TerminalPanelNoDeps,
      `terminal:${wtPath}`,
      TerminalPanelEvents.SelectedTerminal({ terminalId: "term-feat" }),
    )

    // Another worktree's drawer stays closed, so no terminal starts there
    s.childEmit(SidebarNoDeps, SidebarEvents.SelectedWorktree({ path: repoPath }))
    s.expect(railButton("ターミナル")).toHaveAttribute("aria-expanded", "false")
    expect(drawerOpen(s, repoPath)).toBe(false)

    // Opened there, it has that worktree's terminals
    s.click(railButton("ターミナル")).resolve(SaveLayout, Component.noop)
    s.expect(railButton("ターミナル")).toHaveAttribute("aria-expanded", "true")
    expect(drawerOpen(s, repoPath)).toBe(true)
    s.childEmit(
      TerminalPanelNoDeps,
      `terminal:${repoPath}`,
      TerminalPanelEvents.SelectedTerminal({ terminalId: "term-main" }),
    )

    // Settings open over the drawer, which stays
    s.childEmit(SidebarNoDeps, SidebarEvents.ClickedSettings())
    expect(drawerOpen(s, repoPath)).toBe(true)
    s.childEmit(Dialog, "settings", closeDialog)
    s.expect(railButton("ターミナル")).toHaveAttribute("aria-expanded", "true")
    expect(drawerOpen(s, repoPath)).toBe(true)
    s.childEmit(TerminalPanelNoDeps, `terminal:${repoPath}`, TerminalPanelEvents.Closed()).resolve(SaveLayout, Component.noop)
    s.expect(railButton("ターミナル")).toHaveAttribute("aria-expanded", "false")

    // The first worktree's is still open, on the terminal picked there
    s.childEmit(SidebarNoDeps, SidebarEvents.SelectedWorktree({ path: wtPath }))
    s.expect(railButton("ターミナル")).toHaveAttribute("aria-expanded", "true")
    expect(childProps(s, TerminalPanelNoDeps, `terminal:${wtPath}`).preferredTerminalId).toBe("term-feat")
  }).pipe(Effect.scoped, Effect.runSync)
})

test("TerminalDrawer holds its content while open, and reports the drag of its edge", () => {
  Effect.gen(function*() {
    const slots = (h: Html.H<never>) => ({ content: h.div.attr("data-testid", "slot").children("Content") })
    const edge = HtmlLocator.role("separator", { name: "ターミナルの高さを調整" })
    const s = yield* HtmlScene.make(TerminalDrawer, { open: true, height: 280 }, { slots })
    s.expect(Locator.testId("slot")).toHaveText("Content")
      .expectMount(DragDrawerEdge())
      .mounted(DragDrawerEdge, DrawerEdgeDrag.Started())
      .expect(edge).toHaveAttribute("class", /(^| )bg-bl/)
      .mounted(DragDrawerEdge, DrawerEdgeDrag.Moved({ height: 340 }))
      .emitted(TerminalDrawerEvents.Resized({ height: 340 }))
      .mounted(DragDrawerEdge, DrawerEdgeDrag.Ended())
      .emitted(TerminalDrawerEvents.FinishedResizing())
      .expect(edge).toHaveAttribute("class", /hover:bg-bl/)

    const closed = yield* HtmlScene.make(TerminalDrawer, { open: false, height: 280 }, { slots })
    closed.expect(Locator.testId("slot")).toBeAbsent()
  }).pipe(Effect.scoped, Effect.runSync)
})

test("TerminalPanel auto-spawns when empty, handles mount events, Reconnect, and replaces a shell that had ended", () => {
  const t1 = makeTerminalInfo("term-1")
  const t2 = makeTerminalInfo("term-2")

  Effect.gen(function*() {
    const s = yield* HtmlScene.make(TerminalPanelNoDeps, {
      cwd: "/tmp/repo",
      connected: true,
      preferredTerminalId: null,
    })

    s.loaded("terminals", [])
      .expectExact(CreateTerminal)
      .resolve(CreateTerminal, t1)
      .emitted(TerminalPanelEvents.SelectedTerminal({ terminalId: "term-1" }))
      .loaded("terminals", [t1])
      .expectMount(RevealSelected({ selected: true, label: "zsh" }))
      .expectMount(AttachTerminal({ terminalId: "term-1" }))
      .mounted(AttachTerminal, { _tag: "Connected" })

    // Disconnecting shows Reconnect button and remounts on click
    s.mounted(AttachTerminal, { _tag: "Disconnected" })
      .expect(Locator.text("切断")).toExist()
      .click(HtmlLocator.role("button", { name: "再接続" }))
      .expectMount(AttachTerminal({ terminalId: "term-1" }))
      .expect(Locator.text("切断")).toBeAbsent()

    // A shell that had already ended when it was opened gives its place to a new one, and the drawer stays
    s.mounted(AttachTerminal, { _tag: "FoundExited" })
      .expectExact(CloseTerminal)
      .resolve(CloseTerminal, { terminalId: "term-1" })
      .expectExact(CreateTerminal)
      .resolve(CreateTerminal, t2)
      .emitted(TerminalPanelEvents.SelectedTerminal({ terminalId: "term-2" }))
      .loaded("terminals", [t2])
      .expectMount(RevealSelected({ selected: true, label: "zsh" }))
      .expectMount(AttachTerminal({ terminalId: "term-2" }))
  }).pipe(Effect.scoped, Effect.runSync)
})

test("TerminalPanel closes the tab of a shell that ends, and the drawer with the last one", () => {
  const t1 = makeTerminalInfo("term-1")
  const t2 = makeTerminalInfo("term-2")

  Effect.gen(function*() {
    const s = yield* HtmlScene.make(TerminalPanelNoDeps, {
      cwd: "/tmp/repo",
      connected: true,
      preferredTerminalId: null,
    })

    s.loaded("terminals", [t1, t2])
      .expectMount(RevealSelected({ selected: true, label: "zsh" }))
      .expectMount(RevealSelected({ selected: false, label: "zsh 2" }))
      .mounted(AttachTerminal, { _tag: "Connected" })

    // Its neighbor is shown in its place
    s.mounted(AttachTerminal, { _tag: "Exited" })
      .expectExact(CloseTerminal)
      .resolve(CloseTerminal, { terminalId: "term-1" })
      .emitted(TerminalPanelEvents.SelectedTerminal({ terminalId: "term-2" }))
      .loaded("terminals", [t2])
      .expectMount(AttachTerminal({ terminalId: "term-2" }))
      .mounted(AttachTerminal, { _tag: "Connected" })

    // The last one closes the drawer, and no new terminal starts
    s.mounted(AttachTerminal, { _tag: "Exited" })
      .expectExact(CloseTerminal)
      .resolve(CloseTerminal, { terminalId: "term-2" })
      .emitted(
        TerminalPanelEvents.SelectedTerminal({ terminalId: null }),
        TerminalPanelEvents.Closed(),
      )
      .loaded("terminals", [])
      .expectNone()
  }).pipe(Effect.scoped, Effect.runSync)
})

test("TerminalPanel supports multiple terminals, tab switching, neighbor kill, closing last without respawn, and Hide", () => {
  const t1 = makeTerminalInfo("term-1")
  const t2 = makeTerminalInfo("term-2")

  Effect.gen(function*() {
    const s = yield* HtmlScene.make(TerminalPanelNoDeps, {
      cwd: "/tmp/repo",
      connected: true,
      preferredTerminalId: null,
    })

    // Existing terminal -> does NOT auto-spawn
    s.loaded("terminals", [t1])
      .expectMount(RevealSelected({ selected: true, label: "zsh" }))
      .expectMount(AttachTerminal({ terminalId: "term-1" }))
      .mounted(AttachTerminal, { _tag: "Connected" })

    // The first terminal shows as the active tab before any is picked
    s.expect(HtmlLocator.role("tab", { name: "zsh" })).toHaveAttribute("aria-selected", "true")

    // '+' spawns a second terminal
    s.click(HtmlLocator.role("button", { name: "新しいターミナル" }))
      .expectExact(CreateTerminal)
      .resolve(CreateTerminal, t2)
      .emitted(TerminalPanelEvents.SelectedTerminal({ terminalId: "term-2" }))
      .loaded("terminals", [t1, t2])
      .expectMount(RevealSelected({ selected: true, label: "zsh 2" }))
      .expectMount(AttachTerminal({ terminalId: "term-2" }))
      .expect(HtmlLocator.role("tab", { name: "zsh 2" })).toHaveAttribute("aria-selected", "true")

    // Switch back to first tab
    s.childEmit(Tabs, selectTab("term-1"))
      .emitted(TerminalPanelEvents.SelectedTerminal({ terminalId: "term-1" }))
      .expectMount(AttachTerminal({ terminalId: "term-1" }))

    // Hide closes drawer without calling CloseTerminal
    s.click(HtmlLocator.role("button", { name: "ターミナルを隠す" }))
      .emitted(TerminalPanelEvents.Closed())

    // Kill first terminal -> switches to neighbor t2
    s.click(HtmlLocator.role("button", { name: "ターミナル zsh を終了" }))
      .expectExact(CloseTerminal)
      .resolve(CloseTerminal, { terminalId: "term-1" })
      .emitted(TerminalPanelEvents.SelectedTerminal({ terminalId: "term-2" }))
      .loaded("terminals", [t2])
      .expectMount(AttachTerminal({ terminalId: "term-2" }))

    // Kill last terminal -> emits SelectedTerminal(null) + Closed and does NOT re-auto-spawn on empty []
    s.click(HtmlLocator.role("button", { name: "ターミナル zsh を終了" }))
      .expectExact(CloseTerminal)
      .resolve(CloseTerminal, { terminalId: "term-2" })
      .emitted(
        TerminalPanelEvents.SelectedTerminal({ terminalId: null }),
        TerminalPanelEvents.Closed(),
      )
      .loaded("terminals", [])
      .expectNone()
  }).pipe(Effect.scoped, Effect.runSync)
})

test("App Play integrates bottom terminal drawer with /terminals API (auto-create, add tab, hide, reopen reuse, kill last)", async () => {
  const repoPath = "/tmp/term-app"
  const fakeWorkspace = makeWorkspace({
    lastSeq: 1,
    projects: new Map([[repoPath, makeProject(repoPath, { addedSeq: 1 })]]),
  })

  let nextId = 1
  let serverTerminals: Array<TerminalInfo> = []
  const requests: Array<{ method: string; path: string }> = []

  const AppLiveTerm = AppNoDeps.pipe(
    Component.provide(
      Layer.mergeAll(
        liveWorkspaceLayer(fakeWorkspace),
        liveThreadsLayer(() => []),
        ProviderModels.toLayer(() => Effect.succeed({ providers: sampleProviderCatalog })),
        WorktreeTerminals.layer.pipe(Layer.provide(HiramakeClient.layer)),
        CreateTerminal.layer.pipe(Layer.provide(HiramakeClient.layer)),
        CloseTerminal.layer.pipe(Layer.provide(HiramakeClient.layer)),
        unusedGitLayers,
        AddProject.toLayer(({ cwd }) => Effect.succeed({ cwd, seq: 1 })),
        RemoveProject.toLayer(({ cwd }) => Effect.succeed({ cwd })),
        CreateWorktree.toLayer(() => Effect.die("unused")),
        RemoveWorktree.toLayer(() => Effect.die("unused")),
        DiscardWorktree.toLayer(() => Effect.die("unused")),
        RunWorktreeSetup.toLayer(() => Effect.die("unused")),
        ConfirmRemoveProject.toLayer(() => Effect.succeed(false)),
        ConfirmRemoveWorktree.toLayer(() => Effect.succeed(false)),
        ConfirmDeleteThread.toLayer(() => Effect.succeed(false)),
        DeleteThread.toLayer(() => Effect.die("unused")),
        PickDirectory.toLayer(() => Effect.succeed(null)),
      ),
    ),
  )

  const PlatformTest = Layer.mergeAll(
    DesktopBridge.layer({ serverUrl: "http://127.0.0.1:4100", serverToken: "token", defaultCwd: "/tmp", homeDir: null }),
    Layer.succeed(
      HttpClient.HttpClient,
      HttpClient.make((req, url) => {
        requests.push({ method: req.method, path: url.pathname })
        if (req.method === "GET" && url.pathname === "/terminals") {
          const cwd = url.searchParams.get("cwd")
          const filtered = cwd ? serverTerminals.filter((t) => t.cwd === cwd) : serverTerminals
          return Effect.succeed(
            HttpClientResponse.fromWeb(
              req,
              new Response(JSON.stringify({ terminals: filtered }), {
                status: 200,
                headers: { "content-type": "application/json" },
              }),
            ),
          )
        }
        if (req.method === "POST" && url.pathname === "/terminals") {
          const body = req.body._tag === "Uint8Array"
            ? JSON.parse(req.body.text ?? new TextDecoder().decode(req.body.body)) as { cwd: string }
            : { cwd: repoPath }
          const created = makeTerminalInfo(`term-${nextId++}`, { cwd: body.cwd })
          serverTerminals = [...serverTerminals, created]
          return Effect.succeed(
            HttpClientResponse.fromWeb(
              req,
              new Response(JSON.stringify(created), {
                status: 200,
                headers: { "content-type": "application/json" },
              }),
            ),
          )
        }
        if (req.method === "DELETE" && url.pathname.startsWith("/terminals/")) {
          const id = decodeURIComponent(url.pathname.slice("/terminals/".length))
          serverTerminals = serverTerminals.filter((t) => t.terminalId !== id)
          return Effect.succeed(HttpClientResponse.fromWeb(req, new Response("", { status: 204 })))
        }
        return Effect.succeed(HttpClientResponse.fromWeb(req, new Response("", { status: 204 })))
      }),
    ),
  ).pipe(Layer.provideMerge(TestHost.layer()))

  await Effect.gen(function*() {
    const play = yield* HtmlPlay.make(AppLiveTerm, {})
    const toggleBtn = railButton("ターミナル")
    const runningBadge = HtmlLocator.role("img", { name: "実行中のターミナルあり" })
    yield* play.expect(runningBadge).toBeAbsent()

    // Open drawer -> auto-creates term-1
    yield* play.click(toggleBtn)
    yield* play.expect(toggleBtn).toHaveAttribute("aria-expanded", "true")
    yield* play.expect(HtmlLocator.role("tab", { name: "zsh" })).toHaveAttribute("aria-selected", "true")
    expect(serverTerminals.map((t) => t.terminalId)).toEqual(["term-1"])
    yield* play.expect(runningBadge).toExist()

    // Add second terminal via '+'
    yield* play.click(HtmlLocator.role("button", { name: "新しいターミナル" }))
    yield* play.expect(HtmlLocator.role("tab", { name: "zsh 2" })).toHaveAttribute("aria-selected", "true")
    expect(serverTerminals.map((t) => t.terminalId)).toEqual(["term-1", "term-2"])

    // Hide drawer -> keeps both shells alive on server
    yield* play.click(HtmlLocator.role("button", { name: "ターミナルを隠す" }))
    yield* play.expect(toggleBtn).toHaveAttribute("aria-expanded", "false")
    yield* play.expect(HtmlLocator.role("region", { name: "ターミナル" })).toBeAbsent()
    expect(serverTerminals).toHaveLength(2)
    yield* play.expect(runningBadge).toExist()

    // Reopen drawer -> reuses existing terminals and preserves active tab term-2 without POST /terminals
    const postsBeforeReopen = requests.filter((r) => r.method === "POST").length
    yield* play.click(toggleBtn)
    yield* play.expect(HtmlLocator.role("tab", { name: "zsh 2" })).toHaveAttribute("aria-selected", "true")
    expect(requests.filter((r) => r.method === "POST").length).toBe(postsBeforeReopen)

    // Kill zsh 2 -> switches to zsh
    yield* play.click(HtmlLocator.role("button", { name: "ターミナル zsh 2 を終了" }))
    yield* play.expect(HtmlLocator.role("tab", { name: "zsh" })).toHaveAttribute("aria-selected", "true")
    expect(serverTerminals.map((t) => t.terminalId)).toEqual(["term-1"])

    // Kill last zsh -> closes drawer automatically
    yield* play.click(HtmlLocator.role("button", { name: "ターミナル zsh を終了" }))
    yield* play.expect(toggleBtn).toHaveAttribute("aria-expanded", "false")
    yield* play.expect(HtmlLocator.role("tablist", { name: "ターミナル一覧" })).toBeAbsent()
    yield* play.expect(runningBadge).toBeAbsent()
    expect(serverTerminals).toEqual([])
  }).pipe(Effect.scoped, Effect.provide(PlatformTest), Effect.runPromise)
})

test("SettingsPanel projects category lets each project edit and save its worktree setup", async () => {
  const savedCalls: Array<{ cwd: string; copyFiles: ReadonlyArray<string>; setupCommand: string }> = []
  const projectA = makeProject("/Users/me/src/alpha", {
    worktreeSetup: { copyFiles: [".env"], setupCommand: "bun install" },
  })
  const projectB = makeProject("/Users/me/src/beta")

  const PanelTest = SettingsPanelNoDeps.pipe(
    Component.provide(
      Layer.mergeAll(
        UpdateSettings.toLayer(() => Effect.die("unused")),
        RefreshProviderModels.toLayer(() => Effect.die("unused")),
        UpdateProjectWorktreeSetup.toLayer(({ cwd, worktreeSetup }) => {
          savedCalls.push({ cwd, ...worktreeSetup })
          return Effect.succeed({
            worktreeSetup: {
              copyFiles: worktreeSetup.copyFiles.map((f) => f.trim()).filter((f) => f !== ""),
              setupCommand: worktreeSetup.setupCommand.trim() === "" ? "" : worktreeSetup.setupCommand,
            },
            seq: 10,
          })
        }),
      ),
    ),
  )

  await Effect.gen(function*() {
    const play = yield* HtmlPlay.make(PanelTest, {
      preferences: defaultPreferences,
      settings: defaultSettings,
      projects: [projectA, projectB],
      homeDir: "/Users/me",
      connected: true,
    })

    yield* play.click(HtmlLocator.role("button", { name: "プロジェクト" }))
    yield* play.expect(HtmlLocator.role("heading", { name: "プロジェクト" })).toExist()

    const alphaFiles = HtmlLocator.role("textbox", { name: "alpha でコピーするファイル / フォルダ" })
    const alphaCmd = HtmlLocator.role("textbox", { name: "alpha のセットアップコマンド" })
    const betaCmd = HtmlLocator.role("textbox", { name: "beta のセットアップコマンド" })

    yield* play.expect(alphaFiles).toHaveValue(".env")
    yield* play.expect(alphaCmd).toHaveValue("bun install")
    yield* play.expect(betaCmd).toHaveValue("")

    const alphaSection = HtmlLocator.role("region", { name: "alpha" })
    yield* play.type(alphaFiles, ".env\n.env.local")
    yield* play.type(alphaCmd, "bun install\nbun run codegen")
    yield* play.click(Locator.inside(alphaSection, HtmlLocator.role("button", { name: "保存" })))

    expect(savedCalls).toEqual([
      {
        cwd: "/Users/me/src/alpha",
        copyFiles: [".env", ".env.local"],
        setupCommand: "bun install\nbun run codegen",
      },
    ])
    yield* play.expect(Locator.inside(alphaSection, HtmlLocator.role("status"))).toHaveText("保存しました")
  }).pipe(Effect.scoped, Effect.provide(TestHost.layer()), Effect.runPromise)
})

test("WorktreeSetupBanner shows running and failed setups, stays quiet when completed, and emits rerun/dismiss", () => {
  Effect.gen(function*() {
    const running = yield* HtmlScene.make(WorktreeSetupBannerNoDeps, {
      setup: {
        status: "running",
        copiedFiles: [],
        skippedFiles: [],
        command: "bun install\necho done",
        output: "",
        error: null,
      },
      connected: true,
      rerunning: false,
      dismissed: false,
    })
    running
      .expect(HtmlLocator.role("status")).toHaveText(/Worktree をセットアップ中…/)
      .expect(HtmlLocator.role("status")).toHaveText(/bun install/)

    const completed = yield* HtmlScene.make(WorktreeSetupBannerNoDeps, {
      setup: {
        status: "completed",
        copiedFiles: [".env"],
        skippedFiles: [],
        command: "bun install",
        output: "ok",
        error: null,
      },
      connected: true,
      rerunning: false,
      dismissed: false,
    })
    completed
      .expect(HtmlLocator.role("status")).toBeAbsent()
      .expect(HtmlLocator.role("alert")).toBeAbsent()

    const failed = yield* HtmlScene.make(WorktreeSetupBannerNoDeps, {
      setup: {
        status: "failed",
        copiedFiles: [],
        skippedFiles: [],
        command: "bun install",
        output: "error: missing package",
        error: "コマンドが終了コード 1 で失敗しました",
      },
      connected: true,
      rerunning: false,
      dismissed: false,
    })
    failed
      .expect(HtmlLocator.role("alert")).toHaveText(/コマンドが終了コード 1 で失敗しました/)
      .expect(Locator.text("error: missing package")).toExist()
      .click(HtmlLocator.role("button", { name: "再実行" }))
      .emitted(WorktreeSetupBannerEvents.ClickedRerun())
      .click(HtmlLocator.role("button", { name: "セットアップのエラーを閉じる" }))
      .emitted(WorktreeSetupBannerEvents.ClickedDismiss())
  }).pipe(Effect.scoped, Effect.runSync)
})

test("BranchMenu offers running setup when the project has worktree setup configured", () => {
  const path = "/tmp/repo-wt/feat"
  Effect.gen(function*() {
    const s = yield* HtmlScene.make(BranchMenuNoDeps, {
      path,
      connected: true,
      running: null,
      hasSetup: true,
      setupRunning: false,
    })
    s.loaded("status", makeGitStatus(path))
      .childEmit(Menu, "menu", openMenu)
      .expect(Locator.text("セットアップを実行")).toExist()
      .childEmit(Menu, "menu", pickItem("run-setup"))
      .emitted(BranchMenuEvents.ClickedRunSetup())
  }).pipe(Effect.scoped, Effect.runSync)
})
