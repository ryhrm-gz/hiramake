import { expect, test } from "bun:test"
import {
  defaultSettings,
  type GitFileDiff,
  type GitStatus,
  type Settings,
  type TerminalInfo,
} from "@ade/protocol"
import { Effect, Layer, Stream } from "effect"
import { HttpClient, HttpClientResponse } from "effect/http"
import { Component, type View } from "effect/ui"
import {
  Checkbox,
  CheckboxEvents,
  Collapsible,
  CollapsibleEvents,
  Menu,
  MenuEvents,
  RadioGroup,
  RadioGroupEvents,
  Tabs,
  TabsEvents,
} from "effect/ui/kit"
import { HtmlCommand } from "effect/ui/html"
import { HtmlLocator, HtmlPlay, HtmlScene } from "effect/ui/html/testing"
import { Locator, TestHost } from "effect/ui/testing"
import { AdeClient } from "../src/renderer/services/AdeClient"
import { AppNoDeps } from "../src/renderer/components/app/App"
import { DIFF_TAB_KEY } from "../src/renderer/components/app/lib/tabs"
import { SidebarEvents, SidebarNoDeps } from "../src/renderer/components/app/Sidebar"
import { WorktreeViewEvents, WorktreeViewNoDeps } from "../src/renderer/components/app/WorktreeView"
import {
  AddProject,
  CommandError,
  ConfirmRemoveWorktree,
  CopyText,
  CreateWorktree,
  InterruptThread,
  OpenInEditor,
  OpenInTerminal,
  PickDirectory,
  RemoveProject,
  RemoveWorktree,
  RespondToApproval,
  SendTurn,
  SetEffort,
  SetModel,
  ShowToast,
  StartThread,
  UpdateSettings,
} from "../src/renderer/services/Commands"
import { DesktopBridge } from "../src/renderer/services/DesktopBridge"
import { sampleProviderCatalog } from "../src/renderer/fixtures/workspace"
import { DiffFileList, DiffFileListEvents } from "../src/renderer/components/git/DiffFileList"
import { DiffBodyView } from "../src/renderer/components/git/DiffView"
import { GitDiffPanelNoDeps } from "../src/renderer/components/git/GitDiffPanel"
import { RefreshAllWorktreeGit, RefreshWorktreeGit, WorktreeGitDiff, WorktreeGitStatus } from "../src/renderer/services/GitQueries"
import { LiveWorkspace } from "../src/renderer/state/LiveWorkspace"
import {
  NewThreadConfigRow,
  NewThreadConfigRowEvents,
  NewThreadPanel,
  NewThreadPanelEvents,
  NewThreadPanelNoDeps,
} from "../src/renderer/components/thread/NewThreadPanel"
import { SelectMenu, SelectMenuEvents } from "../src/renderer/components/kit/SelectMenu"
import { ProviderModels, RefreshProviderModels } from "../src/renderer/services/ProviderQueries"
import { AgentsSection, AgentsSectionEvents } from "../src/renderer/components/settings/AgentsSection"
import { SettingsPanel, SettingsPanelNoDeps } from "../src/renderer/components/settings/SettingsPanel"
import { SettingsPanelEvents } from "../src/renderer/components/settings/lib/SettingsPanelModel"
import {
  AttachTerminal,
  AttachTerminalResize,
  MAX_TERMINAL_HEIGHT,
  MIN_TERMINAL_HEIGHT,
} from "../src/renderer/components/terminal/lib/TerminalMounts"
import { TerminalPanelNoDeps } from "../src/renderer/components/terminal/TerminalPanel"
import { TerminalPanelEvents } from "../src/renderer/components/terminal/lib/TerminalPanelModel"
import {
  CloseTerminal,
  CreateTerminal,
  RefreshWorktreeTerminals,
  WorktreeTerminals,
} from "../src/renderer/services/TerminalQueries"
import { ApprovalCardEvents, ApprovalCardNoDeps } from "../src/renderer/components/thread/ApprovalCard"
import { ThreadComposerEvents, ThreadComposerNoDeps } from "../src/renderer/components/thread/Composer"
import { ThreadPanelNoDeps } from "../src/renderer/components/thread/ThreadPanel"
import { ThreadTimeline, TimelineItemView } from "../src/renderer/components/thread/Timeline"
import { WorktreeGitBadgeNoDeps } from "../src/renderer/components/git/WorktreeGitBadge"
import {
  emptyWorkspace,
  type ProjectState,
  type ThreadState,
  type WorkspaceState,
  type WorktreeState,
} from "../src/renderer/state/WorkspaceState"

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
const selectTab = (value: string) => TabsEvents.Selected({ value, activationDirection: "none" })
const toggleOpen = (open: boolean) => CollapsibleEvents.Toggled({ open, reason: "trigger-press" })

const makeProject = (cwd: string, overrides: Partial<ProjectState> = {}): ProjectState => ({
  cwd,
  branch: "main",
  addedSeq: 1,
  addedAt: "2026-12-13T10:00:00.000Z",
  ...overrides,
})

const makeWorkspace = (overrides: Partial<WorkspaceState> = {}): WorkspaceState => ({
  lastSeq: 0,
  projects: new Map(),
  worktrees: new Map(),
  threads: new Map(),
  settings: defaultSettings,
  ...overrides,
})

const makeWorktree = (path: string, projectCwd: string, branch: string, createdSeq = 2): WorktreeState => ({
  path,
  projectCwd,
  branch,
  createdSeq,
  createdAt: "2026-12-13T10:00:02.000Z",
  removed: false,
})

const userMessage = (text: string) => ({
  _tag: "UserMessage" as const,
  id: `msg-${text}`,
  turnId: "turn-1",
  text,
  at: "2026-12-13T10:00:03.000Z",
})

const makeThread = (overrides: Partial<ThreadState> = {}): ThreadState => ({
  threadId: "t1",
  provider: "claude",
  cwd: "/Users/me/ade",
  model: "claude-sonnet-4-5",
  effort: null,
  permissionMode: "default",
  providerSessionId: "ps-1",
  status: "idle",
  activeTurnId: null,
  createdSeq: 1,
  startedAt: "2026-12-13T10:00:01.000Z",
  updatedAt: "2026-12-13T10:00:01.000Z",
  lastSeq: 1,
  items: [],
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
    baseBranch: null,
    commitsAheadOfBase: 0,
    files,
    totalFiles: overrides.totalFiles ?? files.length,
    filesTruncated: overrides.filesTruncated ?? false,
    ...overrides,
  }
}

const unusedGitLayers = Layer.mergeAll(
  WorktreeGitStatus.toLayer(({ path }) => Effect.succeed(makeGitStatus(path))),
  WorktreeGitDiff.toLayer(({ path, file, scope }) =>
    Effect.succeed({ path, file, scope, patch: "", binary: false, truncated: false })
  ),
  RefreshWorktreeGit.toLayer(() => Effect.void),
  RefreshAllWorktreeGit.toLayer(() => Effect.void),
  OpenInEditor.toLayer(({ path }) => Effect.succeed({ path })),
  OpenInTerminal.toLayer(({ path }) => Effect.succeed({ path })),
  CopyText.toLayer(({ text }) => Effect.succeed({ text })),
)

const unusedTerminalLayers = Layer.mergeAll(
  WorktreeTerminals.toLayer(() => Effect.succeed([])),
  CreateTerminal.toLayer(() => Effect.die("unused")),
  CloseTerminal.toLayer(() => Effect.die("unused")),
  RefreshWorktreeTerminals.toLayer(() => Effect.void),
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
      .expect(HtmlLocator.role("heading", { name: "Connecting to server" })).toExist()
    expect(childProps(s, SidebarNoDeps)).toMatchObject({
      connectionStatus: "connecting",
      connected: false,
      addingProject: false,
      projects: [],
    })
  }).pipe(Effect.scoped, Effect.runSync)
})

test("SidebarNoDeps renders connection statuses, project tree, badges, errors, and emits actions", () => {
  const baseProps: Component.Props<typeof SidebarNoDeps> = {
    connectionStatus: "connected",
    connected: true,
    projects: [
      {
        cwd: "/Users/me/ade",
        name: "ade",
        disambiguator: null,
        collapsed: false,
        creating: false,
        approvalCount: 1,
        worktrees: [
          {
            path: "/Users/me/ade",
            label: "main",
            isRoot: true,
            runningCount: 0,
            approvalCount: 0,
            deleting: false,
          },
          {
            path: "/Users/me/ryhrm-gz-ade/ade/k3j9x2",
            label: "k3j9x2",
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
            isRoot: true,
            runningCount: 0,
            approvalCount: 0,
            deleting: false,
          },
        ],
      },
    ],
    activePath: "/Users/me/ryhrm-gz-ade/ade/k3j9x2",
    showSettings: false,
    error: null,
    addingProject: false,
    removingProject: false,
    confirmingRemoval: false,
  }

  Effect.gen(function*() {
    const s = yield* HtmlScene.make(SidebarNoDeps, {
      ...baseProps,
      connectionStatus: "connecting",
      connected: false,
      projects: [],
    })
    s.expect(HtmlLocator.role("status")).toHaveText("Connecting…")
      .expect(HtmlLocator.role("status")).toHaveAttribute("class", /\S/)
      .expect(HtmlLocator.role("button", { name: "Add project" })).toBeDisabled()

    const adeToggle = HtmlLocator.role("button", { name: /^ade/ })
    const worktreeRow = HtmlLocator.role("button", { name: /^k3j9x2/ })

    s.props(baseProps)
      .expect(HtmlLocator.role("status")).toHaveText("Connected")
      .expect(HtmlLocator.role("button", { name: "Add project" })).toBeDisabled(false)
      .expect(adeToggle).toHaveAttribute("aria-expanded", "true")
      .expect(worktreeRow).toHaveAttribute("aria-current", "true")
      .expect(HtmlLocator.role("button", { name: /^develop/ })).toExist()
      .expect(HtmlLocator.role("button", { name: /^Delete worktree main/ })).toBeAbsent()
      .expect(Locator.text("1 approval")).toExist()
      .expect(Locator.text("running")).toExist()
      .click(HtmlLocator.role("button", { name: "Add project" }))
      .emitted(SidebarEvents.ClickedAddProject())
      .childEmit(Collapsible, "/Users/me/ade", toggleOpen(false))
      .emitted(SidebarEvents.ToggledProject({ cwd: "/Users/me/ade", open: false }))

    // Collapsed project hides worktree rows and keeps the project-level approval badge
    s.props({
      ...baseProps,
      projects: [
        { ...baseProps.projects[0]!, collapsed: true, creating: true },
        baseProps.projects[1]!,
      ],
      error: "Not a git repository — run `git init` first (/Users/me/plain)",
      showSettings: true,
      activePath: null,
    })
      .expect(adeToggle).toHaveAttribute("aria-expanded", "false")
      .expect(worktreeRow).toBeAbsent()
      .expect(Locator.text("1 approval")).toExist()
      .expect(HtmlLocator.role("button", { name: "New worktree in ade" })).toBeDisabled()
      .expect(HtmlLocator.role("alert")).toHaveText(/Not a git repository/)
      .click(HtmlLocator.role("button", { name: "Dismiss sidebar error" }))
      .emitted(SidebarEvents.DismissedError())
      .expect(HtmlLocator.role("button", { name: /Settings/ })).toHaveAttribute("aria-current", "page")
      .click(HtmlLocator.role("button", { name: /Settings/ }))
      .emitted(SidebarEvents.ClickedSettings())
      .click(HtmlLocator.role("button", { name: "Remove project ade" }))
      .emitted(SidebarEvents.ClickedRemoveProject({ cwd: "/Users/me/ade" }))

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
      .expect(HtmlLocator.role("button", { name: "Delete worktree k3j9x2" })).toBeDisabled()
      .expect(Locator.text("deleting…")).toExist()
  }).pipe(Effect.scoped, Effect.runSync)
})

test("App shows empty state when connected with no projects, and adds a project via folder picker", () => {
  Effect.gen(function*() {
    const s = yield* HtmlScene.make(AppNoDeps, {})
    const selectFolderBtn = HtmlLocator.role("button", { name: "Select folder…" })

    s.loaded("workspace", emptyWorkspace)
      .loaded("providerModels", { providers: sampleProviderCatalog })
      .expect(HtmlLocator.role("heading", { name: "No projects yet" })).toExist()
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
      .expect(HtmlLocator.role("heading", { name: "Loading…" })).toExist()

    const updatedWorkspace = makeWorkspace({
      lastSeq: 1,
      projects: new Map([["/Users/me/project", makeProject("/Users/me/project", { addedSeq: 1 })]]),
    })
    // The new project's folder is selected and opens to a new-thread tab
    s.loaded("workspace", updatedWorkspace)
      .expectBound({ newThreads: ["auto:/Users/me/project"] })
    expect(childProps(s, SidebarNoDeps)).toMatchObject({
      connectionStatus: "connected",
      activePath: "/Users/me/project",
    })
    expect(childProps(s, WorktreeViewNoDeps, "worktree:/Users/me/project")).toMatchObject({
      activeKey: "auto:/Users/me/project",
      tabs: [{ key: "auto:/Users/me/project", title: "New thread" }],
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
      .fail(AddProject, new CommandError({ message: "Not a git repository — run `git init` first (/Users/me/plain)" }))
    expect(childProps(s, SidebarNoDeps).error).toMatch(/Not a git repository/)
    s.childEmit(SidebarNoDeps, SidebarEvents.DismissedError())
    expect(childProps(s, SidebarNoDeps).error).toBeNull()
  }).pipe(Effect.scoped, Effect.runSync)
})

test("App lists worktrees under projects, creates one with '+', collapses, and removes the project", () => {
  const t1 = makeThread({
    threadId: "t1",
    cwd: "/Users/me/ryhrm-gz-ade/ade/k3j9x2",
    status: "running",
    createdSeq: 3,
    items: [userMessage("Fix   sidebar\n  bug")],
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
      ["/Users/me/ade", makeProject("/Users/me/ade", { addedSeq: 1 })],
      ["/Users/me/other", makeProject("/Users/me/other", { addedSeq: 4, branch: "develop" })],
    ]),
    worktrees: new Map([
      ["/Users/me/ryhrm-gz-ade/ade/k3j9x2", makeWorktree("/Users/me/ryhrm-gz-ade/ade/k3j9x2", "/Users/me/ade", "k3j9x2")],
    ]),
    threads: new Map([[t1.threadId, t1]]),
  })

  Effect.gen(function*() {
    const s = yield* HtmlScene.make(AppNoDeps, {})

    // The worktree with the most recent thread is shown first
    s.loaded("workspace", workspace)
      .loaded("providerModels", { providers: sampleProviderCatalog })
    expect(childProps(s, SidebarNoDeps)).toMatchObject({
      activePath: "/Users/me/ryhrm-gz-ade/ade/k3j9x2",
      projects: [
        {
          cwd: "/Users/me/ade",
          collapsed: false,
          approvalCount: 1,
          worktrees: [
            { path: "/Users/me/ade", label: "main", isRoot: true },
            { path: "/Users/me/ryhrm-gz-ade/ade/k3j9x2", label: "k3j9x2", runningCount: 1, approvalCount: 1 },
          ],
        },
        { cwd: "/Users/me/other", worktrees: [{ label: "develop" }] },
      ],
    })

    s.childEmit(SidebarNoDeps, SidebarEvents.ToggledProject({ cwd: "/Users/me/ade", open: false }))
    expect(childProps(s, SidebarNoDeps).projects[0]?.collapsed).toBe(true)
    s.childEmit(SidebarNoDeps, SidebarEvents.ToggledProject({ cwd: "/Users/me/ade", open: true }))
    expect(childProps(s, SidebarNoDeps).projects[0]?.collapsed).toBe(false)

    // '+' creates a worktree; it is selected once the event stream catches up
    s.childEmit(SidebarNoDeps, SidebarEvents.ClickedCreateWorktree({ projectCwd: "/Users/me/ade" }))
      .expectExact(CreateWorktree)
    expect(s.pending[0]?.command.args).toEqual({ projectCwd: "/Users/me/ade" })
    expect(childProps(s, SidebarNoDeps).projects[0]?.creating).toBe(true)

    s.resolve(CreateWorktree, { path: "/Users/me/ryhrm-gz-ade/ade/new1", branch: "new1", seq: 6 })
      .expect(HtmlLocator.role("heading", { name: "Loading…" })).toExist()
      .loaded(
        "workspace",
        makeWorkspace({
          ...workspace,
          lastSeq: 6,
          worktrees: new Map([
            ...workspace.worktrees,
            ["/Users/me/ryhrm-gz-ade/ade/new1", makeWorktree("/Users/me/ryhrm-gz-ade/ade/new1", "/Users/me/ade", "new1", 6)],
          ]),
        }),
      )
      // The worktree shown before keeps its composer bound, so its draft survives
      .expectBound({
        newThreads: ["auto:/Users/me/ryhrm-gz-ade/ade/k3j9x2", "auto:/Users/me/ryhrm-gz-ade/ade/new1"],
      })
    expect(childProps(s, SidebarNoDeps).activePath).toBe("/Users/me/ryhrm-gz-ade/ade/new1")
    expect(childProps(s, SidebarNoDeps).projects[0]?.creating).toBe(false)
    expect(childProps(s, WorktreeViewNoDeps, "worktree:/Users/me/ryhrm-gz-ade/ade/new1")).toMatchObject({
      activeKey: "auto:/Users/me/ryhrm-gz-ade/ade/new1",
    })

    s.childEmit(SidebarNoDeps, SidebarEvents.ClickedRemoveProject({ cwd: "/Users/me/ade" }))
      .expectExact(RemoveProject)
    expect(s.pending[0]?.command.args).toEqual({ cwd: "/Users/me/ade" })
    s.resolve(RemoveProject, { cwd: "/Users/me/ade" })
  }).pipe(Effect.scoped, Effect.runSync)
})

test("App shows a worktree creation failure in the sidebar", () => {
  const workspace = makeWorkspace({
    lastSeq: 1,
    projects: new Map([["/Users/me/ade", makeProject("/Users/me/ade")]]),
  })
  Effect.gen(function*() {
    const s = yield* HtmlScene.make(AppNoDeps, {})
    s.loaded("workspace", workspace)
      .loaded("providerModels", { providers: sampleProviderCatalog })
      .childEmit(SidebarNoDeps, SidebarEvents.ClickedCreateWorktree({ projectCwd: "/Users/me/ade" }))
      .fail(CreateWorktree, new CommandError({ message: "Could not create worktree: fatal: invalid reference: HEAD" }))
    expect(childProps(s, SidebarNoDeps).error).toMatch(/invalid reference/)
    expect(childProps(s, SidebarNoDeps).activePath).toBe("/Users/me/ade")
  }).pipe(Effect.scoped, Effect.runSync)
})

test("WorktreeViewNoDeps renders tabs, history menu items, toolbar buttons, and slot content", () => {
  const props: Component.Props<typeof WorktreeViewNoDeps> = {
    entryPath: "/Users/me/ade",
    entryLabel: "main",
    activeKey: "t-old",
    tabs: [
      { key: "t-old", title: "Earlier task", source: "claude", running: false, approvals: 0 },
      { key: "t-recent", title: "Latest task", source: "antigravity", running: true, approvals: 1 },
    ],
    connected: true,
    diffActive: false,
    terminalOpen: false,
    historyOpen: false,
    historyItems: [
      { threadId: "t-recent", provider: "antigravity", title: "Latest task", removedBranch: null, approvalCount: 0, status: "idle" },
      { threadId: "t-kept", provider: "claude", title: "Kept task", removedBranch: "old", approvalCount: 0, status: "idle" },
    ],
  }

  Effect.gen(function*() {
    const s = yield* HtmlScene.make(WorktreeViewNoDeps, props, {
      slots: (h) => ({ content: h.div.attr("data-testid", "slot-panel").children("Active panel") }),
    })
    const historyBtn = HtmlLocator.role("button", { name: "Thread history" })
    const toggleTermBtn = HtmlLocator.role("button", { name: "Toggle terminal" })
    const externalTermBtn = HtmlLocator.role("button", { name: "Open in terminal" })
    const menuItems = HtmlLocator.role("menuitem")

    s.expect(HtmlLocator.role("img", { name: "Claude" })).toExist()
      .expect(HtmlLocator.role("img", { name: "Antigravity" })).toExist()
      .expect(HtmlLocator.role("tab", { name: /Earlier task/ })).toHaveAttribute("aria-selected", "true")
      .expect(HtmlLocator.role("tab", { name: /Latest task/ })).toHaveAttribute("aria-selected", "false")
      .expect(Locator.testId("slot-panel")).toHaveText("Active panel")
      .expect(toggleTermBtn).toHaveAttribute("aria-expanded", "false")
      .expect(externalTermBtn).toHaveText("Terminal ↗")
      .expect(menuItems).toBeAbsent()
      .childEmit(Menu, "history:/Users/me/ade", openMenu)
      .emitted(WorktreeViewEvents.RequestedHistoryMenu({ open: true }))
      .props({ ...props, historyOpen: true })
      .expect(historyBtn).toHaveAttribute("aria-expanded", "true")
      .expect(HtmlLocator.role("menuitem", { name: /Kept task/ })).toHaveText(/deleted worktree old/)

    expect(s.all(menuItems).map((item) => Locator.textOf(item))).toEqual([
      expect.stringContaining("Latest task"),
      expect.stringContaining("Kept task"),
    ])

    s.childEmit(Menu, "history:/Users/me/ade", pickItem("t-kept"))
      .emitted(WorktreeViewEvents.OpenedHistoryThread({ threadId: "t-kept" }))
      .click(HtmlLocator.role("button", { name: "New tab" }))
      .emitted(WorktreeViewEvents.ClickedNewTab())
      .click(HtmlLocator.role("button", { name: "Close tab Earlier task" }))
      .emitted(WorktreeViewEvents.ClosedTab({ key: "t-old" }))
      .click(HtmlLocator.role("button", { name: "Git changes" }))
      .emitted(WorktreeViewEvents.ClickedOpenDiff())
      .click(toggleTermBtn)
      .emitted(WorktreeViewEvents.ToggledTerminal())
      .click(HtmlLocator.role("button", { name: "Open in editor" }))
      .emitted(WorktreeViewEvents.ClickedOpenInEditor({ path: "/Users/me/ade" }))
      .click(externalTermBtn)
      .emitted(WorktreeViewEvents.ClickedOpenInTerminal({ path: "/Users/me/ade" }))
      .click(HtmlLocator.role("button", { name: "Copy worktree path" }))
      .emitted(WorktreeViewEvents.ClickedCopyWorktreePath({ path: "/Users/me/ade" }))
      .props({ ...props, terminalOpen: true, diffActive: true })
      .expect(toggleTermBtn).toHaveAttribute("aria-expanded", "true")
  }).pipe(Effect.scoped, Effect.runSync)
})

test("App opens past threads from the worktree history as tabs, adds and closes tabs, and swaps a started composer for its thread", () => {
  const rootThread = makeThread({ threadId: "t-root", cwd: "/Users/me/ade", createdSeq: 3, items: [userMessage("Root work")] })
  const old = makeThread({ threadId: "t-old", cwd: "/Users/me/wt/feat", createdSeq: 4, items: [userMessage("Earlier task")] })
  const recent = makeThread({
    threadId: "t-recent",
    cwd: "/Users/me/wt/feat",
    createdSeq: 5,
    provider: "antigravity",
    items: [userMessage("Latest task")],
  })
  const workspace = makeWorkspace({
    lastSeq: 5,
    projects: new Map([["/Users/me/ade", makeProject("/Users/me/ade")]]),
    worktrees: new Map([["/Users/me/wt/feat", makeWorktree("/Users/me/wt/feat", "/Users/me/ade", "feat")]]),
    threads: new Map([[rootThread.threadId, rootThread], [old.threadId, old], [recent.threadId, recent]]),
  })

  Effect.gen(function*() {
    const s = yield* HtmlScene.make(AppNoDeps, {})
    const featView = "worktree:/Users/me/wt/feat"
    const rootView = "worktree:/Users/me/ade"

    s.loaded("workspace", workspace)
      .loaded("providerModels", { providers: sampleProviderCatalog })
    expect(childProps(s, SidebarNoDeps).activePath).toBe("/Users/me/wt/feat")
    expect(childProps(s, WorktreeViewNoDeps, featView)).toMatchObject({
      activeKey: "auto:/Users/me/wt/feat",
      historyOpen: false,
      historyItems: [
        { threadId: "t-recent", title: "Latest task" },
        { threadId: "t-old", title: "Earlier task" },
      ],
    })

    s.childEmit(WorktreeViewNoDeps, featView, WorktreeViewEvents.RequestedHistoryMenu({ open: true }))
    expect(childProps(s, WorktreeViewNoDeps, featView).historyOpen).toBe(true)

    // Opening a thread replaces the untouched starting composer
    s.childEmit(WorktreeViewNoDeps, featView, WorktreeViewEvents.OpenedHistoryThread({ threadId: "t-old" }))
    expect(childProps(s, WorktreeViewNoDeps, featView)).toMatchObject({
      historyOpen: false,
      activeKey: "t-old",
      tabs: [{ key: "t-old", title: "Earlier task" }],
    })

    s.childEmit(WorktreeViewNoDeps, featView, WorktreeViewEvents.RequestedHistoryMenu({ open: true }))
      .childEmit(WorktreeViewNoDeps, featView, WorktreeViewEvents.OpenedHistoryThread({ threadId: "t-recent" }))
    expect(childProps(s, WorktreeViewNoDeps, featView)).toMatchObject({
      activeKey: "t-recent",
      tabs: [{ key: "t-old" }, { key: "t-recent" }],
    })

    // Re-opening an open thread just activates its tab
    s.childEmit(WorktreeViewNoDeps, featView, WorktreeViewEvents.RequestedHistoryMenu({ open: true }))
      .childEmit(WorktreeViewNoDeps, featView, WorktreeViewEvents.OpenedHistoryThread({ threadId: "t-old" }))
    expect(childProps(s, WorktreeViewNoDeps, featView)).toMatchObject({
      activeKey: "t-old",
      tabs: [{ key: "t-old" }, { key: "t-recent" }],
    })

    // A new tab is a composer; when it starts a thread the tab becomes that thread
    s.childEmit(WorktreeViewNoDeps, featView, WorktreeViewEvents.ClickedNewTab())
      .expectBound({ panels: ["t-old", "t-recent"], newThreads: ["new-1"] })
    expect(childProps(s, WorktreeViewNoDeps, featView)).toMatchObject({
      activeKey: "new-1",
      tabs: [{ key: "t-old" }, { key: "t-recent" }, { key: "new-1", title: "New thread" }],
    })

    s.childEmit(NewThreadPanel, "new-1", NewThreadPanelEvents.Started({ threadId: "t-new" }))
    expect(childProps(s, WorktreeViewNoDeps, featView)).toMatchObject({
      activeKey: "t-new",
      tabs: [{ key: "t-old" }, { key: "t-recent" }, { key: "t-new", title: "Starting…" }],
    })

    // Closing the active tab moves to its neighbour
    s.childEmit(WorktreeViewNoDeps, featView, WorktreeViewEvents.ClosedTab({ key: "t-new" }))
    expect(childProps(s, WorktreeViewNoDeps, featView)).toMatchObject({
      activeKey: "t-recent",
      tabs: [{ key: "t-old" }, { key: "t-recent" }],
    })

    // Each worktree keeps its own tabs
    s.childEmit(SidebarNoDeps, SidebarEvents.SelectedWorktree({ path: "/Users/me/ade" }))
    expect(childProps(s, WorktreeViewNoDeps, rootView)).toMatchObject({
      activeKey: "auto:/Users/me/ade",
      tabs: [{ key: "auto:/Users/me/ade", title: "New thread" }],
      historyItems: [{ threadId: "t-root", title: "Root work" }],
    })
    s.childEmit(SidebarNoDeps, SidebarEvents.SelectedWorktree({ path: "/Users/me/wt/feat" }))
    expect(childProps(s, WorktreeViewNoDeps, featView).tabs).toHaveLength(2)

    // Closing the last tab leaves a fresh composer
    s.childEmit(WorktreeViewNoDeps, featView, WorktreeViewEvents.ClosedTab({ key: "t-old" }))
      .childEmit(WorktreeViewNoDeps, featView, WorktreeViewEvents.ClosedTab({ key: "t-recent" }))
    expect(childProps(s, WorktreeViewNoDeps, featView)).toMatchObject({
      activeKey: "new-2",
      tabs: [{ key: "new-2", title: "New thread" }],
    })
  }).pipe(Effect.scoped, Effect.runSync)
})

test("App opens settings from the sidebar and closes them", () => {
  const workspace = makeWorkspace({
    lastSeq: 2,
    projects: new Map([["/Users/me/ade", makeProject("/Users/me/ade")]]),
    settings: { ...defaultSettings, worktreeRoot: "/Volumes/dev/wt" },
  })
  Effect.gen(function*() {
    const s = yield* HtmlScene.make(AppNoDeps, {})
    s.loaded("workspace", workspace)
      .loaded("providerModels", { providers: sampleProviderCatalog })
      .childEmit(SidebarNoDeps, SidebarEvents.ClickedSettings())
    expect(childProps(s, SidebarNoDeps)).toMatchObject({ showSettings: true, activePath: null })
    expect(hasChild(s, WorktreeViewNoDeps)).toBe(false)
    expect(hasChild(s, SettingsPanel)).toBe(true)

    s.childEmit(SettingsPanel, SettingsPanelEvents.Closed())
    expect(childProps(s, SidebarNoDeps)).toMatchObject({ showSettings: false, activePath: "/Users/me/ade" })
    expect(hasChild(s, WorktreeViewNoDeps)).toBe(true)

    // Picking a worktree also leaves settings
    s.childEmit(SidebarNoDeps, SidebarEvents.ClickedSettings())
      .childEmit(SidebarNoDeps, SidebarEvents.SelectedWorktree({ path: "/Users/me/ade" }))
    expect(childProps(s, SidebarNoDeps).showSettings).toBe(false)
    expect(hasChild(s, WorktreeViewNoDeps)).toBe(true)
  }).pipe(Effect.scoped, Effect.runSync)
})

test("SettingsPanel saves a worktree folder, resets to the default, and follows server changes", () => {
  const settings = (overrides: Partial<Settings> = {}): Settings => ({
    ...defaultSettings,
    ...overrides,
  })
  Effect.gen(function*() {
    const s = yield* HtmlScene.make(SettingsPanelNoDeps, { settings: settings(), connected: true })
    const input = HtmlLocator.label("Worktree folder")
    const save = HtmlLocator.role("button", { name: "Save" })
    const useDefault = HtmlLocator.role("button", { name: "Use default" })

    s.expect(input).toHaveValue("")
      .expect(input).toHaveAttribute("placeholder", "~/ryhrm-gz-ade")
      .expect(save).toBeDisabled()
      .expect(useDefault).toBeDisabled()
      .type(input, "relative")
      .click(save)
      .expectExact(UpdateSettings)
    expect(s.pending[0]?.command.args).toEqual({ worktreeRoot: "relative" })
    s.fail(UpdateSettings, new CommandError({ message: "Worktree folder must be an absolute path: relative" }))
      .expect(HtmlLocator.role("alert")).toHaveText(/absolute path/)
      .type(input, "~/code/worktrees")
      .click(save)
      .expectExact(UpdateSettings)
    expect(s.pending[0]?.command.args).toEqual({ worktreeRoot: "~/code/worktrees" })
    s.resolve(UpdateSettings, { settings: settings({ worktreeRoot: "/Users/me/code/worktrees" }), seq: 3 })
      .expect(HtmlLocator.role("status")).toHaveText("Saved")
      .props({ settings: settings({ worktreeRoot: "/Users/me/code/worktrees" }), connected: true })
      .expect(input).toHaveValue("/Users/me/code/worktrees")
      .click(useDefault)
      .expectExact(UpdateSettings)
    expect(s.pending[0]?.command.args).toEqual({ worktreeRoot: null })
    s.resolve(UpdateSettings, { settings: settings(), seq: 4 })
      .props({ settings: settings(), connected: true })
      .expect(input).toHaveValue("")
  }).pipe(Effect.scoped, Effect.runSync)
})

test("SettingsPanel toggles whether deleting a worktree deletes its threads", () => {
  Effect.gen(function*() {
    const s = yield* HtmlScene.make(SettingsPanelNoDeps, {
      settings: { ...defaultSettings, worktreeRoot: "/Volumes/wt" },
      connected: true,
    })
    const checkbox = HtmlLocator.role("checkbox", { name: "Also delete the worktree's threads" })

    s.expect(checkbox).toBeChecked()
      .childEmit(Checkbox, "delete-threads", toggled(false))
      .expectExact(UpdateSettings)
    // Only the changed setting is sent; the folder draft is left alone
    expect(s.pending[0]?.command.args).toEqual({ deleteThreadsWithWorktree: false })
    s.resolve(UpdateSettings, {
      settings: { ...defaultSettings, worktreeRoot: "/Volumes/wt", deleteThreadsWithWorktree: false },
      seq: 5,
    })
      .props({
        settings: { ...defaultSettings, worktreeRoot: "/Volumes/wt", deleteThreadsWithWorktree: false },
        connected: true,
      })
      .expect(checkbox).toBeChecked(false)
      .expect(HtmlLocator.label("Worktree folder")).toHaveValue("/Volumes/wt")
  }).pipe(Effect.scoped, Effect.runSync)
})

test("App deletes a worktree after confirmation and falls back to the project folder", () => {
  const thread = makeThread({ threadId: "t1", cwd: "/Users/me/wt/feat", createdSeq: 3, items: [userMessage("Feat work")] })
  const workspace = makeWorkspace({
    lastSeq: 3,
    projects: new Map([["/Users/me/ade", makeProject("/Users/me/ade")]]),
    worktrees: new Map([["/Users/me/wt/feat", makeWorktree("/Users/me/wt/feat", "/Users/me/ade", "feat")]]),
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
      branch: "feat",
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
    expect(childProps(s, SidebarNoDeps).error).toBeNull()
    s.loaded(
      "workspace",
      makeWorkspace({
        ...workspace,
        lastSeq: 6,
        worktrees: new Map([
          ["/Users/me/wt/feat", { ...makeWorktree("/Users/me/wt/feat", "/Users/me/ade", "feat"), removed: true }],
        ]),
        threads: new Map(),
      }),
    )
    expect(childProps(s, SidebarNoDeps)).toMatchObject({
      activePath: "/Users/me/ade",
      projects: [{ worktrees: [{ path: "/Users/me/ade", label: "main" }] }],
    })
    expect(childProps(s, WorktreeViewNoDeps, "worktree:/Users/me/ade")).toMatchObject({
      activeKey: "auto:/Users/me/ade",
    })
  }).pipe(Effect.scoped, Effect.runSync)
})

test("App shows a worktree deletion failure and keeps the worktree", () => {
  const workspace = makeWorkspace({
    lastSeq: 2,
    projects: new Map([["/Users/me/ade", makeProject("/Users/me/ade")]]),
    worktrees: new Map([["/Users/me/wt/feat", makeWorktree("/Users/me/wt/feat", "/Users/me/ade", "feat")]]),
  })
  Effect.gen(function*() {
    const s = yield* HtmlScene.make(AppNoDeps, {})
    s.loaded("workspace", workspace)
      .loaded("providerModels", { providers: sampleProviderCatalog })
      .childEmit(SidebarNoDeps, SidebarEvents.ClickedRemoveWorktree({ path: "/Users/me/wt/feat" }))
    expect(s.pending[0]?.command.args).toEqual({
      branch: "feat",
      threadCount: 0,
      deleteThreads: true,
      deleteBranch: true,
    })
    s.resolve(ConfirmRemoveWorktree, true)
      .fail(RemoveWorktree, new CommandError({ message: "Could not remove worktree: fatal: not a working tree" }))
    expect(childProps(s, SidebarNoDeps).error).toMatch(/not a working tree/)
    expect(childProps(s, SidebarNoDeps).projects[0]?.worktrees.find((w) => w.path === "/Users/me/wt/feat")?.deleting).toBe(false)
  }).pipe(Effect.scoped, Effect.runSync)
})

test("App reports a branch that could not be deleted after removing its worktree", () => {
  const workspace = makeWorkspace({
    lastSeq: 2,
    projects: new Map([["/Users/me/ade", makeProject("/Users/me/ade")]]),
    worktrees: new Map([["/Users/me/wt/feat", makeWorktree("/Users/me/wt/feat", "/Users/me/ade", "feat")]]),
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
        branchError: "error: cannot delete branch 'feat' used by worktree at '/Users/me/ade'",
        seq: 3,
      })
    expect(childProps(s, SidebarNoDeps).error).toMatch(
      /Worktree deleted, but its branch could not be deleted: .*cannot delete branch 'feat'/,
    )
  }).pipe(Effect.scoped, Effect.runSync)
})

test("SettingsPanel toggles whether deleting a worktree deletes its local branch", () => {
  Effect.gen(function*() {
    const s = yield* HtmlScene.make(SettingsPanelNoDeps, {
      settings: defaultSettings,
      connected: true,
    })
    const checkbox = HtmlLocator.role("checkbox", { name: "Also delete the worktree's local branch" })
    s.expect(checkbox).toBeChecked()
      .childEmit(Checkbox, "delete-branch", toggled(false))
      .expectExact(UpdateSettings)
    expect(s.pending[0]?.command.args).toEqual({ deleteBranchWithWorktree: false })
    s.resolve(UpdateSettings, {
      settings: { ...defaultSettings, deleteBranchWithWorktree: false },
      seq: 6,
    })
      .props({
        settings: { ...defaultSettings, deleteBranchWithWorktree: false },
        connected: true,
      })
      .expect(checkbox).toBeChecked(false)
      .expect(HtmlLocator.role("checkbox", { name: "Also delete the worktree's threads" })).toBeChecked()
  }).pipe(Effect.scoped, Effect.runSync)
})

test("SettingsPanel configures per-agent permission mode, default model/effort, visible models, and refreshes models", () => {
  Effect.gen(function*() {
    const s = yield* HtmlScene.make(SettingsPanelNoDeps, {
      settings: defaultSettings,
      connected: true,
      providerCatalog: sampleProviderCatalog,
    })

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
      .props({ settings: afterMode, connected: true, providerCatalog: sampleProviderCatalog })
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
      .props({ settings: afterDefaultModel, connected: true, providerCatalog: sampleProviderCatalog })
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
      .props({ settings: afterDefaultEffort, connected: true, providerCatalog: sampleProviderCatalog })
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
      .props({ settings: afterUncheck, connected: true, providerCatalog: sampleProviderCatalog })

    // Re-checking the last missing model normalizes visibleModels back to null
    s.childEmit(
      AgentsSection,
      AgentsSectionEvents.ToggledAgentModel({ provider: "claude", modelId: "opus", checked: true }),
    ).expectExact(UpdateSettings)
    expect(s.pending[0]?.command.args).toEqual({
      agents: { claude: { visibleModels: null } },
    })
    s.resolve(UpdateSettings, { settings: afterDefaultEffort, seq: 11 })
      .props({ settings: afterDefaultEffort, connected: true, providerCatalog: sampleProviderCatalog })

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
    const agyPermSelect = HtmlLocator.role("combobox", { name: "Permission mode" }).pipe(Locator.inside(agyRegion))
    const claudeDefaultModel = HtmlLocator.role("combobox", { name: "Default model" }).pipe(Locator.inside(claudeRegion))
    const claudeDefaultEffort = HtmlLocator.role("combobox", { name: "Default effort" }).pipe(
      Locator.inside(claudeRegion),
    )

    // Antigravity omits dontAsk permission mode and max effort
    expect(selectValues(s, "antigravity:permission", "Permission mode"))
      .toEqual(["default", "acceptEdits", "auto", "plan", "bypassPermissions"])
    expect(selectValues(s, "claude:permission", "Permission mode"))
      .toEqual(["default", "acceptEdits", "auto", "plan", "dontAsk", "bypassPermissions"])
    expect(selectValues(s, "antigravity:default-effort", "Default effort"))
      .toEqual(["", "low", "medium", "high", "xhigh"])
    expect(selectValues(s, "claude:default-effort", "Default effort"))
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
      .expect(agyPermSelect).toHaveText(showing("auto — Model classifier"))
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
      .expect(Locator.text("No models selected — the prompt input will fall back to the agent default.")).toExist()
      .click(nth(HtmlLocator.role("button", { name: "Select all" }), 0))
      .emitted(AgentsSectionEvents.ClickedSelectAllAgentModels({ provider: "claude" }))
      .click(HtmlLocator.role("button", { name: "Refresh models" }))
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
      .expect(HtmlLocator.role("button", { name: "Refresh models" })).toBeDisabled()
      .expect(nth(Locator.text("Loading available models…"), 0)).toExist()
  }).pipe(Effect.scoped, Effect.runSync)
})

test("SettingsPanel shows loading and error states for provider models", () => {
  Effect.gen(function*() {
    const s = yield* HtmlScene.make(SettingsPanelNoDeps, {
      settings: defaultSettings,
      connected: true,
      modelsLoading: true,
      modelsError: "Failed to fetch models",
    })
    expect(childProps(s, AgentsSection)).toMatchObject({
      modelsLoading: true,
      modelsError: "Failed to fetch models",
    })
  }).pipe(Effect.scoped, Effect.runSync)
})

test("App lists threads kept from deleted worktrees in the project folder's history, read-only", () => {
  const kept = makeThread({ threadId: "t-kept", cwd: "/Users/me/wt/old", createdSeq: 3, items: [userMessage("Kept task")] })
  const workspace = makeWorkspace({
    lastSeq: 4,
    projects: new Map([["/Users/me/ade", makeProject("/Users/me/ade")]]),
    worktrees: new Map([
      ["/Users/me/wt/old", { ...makeWorktree("/Users/me/wt/old", "/Users/me/ade", "old"), removed: true }],
    ]),
    threads: new Map([[kept.threadId, kept]]),
    settings: { ...defaultSettings, deleteThreadsWithWorktree: false },
  })

  Effect.gen(function*() {
    const s = yield* HtmlScene.make(AppNoDeps, {})
    const rootView = "worktree:/Users/me/ade"
    s.loaded("workspace", workspace)
      .loaded("providerModels", { providers: sampleProviderCatalog })
    expect(childProps(s, SidebarNoDeps)).toMatchObject({
      activePath: "/Users/me/ade",
      projects: [{ worktrees: [{ path: "/Users/me/ade", label: "main" }] }],
    })
    expect(childProps(s, WorktreeViewNoDeps, rootView).historyItems).toMatchObject([
      { threadId: "t-kept", title: "Kept task", removedBranch: "old" },
    ])

    s.childEmit(WorktreeViewNoDeps, rootView, WorktreeViewEvents.OpenedHistoryThread({ threadId: "t-kept" }))
      .expectBound({
        panels: [
          {
            key: "t-kept",
            props: {
              thread: kept,
              connected: true,
              archived: true,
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
    s.expect(HtmlLocator.role("combobox", { name: "Permission mode" })).toBeAbsent()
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
      .expect(modelSelect).toHaveText(showing("Loading models…"))
      .props({
        provider: "claude",
        model: "",
        effort: "",
        starting: false,
        agentsSettings: defaultSettings.agents,
        modelsLoading: false,
      })
      .expect(modelSelect).toBeDisabled(false)
      .expect(modelSelect).toHaveText(showing("Default"))
  }).pipe(Effect.scoped, Effect.runSync)
})

test("NewThreadPanel switches provider, updates model and effort selects from settings and catalog, sends on Enter without permissionMode, and emits Started", () => {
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
    const messageBox = HtmlLocator.role("textbox", { name: "Message" })
    const sendBtn = HtmlLocator.role("button", { name: "Send" })

    s.expect(sendBtn).toBeDisabled()
      .childEmit(NewThreadConfigRow, NewThreadConfigRowEvents.ChangedProvider({ provider: "antigravity" }))
      .childEmit(NewThreadConfigRow, NewThreadConfigRowEvents.ChangedEffort({ value: "xhigh" }))
      .childEmit(NewThreadConfigRow, NewThreadConfigRowEvents.ChangedModel({ value: "gemini-4-carbon" }))
    expect(childProps(s, NewThreadConfigRow)).toMatchObject({
      provider: "antigravity",
      model: "gemini-4-carbon",
      effort: "xhigh",
    })

    s.type(messageBox, "Inspect repo")
      .expect(sendBtn).toBeDisabled(false)
      .keydown(messageBox, "Enter")
    expect(s.defaultPrevented).toBe(true)
    s.expectExact(StartThread)
    expect(s.pending[0]?.command.args).toEqual({
      provider: "antigravity",
      cwd: "/workspace",
      model: "gemini-4-carbon",
      effort: "high",
      initialMessage: "Inspect repo",
    })
    s.resolve(StartThread, { threadId: "t-agy" })
      .emitted(NewThreadPanelEvents.Started({ threadId: "t-agy" }))
      .expect(messageBox).toHaveValue("")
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

test("NewThreadPanel ignores Shift+Enter and preserves draft on StartThread failure", () => {
  Effect.gen(function*() {
    const s = yield* HtmlScene.make(NewThreadPanelNoDeps, {
      cwd: "/workspace",
      title: "workspace · main",
      connected: true,
    })
    const messageBox = HtmlLocator.role("textbox", { name: "Message" })
    const sendBtn = HtmlLocator.role("button", { name: "Send" })

    s.type(messageBox, "First line")
      .keydown(messageBox, "Enter", { shift: true })
      .expectIgnored()
      .expectNone()
      .click(sendBtn)
      .expectExact(StartThread)
      .fail(StartThread, new CommandError({ message: "Provider down" }))
      .expect(HtmlLocator.role("alert")).toHaveText(/Provider down/)
      .expect(messageBox).toHaveValue("First line")
      .click(HtmlLocator.role("button", { name: "Dismiss error" }))
      .expect(HtmlLocator.role("alert")).toBeAbsent()
  }).pipe(Effect.scoped, Effect.runSync)
})

test("ThreadComposer sends on Enter, ignores Shift+Enter, emits Failed/ClearedError, and clears draft on success", () => {
  Effect.gen(function*() {
    const s = yield* HtmlScene.make(ThreadComposerNoDeps, {
      threadId: "t1",
      provider: "claude",
      status: "idle",
      model: "default",
      effort: "high",
      connected: true,
    })
    const messageBox = HtmlLocator.role("textbox", { name: "Message" })
    const sendBtn = HtmlLocator.role("button", { name: "Send" })

    s.expect(sendBtn).toBeDisabled()
      .type(messageBox, "Inspect src/index.ts")
      .expect(sendBtn).toBeDisabled(false)
      .keydown(messageBox, "Enter", { shift: true })
      .expectIgnored()
      .expectNone()
      .keydown(messageBox, "Enter")
      .expectExact(SendTurn)
      .emitted(ThreadComposerEvents.ClearedError())
    expect(s.pending[0]?.command.args).toEqual({ threadId: "t1", text: "Inspect src/index.ts" })
    s.resolve(SendTurn, { turnId: "turn-1" })
      .expect(messageBox).toHaveValue("")

    s.type(messageBox, "Keep on failure")
      .keydown(messageBox, "Enter")
      .expectExact(SendTurn)
      .emitted(ThreadComposerEvents.ClearedError())
      .fail(SendTurn, new CommandError({ message: "send failed" }))
      .emitted(ThreadComposerEvents.Failed({ message: "send failed" }))
      .expect(messageBox).toHaveValue("Keep on failure")
  }).pipe(Effect.scoped, Effect.runSync)
})

test("ThreadPanel binds composer and approvals, routes failed/cleared error events, and renders ThreadTimeline", () => {
  const thread = makeThread({
    status: "running",
    activeTurnId: "turn-1",
    items: [userMessage("Inspect workspace")],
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
      items: thread.items,
      provider: thread.provider,
      cwd: thread.cwd,
      pendingApprovalsCount: 2,
    })
    expect(childProps(s, ThreadComposerNoDeps, "composer")).toEqual({
      threadId: "t1",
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
      .click(HtmlLocator.role("button", { name: "Dismiss error" }))
      .expect(HtmlLocator.role("alert")).toBeAbsent()
  }).pipe(Effect.scoped, Effect.runSync)
})

test("ThreadComposer supports interrupt with no session controls", () => {
  Effect.gen(function*() {
    const s = yield* HtmlScene.make(ThreadComposerNoDeps, {
      threadId: "t1",
      provider: "claude",
      status: "running",
      model: "default",
      effort: "high",
      connected: true,
    })
    s.click(HtmlLocator.role("button", { name: "Interrupt" }))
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
    const denyInput = HtmlLocator.label("Deny reason for Bash")
    denyScene.type(denyInput, "Too risky")
      .click(HtmlLocator.role("button", { name: "Deny" }))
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
    allowScene.click(HtmlLocator.role("button", { name: "Allow" }))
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

test("ThreadTimeline shows empty state and scrolls to bottom when items or pending approvals increase", () => {
  Effect.gen(function*() {
    const s = yield* HtmlScene.make(ThreadTimeline, {
      items: [],
      provider: "claude",
      cwd: "/repo",
      pendingApprovalsCount: 0,
    })
    s.expect(Locator.text("Send a message below to start working")).toExist()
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
    thinkingScene.expect(Locator.text("Thinking")).toExist()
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

test("ThreadComposer switches model via composer select without Permission mode", () => {
  Effect.gen(function*() {
    const claudeCatalog = sampleProviderCatalog.find((p) => p.provider === "claude")!
    const s = yield* HtmlScene.make(ThreadComposerNoDeps, {
      threadId: "t1",
      provider: "claude",
      status: "idle",
      model: "claude-opus-5-5",
      effort: "high",
      connected: true,
      agentSettings: defaultSettings.agents.claude,
      providerCatalog: claudeCatalog,
    })
    const modelSelect = HtmlLocator.role("combobox", { name: "Model" })

    s.expect(HtmlLocator.role("combobox", { name: "Permission mode" })).toBeAbsent()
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
    worktrees: new Map([["/tmp/wt/repo-one/feat", makeWorktree("/tmp/wt/repo-one/feat", "/tmp/repo-one", "feat", 3)]]),
    threads: new Map([
      ["t1", makeThread({ threadId: "t1", cwd: "/tmp/wt/repo-one/feat", createdSeq: 4, items: [userMessage("Work on feat")] })],
      ["t2", makeThread({ threadId: "t2", cwd: "/tmp/repo-two", createdSeq: 5, items: [userMessage("Work on repo-two")] })],
    ]),
  })

  const AppTest = AppNoDeps.pipe(
    Component.provide(
      Layer.mergeAll(
        LiveWorkspace.toLayer(() => Stream.concat(Stream.succeed(fakeWorkspace), Stream.never)),
        ProviderModels.toLayer(() => Effect.succeed({ providers: sampleProviderCatalog })),
        AddProject.toLayer(({ cwd }) => Effect.succeed({ cwd, seq: 10 })),
        RemoveProject.toLayer(({ cwd }) => Effect.succeed({ cwd })),
        CreateWorktree.toLayer(() => Effect.die("unused")),
        RemoveWorktree.toLayer(() => Effect.die("unused")),
        ConfirmRemoveWorktree.toLayer(() => Effect.succeed(false)),
        PickDirectory.toLayer(() => Effect.succeed(null)),
        unusedGitLayers,
        unusedTerminalLayers,
      ),
    ),
  )

  const PlatformTest = Layer.mergeAll(
    DesktopBridge.layer({ serverUrl: "http://127.0.0.1:4100", defaultCwd: "/tmp" }),
    Layer.succeed(
      HttpClient.HttpClient,
      HttpClient.make((req) => Effect.succeed(HttpClientResponse.fromWeb(req, new Response("", { status: 204 })))),
    ),
  ).pipe(Layer.provideMerge(TestHost.layer()))

  await Effect.gen(function*() {
    const play = yield* HtmlPlay.make(AppTest, {})
    const messageBox = HtmlLocator.role("textbox", { name: "Message" })
    const history = HtmlLocator.role("button", { name: "Thread history" })

    // repo-two has the most recent thread, so its folder opens first, on a new-thread composer
    yield* play.expect(HtmlLocator.role("heading", { name: "repo-two · trunk" })).toExist()
    yield* play.type(messageBox, "Composer draft in repo-two")

    // Open the feat worktree's thread from its history and type a draft into it
    yield* play.click(HtmlLocator.role("button", { name: /^feat/ }))
    yield* play.expect(messageBox).toHaveValue("")
    yield* play.click(history)
    yield* play.click(HtmlLocator.role("menuitem", { name: /Work on feat/ }))
    yield* play.expect(HtmlLocator.role("tab", { name: /Work on feat/ })).toHaveAttribute("aria-selected", "true")
    yield* play.type(messageBox, "Reply draft in feat")

    // Back to repo-two: its composer draft is intact
    yield* play.click(HtmlLocator.role("button", { name: /^trunk/ }))
    yield* play.expect(messageBox).toHaveValue("Composer draft in repo-two")

    // And feat still has its thread tab and reply draft
    yield* play.click(HtmlLocator.role("button", { name: /^feat/ }))
    yield* play.expect(HtmlLocator.role("tab", { name: /Work on feat/ })).toHaveAttribute("aria-selected", "true")
    yield* play.expect(messageBox).toHaveValue("Reply draft in feat")
  }).pipe(Effect.scoped, Effect.provide(PlatformTest), Effect.runPromise)
})

test("App submits NewThreadPanel through AdeClient POST /threads with initialMessage", async () => {
  const requests: Array<{ method: string; url: string; body: unknown }> = []
  const fakeWorkspace = makeWorkspace({
    lastSeq: 1,
    projects: new Map([["/tmp/my-app", makeProject("/tmp/my-app", { addedSeq: 1 })]]),
  })

  const AppTest = AppNoDeps.pipe(
    Component.provide(
      Layer.mergeAll(
        LiveWorkspace.toLayer(() => Stream.concat(Stream.succeed(fakeWorkspace), Stream.never)),
        ProviderModels.toLayer(() => Effect.succeed({ providers: sampleProviderCatalog })),
        AddProject.toLayer(({ cwd }) => Effect.succeed({ cwd, seq: 1 })),
        RemoveProject.toLayer(({ cwd }) => Effect.succeed({ cwd })),
        CreateWorktree.toLayer(() => Effect.die("unused")),
        RemoveWorktree.toLayer(() => Effect.die("unused")),
        ConfirmRemoveWorktree.toLayer(() => Effect.succeed(false)),
        PickDirectory.toLayer(() => Effect.succeed(null)),
        unusedGitLayers,
        unusedTerminalLayers,
      ),
    ),
  )

  const PlatformTest = Layer.mergeAll(
    DesktopBridge.layer({ serverUrl: "http://127.0.0.1:4100", defaultCwd: "/tmp" }),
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
    const messageBox = HtmlLocator.role("textbox", { name: "Message" })
    const sendBtn = HtmlLocator.role("button", { name: "Send" })

    yield* play.expect(HtmlLocator.role("heading", { name: "Start a new thread" })).toExist()
    yield* play.click(modelSelect)
    yield* play.click(HtmlLocator.role("option", { name: "Sonnet 5.5" }))
    yield* play.expect(modelSelect).toHaveText(showing("Sonnet 5.5"))
    yield* play.type(messageBox, "Build sidebar")
    yield* play.click(sendBtn)
    yield* play.expect(HtmlLocator.role("heading", { name: "Starting thread…" })).toExist()

    expect(requests).toEqual([
      {
        method: "POST",
        url: "http://127.0.0.1:4100/threads",
        body: {
          provider: "claude",
          cwd: "/tmp/my-app",
          model: "sonnet",
          initialMessage: "Build sidebar",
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
    items: [
      {
        _tag: "AssistantMessage",
        id: "seq-2",
        turnId: "turn-1",
        text: "Hello from Antigravity",
        streaming: false,
        parentToolUseId: null,
        at: "2026-12-13T10:00:02.000Z",
      },
    ],
  })

  Effect.gen(function*() {
    const composerScene = yield* HtmlScene.make(ThreadComposerNoDeps, {
      threadId: thread.threadId,
      provider: "antigravity",
      status: "idle",
      model: "gemini-4-neon",
      effort: "high",
      connected: true,
      agentSettings: defaultSettings.agents.antigravity,
      providerCatalog: antigravityCatalog,
    })
    const modelSelect = HtmlLocator.role("combobox", { name: "Model" })
    const messageBox = HtmlLocator.role("textbox", { name: "Message" })

    composerScene.expect(modelSelect).toExist()
    expect(selectValues(composerScene, "model", "Model")).toEqual([
      "gemini-4-neon",
      "gemini-4-carbon",
      "gemini-pro-orchestrator-neon",
      "claude-opus-5-5",
    ])
    expect(selectValues(composerScene, "effort", "Effort")).toEqual(["low", "medium", "high", "xhigh"])
    expect(selectedValue(composerScene, "effort", "Effort")).toBe("high")
    composerScene.expect(HtmlLocator.role("combobox", { name: "Permission mode" })).toBeAbsent()
      .expect(messageBox).toHaveAttribute(
        "placeholder",
        "Ask Antigravity to inspect, edit, or run commands… (Enter to send, Shift+Enter for newline)",
      )

    const panelScene = yield* HtmlScene.make(ThreadPanelNoDeps, {
      thread,
      connected: true,
      agentSettings: defaultSettings.agents.antigravity,
      providerCatalog: antigravityCatalog,
    })
    panelScene.expect(Locator.testId("thread-provider")).toHaveText("Antigravity")

    const itemScene = yield* HtmlScene.make(TimelineItemView, {
      item: thread.items[0]!,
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
  const archivedThread = makeThread({ items: [userMessage("Old work")] })
  Effect.gen(function*() {
    const s = yield* HtmlScene.make(ThreadPanelNoDeps, {
      thread: archivedThread,
      connected: true,
      archived: true,
    })
    s.expect(HtmlLocator.role("note")).toHaveText(/worktree was deleted/)
    expect(hasChild(s, ThreadComposerNoDeps, "composer")).toBe(false)
    expect(childProps(s, ThreadTimeline)?.items).toEqual(archivedThread.items)
  }).pipe(Effect.scoped, Effect.runSync)
})

test("WorktreeGitBadgeNoDeps renders clean vs dirty change count and upstream ahead/behind", () => {
  const clean = makeGitStatus("/Users/me/ade")
  const dirty = makeGitStatus("/Users/me/ade", {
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
    const sidebar = yield* HtmlScene.make(WorktreeGitBadgeNoDeps, {
      path: "/Users/me/ade",
      connected: true,
      variant: "sidebar",
    })
    sidebar.loaded("status", clean)
      .expect(Locator.testId("git-changes-badge")).toBeAbsent()
      .expect(Locator.testId("git-ahead-behind")).toBeAbsent()
      .loaded("status", dirty)
      .expect(Locator.testId("git-changes-badge")).toHaveText("2")
      .expect(Locator.testId("git-ahead-behind")).toHaveText("↑2 ↓1")

    const tabAction = yield* HtmlScene.make(WorktreeGitBadgeNoDeps, {
      path: "/Users/me/ade",
      connected: true,
      variant: "tabAction",
    })
    tabAction.loaded("status", clean)
      .expect(Locator.testId("tab-git-changes-badge")).toBeAbsent()
      .loaded("status", dirty)
      .expect(Locator.testId("tab-git-changes-badge")).toHaveText("2")
      .loaded(
        "status",
        makeGitStatus("/Users/me/ade", {
          files: dirty.files,
          totalFiles: 750,
          filesTruncated: true,
        }),
      )
      .expect(Locator.testId("tab-git-changes-badge")).toHaveText("750")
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
      files,
      selectedFile: "src/staged.ts",
      selectedScope: "staged",
    })
    s.expect(Locator.text("Staged")).toExist()
      .expect(Locator.text("Changes")).toExist()
      .expect(HtmlLocator.role("button", { name: /staged\.ts/ })).toHaveAttribute("aria-current", "true")
      .click(HtmlLocator.role("button", { name: /notes\.md/ }))
      .emitted(DiffFileListEvents.SelectedFile({ file: "docs/notes.md", scope: "untracked" }))

    const filterBox = HtmlLocator.role("searchbox", { name: "Filter changed files" })
    s.type(filterBox, "notes")
      .expect(HtmlLocator.role("button", { name: /notes\.md/ })).toExist()
      .expect(HtmlLocator.role("button", { name: /staged\.ts/ })).toBeAbsent()
      .type(filterBox, "nonexistent")
      .expect(Locator.text("No matching files")).toExist()
  }).pipe(Effect.scoped, Effect.runSync)
})

test("DiffBodyView renders parsed diff lines with CSS class, binary state, and zero-hunk headers", () => {
  Effect.gen(function*() {
    const s = yield* HtmlScene.make(DiffBodyView, {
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
        patch: "Binary files a/assets/logo.png and b/assets/logo.png differ\n",
        binary: true,
      })
      .expect(HtmlLocator.role("heading", { name: "Binary file changed" })).toExist()
      .props({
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
      title: "ade · feat",
      connected: true,
      active: true,
    })

    // Initial loading, then clean state
    s.keepPending("status")
      .expect(Locator.text("Loading git status…")).toExist()
      .loaded("status", clean)
      .expect(HtmlLocator.role("heading", { name: "Working tree is clean" })).toExist()
      .expect(Locator.text("3 commits ahead of main with no uncommitted changes.")).toExist()

    // Error state
    s.loadFailed("status", new CommandError({ message: "git failed" }))
      .expect(HtmlLocator.role("alert")).toHaveText(/git failed/)
      .click(HtmlLocator.role("button", { name: "Retry" }))
      .expectExact(RefreshWorktreeGit)
    expect(s.pending[0]?.command.args).toEqual({ path: wtPath })
    s.resolve(RefreshWorktreeGit, Component.noop)

    // Dirty state: auto-selects first staged file, binds DiffFileList, and passes patch to DiffBodyView
    s.loaded("status", dirty)
      .keepPending("diff")
      .expect(Locator.text("Loading diff…")).toExist()
      .expectBound({ fileList: { key: "file-list" } })
    expect(childProps(s, DiffFileList, "file-list")).toEqual({
      files: dirty.files,
      selectedFile: "src/staged.ts",
      selectedScope: "staged",
    })
    s.loaded("diff", stagedDiff)
      .expect(Locator.text("Diff truncated to 256 KB. Open the file in an editor to inspect the full change.")).toExist()
    expect(childProps(s, DiffBodyView)).toEqual({ patch: stagedDiff.patch, binary: false })

    // Switch to untracked file and test Copy path (success + error)
    s.childEmit(DiffFileList, "file-list", DiffFileListEvents.SelectedFile({ file: "docs/notes.md", scope: "untracked" }))
      .keepPending("diff")
    expect(childProps(s, DiffFileList, "file-list")?.selectedFile).toBe("docs/notes.md")
    s.loaded("diff", notesDiff)
    expect(childProps(s, DiffBodyView)).toEqual({ patch: notesDiff.patch, binary: false })
    s.click(HtmlLocator.role("button", { name: "Copy file path" }))
      .expectExact(CopyText)
    expect(s.pending[0]?.command.args).toEqual({ text: "docs/notes.md" })
    s.resolve(CopyText, { text: "docs/notes.md" })
      .expectExact(ShowToast)
    expect(s.pending[0]?.command.args).toEqual({ id: "copied-path", title: "Copied path", description: "docs/notes.md" })
    s.resolve(ShowToast, Component.noop)

    s.click(HtmlLocator.role("button", { name: "Copy file path" }))
      .fail(CopyText, new CommandError({ message: "Clipboard unavailable" }))
      .expect(HtmlLocator.role("alert")).toHaveText("Clipboard unavailable")

    // Switch to binary file
    s.childEmit(DiffFileList, "file-list", DiffFileListEvents.SelectedFile({ file: "assets/logo.png", scope: "unstaged" }))
      .loaded("diff", binDiff)
    expect(childProps(s, DiffBodyView)).toEqual({ patch: binDiff.patch, binary: true })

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
        Locator.text("Showing first 3 of 750 changed files. Check .gitignore or open the worktree in an editor."),
      )
      .toExist()
      .expect(Locator.text("750 files")).toExist()
  }).pipe(Effect.scoped, Effect.runSync)
})

test("App opens, refocuses, and closes the Diff tab and triggers external editor, terminal, and copy path actions", () => {
  const repoPath = "/Users/me/ade"
  const wtPath = "/Users/me/wt/feat"
  const featView = `worktree:${wtPath}`
  const workspace = makeWorkspace({
    lastSeq: 2,
    projects: new Map([[repoPath, makeProject(repoPath, { addedSeq: 1 })]]),
    worktrees: new Map([[wtPath, makeWorktree(wtPath, repoPath, "feat", 2)]]),
    threads: new Map([
      ["t1", makeThread({ threadId: "t1", cwd: wtPath, createdSeq: 2, items: [userMessage("Check git diff")] })],
    ]),
  })

  Effect.gen(function*() {
    const s = yield* HtmlScene.make(AppNoDeps, {})

    s.loaded("workspace", workspace)
      .loaded("providerModels", { providers: sampleProviderCatalog })
      .expectBound({ newThreads: [`auto:${wtPath}`] })
    expect(childProps(s, SidebarNoDeps)?.activePath).toBe(wtPath)

    s.childEmit(WorktreeViewNoDeps, featView, WorktreeViewEvents.ClickedOpenDiff())
      .expectBound({ newThreads: [`auto:${wtPath}`], diffs: [wtPath] })
    expect(childProps(s, WorktreeViewNoDeps, featView)?.activeKey).toBe(DIFF_TAB_KEY)

    // Switching to New thread tab and clicking Changes again focuses existing Diff tab without duplicating
    s.childEmit(WorktreeViewNoDeps, featView, WorktreeViewEvents.SelectedTab({ key: `auto:${wtPath}` }))
    expect(childProps(s, WorktreeViewNoDeps, featView)?.activeKey).toBe(`auto:${wtPath}`)
    s.childEmit(WorktreeViewNoDeps, featView, WorktreeViewEvents.ClickedOpenDiff())
    expect(childProps(s, WorktreeViewNoDeps, featView)?.activeKey).toBe(DIFF_TAB_KEY)
    expect(childProps(s, WorktreeViewNoDeps, featView)?.tabs).toHaveLength(2)

    // External actions
    s.childEmit(WorktreeViewNoDeps, featView, WorktreeViewEvents.ClickedOpenInEditor({ path: wtPath }))
      .expectExact(OpenInEditor)
    expect(s.pending[0]?.command.args).toEqual({ path: wtPath })
    s.resolve(OpenInEditor, { path: wtPath })

    s.childEmit(WorktreeViewNoDeps, featView, WorktreeViewEvents.ClickedOpenInEditor({ path: wtPath }))
      .fail(OpenInEditor, new CommandError({ message: "Editor failed to launch" }))
    expect(childProps(s, SidebarNoDeps)?.error).toMatch(/Editor failed to launch/)
    s.childEmit(SidebarNoDeps, SidebarEvents.DismissedError())
    expect(childProps(s, SidebarNoDeps)?.error).toBeNull()

    s.childEmit(WorktreeViewNoDeps, featView, WorktreeViewEvents.ClickedOpenInTerminal({ path: wtPath }))
      .expectExact(OpenInTerminal)
    expect(s.pending[0]?.command.args).toEqual({ path: wtPath })
    s.resolve(OpenInTerminal, { path: wtPath })

    s.childEmit(WorktreeViewNoDeps, featView, WorktreeViewEvents.ClickedCopyWorktreePath({ path: wtPath }))
      .expectExact(CopyText)
    expect(s.pending[0]?.command.args).toEqual({ text: wtPath })
    s.resolve(CopyText, { text: wtPath })
      .expectExact(ShowToast)
    expect(s.pending[0]?.command.args).toEqual({ id: "copied-path", title: "Copied path", description: wtPath })
    s.resolve(ShowToast, Component.noop)

    // Closing Diff tab unbinds GitDiffPanel
    s.childEmit(WorktreeViewNoDeps, featView, WorktreeViewEvents.ClosedTab({ key: DIFF_TAB_KEY }))
      .expectBound({ newThreads: [`auto:${wtPath}`] })
    expect(childProps(s, WorktreeViewNoDeps, featView)?.tabs).toHaveLength(1)

    // Window focus refreshes watched git queries
    s.fireWindow("focus")
      .expectExact(RefreshAllWorktreeGit)
      .resolve(RefreshAllWorktreeGit, Component.noop)
    expect(DIFF_TAB_KEY).toBe("diff")
  }).pipe(Effect.scoped, Effect.runSync)
})

test("App Play integrates AdeClient /git/status sidebar badges and /git/diff view", async () => {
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
        LiveWorkspace.toLayer(() => Stream.concat(Stream.succeed(fakeWorkspace), Stream.never)),
        ProviderModels.toLayer(() => Effect.succeed({ providers: sampleProviderCatalog })),
        WorktreeGitStatus.layer.pipe(Layer.provide(AdeClient.layer)),
        WorktreeGitDiff.layer.pipe(Layer.provide(AdeClient.layer)),
        RefreshWorktreeGit.layer,
        RefreshAllWorktreeGit.layer,
        AddProject.toLayer(({ cwd }) => Effect.succeed({ cwd, seq: 1 })),
        RemoveProject.toLayer(({ cwd }) => Effect.succeed({ cwd })),
        CreateWorktree.toLayer(() => Effect.die("unused")),
        RemoveWorktree.toLayer(() => Effect.die("unused")),
        ConfirmRemoveWorktree.toLayer(() => Effect.succeed(false)),
        PickDirectory.toLayer(() => Effect.succeed(null)),
        OpenInEditor.toLayer(({ path }) => Effect.succeed({ path })),
        OpenInTerminal.toLayer(({ path }) => Effect.succeed({ path })),
        CopyText.toLayer(({ text }) => Effect.succeed({ text })),
        unusedTerminalLayers,
      ),
    ),
  )

  const PlatformTest = Layer.mergeAll(
    DesktopBridge.layer({ serverUrl: "http://127.0.0.1:4100", defaultCwd: "/tmp" }),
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
    yield* play.expect(Locator.testId("tab-git-changes-badge")).toHaveText("1")

    yield* play.click(HtmlLocator.role("button", { name: /Git changes/ }))
    yield* play.expect(HtmlLocator.role("tab", { name: /Changes/ })).toHaveAttribute("aria-selected", "true")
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
      file_path: "/Users/me/ade/src/app.ts",
      old_string: "const count = 1",
      new_string: "const count = 2\nconst ready = true",
      replace_all: true,
    }),
    status: "completed",
    output: "Updated /Users/me/ade/src/app.ts",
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
      file_path: "/Users/me/ade/src/config.ts",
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
    const editItemScene = yield* HtmlScene.make(TimelineItemView, {
      item: editItem,
      provider: "claude",
      cwd: "/Users/me/ade",
    })
    editItemScene.expect(Locator.testId("tool-summary-preview")).toHaveText("src/app.ts")
      .expect(Locator.testId("badge-subagent")).toHaveText("subagent")
      .expect(Locator.testId("tool-edit-diff")).toHaveAttribute("class", /\S/)
      .expect(Locator.text("src/app.ts")).toExist()
      .expect(Locator.text("replace all")).toExist()
      .expect(Locator.text("const ready = true")).toExist()
      .expect(Locator.text("Raw JSON")).toExist()

    const bashItemScene = yield* HtmlScene.make(TimelineItemView, {
      item: bashItem,
      provider: "claude",
      cwd: "/Users/me/ade",
    })
    bashItemScene.expect(Locator.testId("tool-summary-preview")).toHaveText("$ bun test")
      .expect(Locator.testId("tool-bash-command")).toHaveAttribute("class", /\S/)
      .expect(Locator.text("Run desktop tests")).toExist()
      .expect(Locator.text("no sandbox")).toExist()
      .expect(Locator.text("Raw JSON")).toExist()

    const editApprovalScene = yield* HtmlScene.make(ApprovalCardNoDeps, {
      threadId: "t1",
      cwd: "/Users/me/ade",
      approval: editApproval,
      connected: true,
    })
    editApprovalScene.expect(Locator.testId("tool-edit-diff")).toExist()
      .expect(Locator.text("src/config.ts")).toExist()
      .expect(Locator.text("export const debug = true")).toExist()
      .expect(Locator.text("Raw JSON")).toExist()
      .expect(HtmlLocator.role("button", { name: "Allow" })).toExist()
      .expect(HtmlLocator.role("button", { name: "Deny" })).toExist()
      .expect(HtmlLocator.label("Deny reason for Edit")).toExist()

    const bashApprovalScene = yield* HtmlScene.make(ApprovalCardNoDeps, {
      threadId: "t1",
      cwd: "/Users/me/ade",
      approval: bashApproval,
      connected: true,
    })
    bashApprovalScene.expect(Locator.testId("tool-bash-command")).toExist()
      .expect(Locator.text("Clean build output")).toExist()
      .expect(Locator.text("rm -rf dist")).toExist()
      .expect(Locator.text("no sandbox")).toExist()
      .expect(Locator.text("Raw JSON")).toExist()
      .expect(HtmlLocator.role("button", { name: "Allow" })).toExist()
      .expect(HtmlLocator.role("button", { name: "Deny" })).toExist()
      .expect(HtmlLocator.label("Deny reason for Bash")).toExist()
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
        Path: "/Users/me/ade/a.ts",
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
        Path: "/Users/me/ade/new.ts",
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
      inputJson: JSON.stringify({ Path: "/Users/me/ade/b.ts", StartLine: 10, EndLine: 20 }),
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
      inputJson: JSON.stringify({ pattern: "ThreadPanel", path: "/Users/me/ade/apps", glob: "*.ts" }),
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
      inputJson: JSON.stringify({ pattern: "**/*.test.ts", path: "/Users/me/ade/apps" }),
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
    const runCmd = yield* HtmlScene.make(TimelineItemView, { item: items[0], provider: "claude", cwd: "/Users/me/ade" })
    runCmd.expect(Locator.testId("tool-bash-command")).toExist()
      .expect(Locator.text("Check git status")).toExist()

    const editMulti = yield* HtmlScene.make(TimelineItemView, { item: items[1], provider: "claude", cwd: "/Users/me/ade" })
    editMulti.expect(Locator.testId("tool-edit-diff")).toExist()
      .expect(Locator.text("Edit 1 of 2")).toExist()
      .expect(Locator.text("Edit 2 of 2")).toExist()

    const writePreview = yield* HtmlScene.make(TimelineItemView, { item: items[2], provider: "claude", cwd: "/Users/me/ade" })
    writePreview.expect(Locator.testId("tool-write-preview")).toExist()
      .expect(Locator.text("overwrite")).toExist()
      .expect(Locator.text("export const n = 1")).toExist()

    const readRef = yield* HtmlScene.make(TimelineItemView, { item: items[3], provider: "claude", cwd: "/Users/me/ade" })
    readRef.expect(Locator.testId("tool-read-ref")).toExist()
      .expect(Locator.text("L10-20")).toExist()

    const grepCard = yield* HtmlScene.make(TimelineItemView, { item: items[4], provider: "claude", cwd: "/Users/me/ade" })
    grepCard.expect(Locator.testId("tool-grep")).toExist()
      .expect(Locator.text("glob: *.ts")).toExist()

    const globCard = yield* HtmlScene.make(TimelineItemView, { item: items[5], provider: "claude", cwd: "/Users/me/ade" })
    globCard.expect(Locator.testId("tool-glob")).toExist()
      .expect(Locator.text("**/*.test.ts")).toExist()

    const todoCard = yield* HtmlScene.make(TimelineItemView, { item: items[6], provider: "claude", cwd: "/Users/me/ade" })
    todoCard.expect(Locator.testId("tool-todo-list")).toExist()
      .expect(Locator.text("Implement parser")).toExist()
      .expect(Locator.text("Run build")).toExist()

    const mcpCard = yield* HtmlScene.make(TimelineItemView, { item: items[7], provider: "claude", cwd: "/Users/me/ade" })
    mcpCard.expect(Locator.text('{"command":"not-a-bash-card"}')).toExist()

    const invalidCard = yield* HtmlScene.make(TimelineItemView, { item: items[8], provider: "claude", cwd: "/Users/me/ade" })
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
      { id: "allow_once", label: "Allow once", kind: "allow_once" },
      {
        id: "allow_always",
        label: "Allow for session",
        kind: "allow_always",
        description: "Bash(git:*)",
      },
      { id: "deny", label: "Deny", kind: "reject_once" },
    ],
    at: "2026-12-13T10:00:01.000Z",
  } as const
  const approvalTwo = {
    requestId: "req-opts-2",
    toolName: "run_command",
    inputJson: JSON.stringify({ CommandLine: "curl https://example.com" }),
    reason: null,
    options: [
      { id: "acp-allow", label: "Allow once", kind: "allow_once" },
      { id: "acp-reject-always", label: "Reject always", kind: "reject_always" },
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

    s1.expect(Locator.testId("approval-option-hints")).toHaveText(/Allow for session: Bash\(git:\*\)/)
      .expect(HtmlLocator.role("button", { name: "Allow once" })).toExist()
      .click(HtmlLocator.role("button", { name: "Allow for session" }))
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

    s2.type(HtmlLocator.label("Deny reason for run_command"), "Block external curl")
      .click(HtmlLocator.role("button", { name: "Reject always" }))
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
    const timelineItemScene = yield* HtmlScene.make(TimelineItemView, {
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
    const submitBtn = HtmlLocator.role("button", { name: "Submit answers" })
    s.expect(card).toExist()
      .expect(Locator.text("Questions (2)")).toExist()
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
    const customInput = HtmlLocator.label("Other answer for Which state store?")
    s.type(customInput, "Custom SQLite")
      .expect(nth(HtmlLocator.role("radio", { name: "Other" }).pipe(Locator.inside(card)), 0)).toBeChecked()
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

    s.type(HtmlLocator.label("Deny reason for AskUserQuestion"), "Skip questions")
      .click(HtmlLocator.role("button", { name: "Decline" }))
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

test("App toggles bottom terminal drawer via WorktreeView events and shortcuts without adding a tab", () => {
  const repoPath = "/Users/me/ade"
  const wtPath = "/Users/me/wt/feat"
  const featView = `worktree:${wtPath}`
  const workspace = makeWorkspace({
    lastSeq: 2,
    projects: new Map([[repoPath, makeProject(repoPath)]]),
    worktrees: new Map([[wtPath, makeWorktree(wtPath, repoPath, "feat")]]),
    threads: new Map([["t1", makeThread({ cwd: wtPath })]]),
  })

  Effect.gen(function*() {
    const s = yield* HtmlScene.make(AppNoDeps, {})

    s.loaded("workspace", workspace)
      .loaded("providerModels", { providers: sampleProviderCatalog })
    expect(childProps(s, WorktreeViewNoDeps, featView)?.terminalOpen).toBe(false)
    expect(hasChild(s, TerminalPanelNoDeps, `terminal:${wtPath}`)).toBe(false)

    s.childEmit(WorktreeViewNoDeps, featView, WorktreeViewEvents.ToggledTerminal())
    expect(childProps(s, WorktreeViewNoDeps, featView)?.terminalOpen).toBe(true)
    expect(childProps(s, WorktreeViewNoDeps, featView)?.tabs).toHaveLength(1)
    expect(hasChild(s, TerminalPanelNoDeps, `terminal:${wtPath}`)).toBe(true)

    // Child emits resize, selected terminal, and close events for the current worktree
    s.childEmit(TerminalPanelNoDeps, `terminal:${wtPath}`, TerminalPanelEvents.Resized({ height: 360 }))
      .childEmit(
        TerminalPanelNoDeps,
        `terminal:${wtPath}`,
        TerminalPanelEvents.SelectedTerminal({ terminalId: "term-1" }),
      )
      .childEmit(TerminalPanelNoDeps, `terminal:${wtPath}`, TerminalPanelEvents.Closed())
    expect(childProps(s, WorktreeViewNoDeps, featView)?.terminalOpen).toBe(false)

    // Ctrl+` and Cmd+J toggle the drawer even while typing inside an editable field
    s.fireDocument("keydown", { key: "`", ctrl: true })
      .expectDefaultPrevented()
    expect(childProps(s, WorktreeViewNoDeps, featView)?.terminalOpen).toBe(true)
    s.fireDocument("keydown", { key: "j", meta: true, editable: true })
      .expectDefaultPrevented()
    expect(childProps(s, WorktreeViewNoDeps, featView)?.terminalOpen).toBe(false)

    // Clicking the button opens and closes cleanly
    s.childEmit(WorktreeViewNoDeps, featView, WorktreeViewEvents.ToggledTerminal())
    expect(childProps(s, WorktreeViewNoDeps, featView)?.terminalOpen).toBe(true)
    s.childEmit(WorktreeViewNoDeps, featView, WorktreeViewEvents.ToggledTerminal())
    expect(childProps(s, WorktreeViewNoDeps, featView)?.terminalOpen).toBe(false)

    // External terminal launcher remains intact
    s.childEmit(WorktreeViewNoDeps, featView, WorktreeViewEvents.ClickedOpenInTerminal({ path: wtPath }))
      .expectExact(OpenInTerminal)
    expect(s.pending[0]?.command.args).toEqual({ path: wtPath })
    s.resolve(OpenInTerminal, { path: wtPath })
  }).pipe(Effect.scoped, Effect.runSync)
})

test("App switches terminal drawer cwd across worktrees and hides drawer while viewing Settings", () => {
  const repoPath = "/Users/me/ade"
  const wtPath = "/Users/me/wt/feat"
  const featView = `worktree:${wtPath}`
  const rootView = `worktree:${repoPath}`
  const workspace = makeWorkspace({
    lastSeq: 2,
    projects: new Map([[repoPath, makeProject(repoPath)]]),
    worktrees: new Map([[wtPath, makeWorktree(wtPath, repoPath, "feat")]]),
    threads: new Map([["t1", makeThread({ cwd: wtPath })]]),
  })

  Effect.gen(function*() {
    const s = yield* HtmlScene.make(AppNoDeps, {})

    s.loaded("workspace", workspace)
      .loaded("providerModels", { providers: sampleProviderCatalog })
      .childEmit(WorktreeViewNoDeps, featView, WorktreeViewEvents.ToggledTerminal())
    expect(childProps(s, WorktreeViewNoDeps, featView)?.terminalOpen).toBe(true)
    s.childEmit(
      TerminalPanelNoDeps,
      `terminal:${wtPath}`,
      TerminalPanelEvents.SelectedTerminal({ terminalId: "term-feat" }),
    )

    // Switch to project root worktree -> terminal drawer switches to terminal:/Users/me/ade
    s.childEmit(SidebarNoDeps, SidebarEvents.SelectedWorktree({ path: repoPath }))
    expect(childProps(s, WorktreeViewNoDeps, rootView)?.terminalOpen).toBe(true)
    expect(hasChild(s, TerminalPanelNoDeps, `terminal:${repoPath}`)).toBe(true)
    s.childEmit(
      TerminalPanelNoDeps,
      `terminal:${repoPath}`,
      TerminalPanelEvents.SelectedTerminal({ terminalId: "term-main" }),
    )

    // Opening Settings hides the drawer; closing Settings restores it
    s.childEmit(SidebarNoDeps, SidebarEvents.ClickedSettings())
    expect(hasChild(s, WorktreeViewNoDeps, rootView)).toBe(false)
    expect(hasChild(s, TerminalPanelNoDeps, `terminal:${repoPath}`)).toBe(false)
    s.childEmit(SettingsPanel, SettingsPanelEvents.Closed())
    expect(childProps(s, WorktreeViewNoDeps, rootView)?.terminalOpen).toBe(true)
    expect(hasChild(s, TerminalPanelNoDeps, `terminal:${repoPath}`)).toBe(true)
    s.childEmit(TerminalPanelNoDeps, `terminal:${repoPath}`, TerminalPanelEvents.Closed())
    expect(childProps(s, WorktreeViewNoDeps, rootView)?.terminalOpen).toBe(false)
  }).pipe(Effect.scoped, Effect.runSync)
})

test("TerminalPanel auto-spawns when empty, handles mount events, Clear, Resize, Reconnect, and Restart", () => {
  const t1 = makeTerminalInfo("term-1")
  const t2 = makeTerminalInfo("term-2")

  Effect.gen(function*() {
    const s = yield* HtmlScene.make(TerminalPanelNoDeps, {
      cwd: "/tmp/repo",
      title: "repo · main",
      connected: true,
      height: 280,
      preferredTerminalId: null,
    })

    s.expectMount(AttachTerminalResize({ minHeight: MIN_TERMINAL_HEIGHT, maxHeight: MAX_TERMINAL_HEIGHT }))
      .loaded("terminals", [])
      .expectExact(CreateTerminal)
      .resolve(CreateTerminal, t1)
      .emitted(TerminalPanelEvents.SelectedTerminal({ terminalId: "term-1" }))
      .loaded("terminals", [t1])
      .expectMount(AttachTerminal({ terminalId: "term-1", clearNonce: 0 }))
      .mounted(AttachTerminal, { _tag: "Connected" })
      .expect(Locator.text("running")).toExist()

    // Clear bumps clearNonce without reconnecting
    s.click(HtmlLocator.role("button", { name: "Clear terminal" }))
      .expectMount(AttachTerminal({ terminalId: "term-1", clearNonce: 1 }))

    // Dragging the resize handle emits Resized
    s.mounted(AttachTerminalResize, 340)
      .emitted(TerminalPanelEvents.Resized({ height: 340 }))

    // Disconnecting shows Reconnect button and remounts on click
    s.mounted(AttachTerminal, { _tag: "Disconnected" })
      .expect(Locator.text("disconnected")).toExist()
      .click(HtmlLocator.role("button", { name: "Reconnect" }))
      .expectMount(AttachTerminal({ terminalId: "term-1", clearNonce: 1 }))
      .expect(Locator.text("connecting")).toExist()

    // Exited shows exit code + Restart, which closes exited session and creates a new one
    s.mounted(AttachTerminal, { _tag: "Exited", exitCode: 130 })
      .expectExact(RefreshWorktreeTerminals)
      .resolve(RefreshWorktreeTerminals, Component.noop)
      .expect(Locator.text("exited (130)")).toExist()
      .click(HtmlLocator.role("button", { name: "Restart" }))
      .expectExact(CloseTerminal)
      .resolve(CloseTerminal, { terminalId: "term-1" })
      .expectExact(CreateTerminal)
      .resolve(CreateTerminal, t2)
      .emitted(TerminalPanelEvents.SelectedTerminal({ terminalId: "term-2" }))
      .loaded("terminals", [t2])
      .expectMount(AttachTerminal({ terminalId: "term-2", clearNonce: 1 }))
  }).pipe(Effect.scoped, Effect.runSync)
})

test("TerminalPanel supports multiple terminals, tab switching, neighbor kill, closing last without respawn, and Hide", () => {
  const t1 = makeTerminalInfo("term-1")
  const t2 = makeTerminalInfo("term-2")

  Effect.gen(function*() {
    const s = yield* HtmlScene.make(TerminalPanelNoDeps, {
      cwd: "/tmp/repo",
      title: "repo · main",
      connected: true,
      height: 280,
      preferredTerminalId: null,
    })

    // Existing terminal -> does NOT auto-spawn
    s.expectMount(AttachTerminalResize({ minHeight: MIN_TERMINAL_HEIGHT, maxHeight: MAX_TERMINAL_HEIGHT }))
      .loaded("terminals", [t1])
      .expectMount(AttachTerminal({ terminalId: "term-1", clearNonce: 0 }))
      .mounted(AttachTerminal, { _tag: "Connected" })
      .expect(Locator.text("running")).toExist()

    // The first terminal shows as the active tab before any is picked
    s.expect(HtmlLocator.role("tab", { name: "zsh" })).toHaveAttribute("aria-selected", "true")

    // '+' spawns a second terminal
    s.click(HtmlLocator.role("button", { name: "New terminal" }))
      .expectExact(CreateTerminal)
      .resolve(CreateTerminal, t2)
      .emitted(TerminalPanelEvents.SelectedTerminal({ terminalId: "term-2" }))
      .loaded("terminals", [t1, t2])
      .expectMount(AttachTerminal({ terminalId: "term-2", clearNonce: 0 }))
      .expect(HtmlLocator.role("tab", { name: "zsh 2" })).toHaveAttribute("aria-selected", "true")

    // Switch back to first tab
    s.childEmit(Tabs, selectTab("term-1"))
      .emitted(TerminalPanelEvents.SelectedTerminal({ terminalId: "term-1" }))
      .expectMount(AttachTerminal({ terminalId: "term-1", clearNonce: 0 }))

    // Hide closes drawer without calling CloseTerminal
    s.click(HtmlLocator.role("button", { name: "Hide terminal" }))
      .emitted(TerminalPanelEvents.Closed())

    // Kill first terminal -> switches to neighbor t2
    s.click(HtmlLocator.role("button", { name: "Kill terminal zsh" }))
      .expectExact(CloseTerminal)
      .resolve(CloseTerminal, { terminalId: "term-1" })
      .emitted(TerminalPanelEvents.SelectedTerminal({ terminalId: "term-2" }))
      .loaded("terminals", [t2])
      .expectMount(AttachTerminal({ terminalId: "term-2", clearNonce: 0 }))

    // Kill last terminal -> emits SelectedTerminal(null) + Closed and does NOT re-auto-spawn on empty []
    s.click(HtmlLocator.role("button", { name: "Kill terminal zsh" }))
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
        LiveWorkspace.toLayer(() => Stream.concat(Stream.succeed(fakeWorkspace), Stream.never)),
        ProviderModels.toLayer(() => Effect.succeed({ providers: sampleProviderCatalog })),
        WorktreeTerminals.layer.pipe(Layer.provide(AdeClient.layer)),
        CreateTerminal.layer.pipe(Layer.provide(AdeClient.layer)),
        CloseTerminal.layer.pipe(Layer.provide(AdeClient.layer)),
        RefreshWorktreeTerminals.layer,
        unusedGitLayers,
        AddProject.toLayer(({ cwd }) => Effect.succeed({ cwd, seq: 1 })),
        RemoveProject.toLayer(({ cwd }) => Effect.succeed({ cwd })),
        CreateWorktree.toLayer(() => Effect.die("unused")),
        RemoveWorktree.toLayer(() => Effect.die("unused")),
        ConfirmRemoveWorktree.toLayer(() => Effect.succeed(false)),
        PickDirectory.toLayer(() => Effect.succeed(null)),
      ),
    ),
  )

  const PlatformTest = Layer.mergeAll(
    DesktopBridge.layer({ serverUrl: "http://127.0.0.1:4100", defaultCwd: "/tmp" }),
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
    const toggleBtn = HtmlLocator.role("button", { name: "Toggle terminal" })

    // Open drawer -> auto-creates term-1
    yield* play.click(toggleBtn)
    yield* play.expect(toggleBtn).toHaveAttribute("aria-expanded", "true")
    yield* play.expect(HtmlLocator.role("tab", { name: "zsh" })).toHaveAttribute("aria-selected", "true")
    expect(serverTerminals.map((t) => t.terminalId)).toEqual(["term-1"])

    // Add second terminal via '+'
    yield* play.click(HtmlLocator.role("button", { name: "New terminal" }))
    yield* play.expect(HtmlLocator.role("tab", { name: "zsh 2" })).toHaveAttribute("aria-selected", "true")
    expect(serverTerminals.map((t) => t.terminalId)).toEqual(["term-1", "term-2"])

    // Hide drawer -> keeps both shells alive on server
    yield* play.click(HtmlLocator.role("button", { name: "Hide terminal" }))
    yield* play.expect(toggleBtn).toHaveAttribute("aria-expanded", "false")
    yield* play.expect(HtmlLocator.role("region", { name: "Terminal" })).toBeAbsent()
    expect(serverTerminals).toHaveLength(2)

    // Reopen drawer -> reuses existing terminals and preserves active tab term-2 without POST /terminals
    const postsBeforeReopen = requests.filter((r) => r.method === "POST").length
    yield* play.click(toggleBtn)
    yield* play.expect(HtmlLocator.role("tab", { name: "zsh 2" })).toHaveAttribute("aria-selected", "true")
    expect(requests.filter((r) => r.method === "POST").length).toBe(postsBeforeReopen)

    // Kill zsh 2 -> switches to zsh
    yield* play.click(HtmlLocator.role("button", { name: "Kill terminal zsh 2" }))
    yield* play.expect(HtmlLocator.role("tab", { name: "zsh" })).toHaveAttribute("aria-selected", "true")
    expect(serverTerminals.map((t) => t.terminalId)).toEqual(["term-1"])

    // Kill last zsh -> closes drawer automatically
    yield* play.click(HtmlLocator.role("button", { name: "Kill terminal zsh" }))
    yield* play.expect(toggleBtn).toHaveAttribute("aria-expanded", "false")
    yield* play.expect(HtmlLocator.role("tablist", { name: "Terminals" })).toBeAbsent()
    expect(serverTerminals).toEqual([])
  }).pipe(Effect.scoped, Effect.provide(PlatformTest), Effect.runPromise)
})
