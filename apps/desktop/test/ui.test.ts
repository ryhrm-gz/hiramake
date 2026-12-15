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
import { Component } from "effect/ui"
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
import { HtmlLocator, HtmlPlay, HtmlScene } from "effect/ui/html/testing"
import { Locator, TestHost } from "effect/ui/testing"
import { AdeClient } from "../src/renderer/services/AdeClient"
import { AppNoDeps } from "../src/renderer/components/app/App"
import { DIFF_TAB_KEY } from "../src/renderer/components/app/lib/tabs"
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
import { GitDiffPanelNoDeps } from "../src/renderer/components/git/GitDiffPanel"
import { RefreshAllWorktreeGit, RefreshWorktreeGit, WorktreeGitDiff, WorktreeGitStatus } from "../src/renderer/services/GitQueries"
import { LiveWorkspace } from "../src/renderer/state/LiveWorkspace"
import { NewThreadPanel, NewThreadPanelEvents, NewThreadPanelNoDeps } from "../src/renderer/components/thread/NewThreadPanel"
import { SelectMenu, SelectMenuEvents } from "../src/renderer/components/kit/SelectMenu"
import { ProviderModels, RefreshProviderModels } from "../src/renderer/services/ProviderQueries"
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
import { ThreadPanelNoDeps } from "../src/renderer/components/thread/ThreadPanel"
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
const closeMenu = MenuEvents.RequestedClose({ reason: "trigger-press" })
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
      .expect(HtmlLocator.role("status")).toHaveText("Connecting…")
      .expect(HtmlLocator.role("status")).toHaveAttribute("class", /\S/)
      .expect(HtmlLocator.role("button", { name: "Add project" })).toBeDisabled()
      .expect(HtmlLocator.role("heading", { name: "Connecting to server" })).toExist()
  }).pipe(Effect.scoped, Effect.runSync)
})

test("App shows empty state when connected with no projects, and adds a project via folder picker", () => {
  Effect.gen(function*() {
    const s = yield* HtmlScene.make(AppNoDeps, {})
    const addProjectBtn = HtmlLocator.role("button", { name: "Add project" })
    const selectFolderBtn = HtmlLocator.role("button", { name: "Select folder…" })

    s.loaded("workspace", emptyWorkspace)
      .loaded("providerModels", { providers: sampleProviderCatalog })
      .expect(HtmlLocator.role("status")).toHaveText("Connected")
      .expect(HtmlLocator.role("heading", { name: "No projects yet" })).toExist()
      .expect(addProjectBtn).toBeDisabled(false)
      .expect(selectFolderBtn).toBeDisabled(false)
      .click(selectFolderBtn)
      .expectExact(PickDirectory)
      .resolve(PickDirectory, null)
      .expectNone()
      .click(addProjectBtn)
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
      .expect(HtmlLocator.role("button", { name: /^project/ })).toHaveAttribute("aria-expanded", "true")
      .expect(HtmlLocator.role("button", { name: /^main/ })).toHaveAttribute("aria-current", "true")
      .expect(HtmlLocator.role("tab", { name: "New thread" })).toHaveAttribute("aria-selected", "true")
      .expectBound({ newThreads: ["auto:/Users/me/project"] })
  }).pipe(Effect.scoped, Effect.runSync)
})

test("App shows a git error when the picked folder is not a repository", () => {
  Effect.gen(function*() {
    const s = yield* HtmlScene.make(AppNoDeps, {})
    s.loaded("workspace", emptyWorkspace)
      .loaded("providerModels", { providers: sampleProviderCatalog })
      .click(HtmlLocator.role("button", { name: "Add project" }))
      .resolve(PickDirectory, "/Users/me/plain")
      .fail(AddProject, new CommandError({ message: "Not a git repository — run `git init` first (/Users/me/plain)" }))
      .expect(HtmlLocator.role("alert")).toHaveText(/Not a git repository/)
      .click(HtmlLocator.role("button", { name: "Dismiss sidebar error" }))
      .expect(HtmlLocator.role("alert")).toBeAbsent()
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
    const adeToggle = HtmlLocator.role("button", { name: /^ade/ })
    const worktreeRow = HtmlLocator.role("button", { name: /^k3j9x2/ })

    // The worktree with the most recent thread is shown first; threads aren't listed in the sidebar
    s.loaded("workspace", workspace)
      .loaded("providerModels", { providers: sampleProviderCatalog })
      .expect(worktreeRow).toHaveAttribute("aria-current", "true")
      .expect(HtmlLocator.role("button", { name: /^develop/ })).toExist()
      .expect(Locator.text("1 approval")).toExist()
      .expect(Locator.text("running")).toExist()
      .expect(Locator.text("Fix sidebar bug")).toBeAbsent()
      .childEmit(Collapsible, "/Users/me/ade", toggleOpen(false))
      .expect(adeToggle).toHaveAttribute("aria-expanded", "false")
      .expect(worktreeRow).toBeAbsent()
      .expect(Locator.text("1 approval")).toExist()
      .childEmit(Collapsible, "/Users/me/ade", toggleOpen(true))
      .expect(worktreeRow).toExist()

    // '+' creates a worktree; it is selected once the event stream catches up
    s.click(HtmlLocator.role("button", { name: "New worktree in ade" }))
      .expectExact(CreateWorktree)
    expect(s.pending[0]?.command.args).toEqual({ projectCwd: "/Users/me/ade" })
    s.expect(HtmlLocator.role("button", { name: "New worktree in ade" })).toBeDisabled()
      .resolve(CreateWorktree, { path: "/Users/me/ryhrm-gz-ade/ade/new1", branch: "new1", seq: 6 })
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
      .expect(HtmlLocator.role("button", { name: /^new1/ })).toHaveAttribute("aria-current", "true")
      .expect(HtmlLocator.role("tab", { name: "New thread" })).toHaveAttribute("aria-selected", "true")
      // The worktree shown before keeps its composer bound, so its draft survives
      .expectBound({
        newThreads: ["auto:/Users/me/ryhrm-gz-ade/ade/k3j9x2", "auto:/Users/me/ryhrm-gz-ade/ade/new1"],
      })
      .expect(HtmlLocator.role("button", { name: "New worktree in ade" })).toBeDisabled(false)

    s.click(HtmlLocator.role("button", { name: "Remove project ade" }))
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
      .click(HtmlLocator.role("button", { name: "New worktree in ade" }))
      .fail(CreateWorktree, new CommandError({ message: "Could not create worktree: fatal: invalid reference: HEAD" }))
      .expect(HtmlLocator.role("alert")).toHaveText(/invalid reference/)
      .expect(HtmlLocator.role("button", { name: /^main/ })).toHaveAttribute("aria-current", "true")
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
    const historyBtn = HtmlLocator.role("button", { name: "Thread history" })
    const menuItems = HtmlLocator.role("menuitem")
    const featHistory = "history:/Users/me/wt/feat"
    const rootHistory = "history:/Users/me/ade"

    s.loaded("workspace", workspace)
      .loaded("providerModels", { providers: sampleProviderCatalog })
      .expect(HtmlLocator.role("button", { name: /^feat/ })).toHaveAttribute("aria-current", "true")
      .expect(HtmlLocator.role("tab", { name: "New thread" })).toHaveAttribute("aria-selected", "true")
      .childEmit(Menu, featHistory, openMenu)
      .expect(historyBtn).toHaveAttribute("aria-expanded", "true")

    // Only this worktree's threads, newest first
    expect(s.all(menuItems).map((item) => Locator.textOf(item))).toEqual([
      expect.stringContaining("Latest task"),
      expect.stringContaining("Earlier task"),
    ])

    // Opening a thread replaces the untouched starting composer
    s.childEmit(Menu, featHistory, pickItem("t-old"))
      .expect(menuItems).toBeAbsent()
      .expect(HtmlLocator.role("tab", { name: /Earlier task/ })).toHaveAttribute("aria-selected", "true")
      .expect(HtmlLocator.role("tab", { name: "New thread" })).toBeAbsent()
      .childEmit(Menu, featHistory, openMenu)
      .childEmit(Menu, featHistory, pickItem("t-recent"))
      .expect(HtmlLocator.role("tab", { name: /Latest task/ })).toHaveAttribute("aria-selected", "true")
      .expect(HtmlLocator.role("tab", { name: /Earlier task/ })).toHaveAttribute("aria-selected", "false")
    expect(s.all(HtmlLocator.role("tab"))).toHaveLength(2)

    // Re-opening an open thread just activates its tab
    s.childEmit(Menu, featHistory, openMenu)
      .childEmit(Menu, featHistory, pickItem("t-old"))
      .expect(HtmlLocator.role("tab", { name: /Earlier task/ })).toHaveAttribute("aria-selected", "true")
    expect(s.all(HtmlLocator.role("tab"))).toHaveLength(2)

    // A new tab is a composer; when it starts a thread the tab becomes that thread
    s.click(HtmlLocator.role("button", { name: "New tab" }))
      .expect(HtmlLocator.role("tab", { name: "New thread" })).toHaveAttribute("aria-selected", "true")
      .expectBound({ panels: ["t-old", "t-recent"], newThreads: ["new-1"] })
      .childEmit(NewThreadPanel, "new-1", NewThreadPanelEvents.Started({ threadId: "t-new" }))
      .expect(HtmlLocator.role("tab", { name: /Starting…/ })).toHaveAttribute("aria-selected", "true")
      .expect(HtmlLocator.role("heading", { name: "Starting thread…" })).toExist()

    // Closing the active tab moves to its neighbour
    s.click(HtmlLocator.role("button", { name: "Close tab Starting…" }))
      .expect(HtmlLocator.role("tab", { name: /Latest task/ })).toHaveAttribute("aria-selected", "true")
    expect(s.all(HtmlLocator.role("tab"))).toHaveLength(2)

    // Each worktree keeps its own tabs
    s.click(HtmlLocator.role("button", { name: /^main/ }))
      .expect(HtmlLocator.role("tab", { name: "New thread" })).toHaveAttribute("aria-selected", "true")
    expect(s.all(HtmlLocator.role("tab"))).toHaveLength(1)
    s.childEmit(Menu, rootHistory, openMenu)
    expect(s.all(menuItems).map((item) => Locator.textOf(item))).toEqual([expect.stringContaining("Root work")])
    s.childEmit(Menu, rootHistory, closeMenu)
      .click(HtmlLocator.role("button", { name: /^feat/ }))
    expect(s.all(HtmlLocator.role("tab"))).toHaveLength(2)

    // Closing the last tab leaves a fresh composer
    s.click(HtmlLocator.role("button", { name: "Close tab Earlier task" }))
      .click(HtmlLocator.role("button", { name: "Close tab Latest task" }))
      .expect(HtmlLocator.role("tab", { name: "New thread" })).toHaveAttribute("aria-selected", "true")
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
      .click(HtmlLocator.role("button", { name: /Settings/ }))
      .expect(HtmlLocator.role("button", { name: /Settings/ })).toHaveAttribute("aria-current", "page")
      .expect(HtmlLocator.role("tablist")).toBeAbsent()
      .expect(HtmlLocator.role("button", { name: /^main/ })).toHaveAttribute("aria-current", false)
      .childEmit(SettingsPanel, SettingsPanelEvents.Closed())
      .expect(HtmlLocator.role("button", { name: /Settings/ })).toHaveAttribute("aria-current", false)
      .expect(HtmlLocator.role("tab", { name: "New thread" })).toExist()
      // Picking a worktree also leaves settings
      .click(HtmlLocator.role("button", { name: /Settings/ }))
      .click(HtmlLocator.role("button", { name: /^main/ }))
      .expect(HtmlLocator.role("tab", { name: "New thread" })).toExist()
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
    const deleteBtn = HtmlLocator.role("button", { name: "Delete worktree feat" })

    s.loaded("workspace", workspace)
      .loaded("providerModels", { providers: sampleProviderCatalog })
      .expect(HtmlLocator.role("button", { name: /^feat/ })).toHaveAttribute("aria-current", "true")
      // The project folder itself can't be deleted
      .expect(HtmlLocator.role("button", { name: /^Delete worktree main/ })).toBeAbsent()
      .click(deleteBtn)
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
      .click(deleteBtn)
      .resolve(ConfirmRemoveWorktree, true)
      .expectExact(RemoveWorktree)
    expect(s.pending[0]?.command.args).toEqual({ path: "/Users/me/wt/feat" })
    s.expect(deleteBtn).toBeDisabled()
      .expect(Locator.text("deleting…")).toExist()
      .resolve(RemoveWorktree, { deletedThreadIds: ["t1"], branchDeleted: true, seq: 6 })
      .expect(HtmlLocator.role("alert")).toBeAbsent()
      .loaded(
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
      .expect(HtmlLocator.role("button", { name: /^feat/ })).toBeAbsent()
      .expect(HtmlLocator.role("button", { name: /^main/ })).toHaveAttribute("aria-current", "true")
      .expect(HtmlLocator.role("tab", { name: "New thread" })).toHaveAttribute("aria-selected", "true")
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
      .click(HtmlLocator.role("button", { name: "Delete worktree feat" }))
    expect(s.pending[0]?.command.args).toEqual({
      branch: "feat",
      threadCount: 0,
      deleteThreads: true,
      deleteBranch: true,
    })
    s.resolve(ConfirmRemoveWorktree, true)
      .fail(RemoveWorktree, new CommandError({ message: "Could not remove worktree: fatal: not a working tree" }))
      .expect(HtmlLocator.role("alert")).toHaveText(/not a working tree/)
      .expect(HtmlLocator.role("button", { name: "Delete worktree feat" })).toBeDisabled(false)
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
      .click(HtmlLocator.role("button", { name: "Delete worktree feat" }))
    expect(s.pending[0]?.command.args).toMatchObject({ deleteBranch: false })
    s.resolve(ConfirmRemoveWorktree, true)
      .resolve(RemoveWorktree, {
        deletedThreadIds: [],
        branchDeleted: false,
        branchError: "error: cannot delete branch 'feat' used by worktree at '/Users/me/ade'",
        seq: 3,
      })
      .expect(HtmlLocator.role("alert")).toHaveText(/Worktree deleted, but its branch could not be deleted: .*cannot delete branch 'feat'/)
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

    // Change Antigravity permission mode
    s.childEmit(SelectMenu, "antigravity:permission", pick("auto")).expectExact(UpdateSettings)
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
      .expect(agyPermSelect).toHaveText(showing("auto — Model classifier"))

    // Configure Claude default model and default effort
    s.childEmit(SelectMenu, "claude:default-model", pick("opus")).expectExact(UpdateSettings)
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
      .expect(claudeDefaultModel).toHaveText(showing("Opus 5.5"))
      .childEmit(SelectMenu, "claude:default-effort", pick("high")).expectExact(UpdateSettings)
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
      .expect(claudeDefaultEffort).toHaveText(showing("High"))

    // Unchecking the active defaultModel sends both visibleModels and defaultModel: null
    const opusCheckbox = HtmlLocator.role("checkbox", { name: /^Opus 5\.5/ }).pipe(Locator.inside(claudeRegion))
    s.expect(opusCheckbox).toBeChecked()
      .childEmit(Checkbox, "claude:model:opus", toggled(false))
      .expectExact(UpdateSettings)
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
      .expect(opusCheckbox).toBeChecked(false)

    // Re-checking the last missing model normalizes visibleModels back to null
    s.childEmit(Checkbox, "claude:model:opus", toggled(true)).expectExact(UpdateSettings)
    expect(s.pending[0]?.command.args).toEqual({
      agents: { claude: { visibleModels: null } },
    })
    s.resolve(UpdateSettings, { settings: afterDefaultEffort, seq: 11 })
      .props({ settings: afterDefaultEffort, connected: true, providerCatalog: sampleProviderCatalog })

    // Clear resets visibleModels: [] and clears defaultModel if one is active; Select all resets to null
    const clearClaude = nth(HtmlLocator.role("button", { name: "Clear" }), 0)
    const selectAllClaude = nth(HtmlLocator.role("button", { name: "Select all" }), 0)
    s.click(clearClaude).expectExact(UpdateSettings)
    expect(s.pending[0]?.command.args).toEqual({
      agents: { claude: { visibleModels: [], defaultModel: null } },
    })
    const afterClear: Settings = {
      ...afterMode,
      agents: {
        ...afterMode.agents,
        claude: { permissionMode: "default", defaultModel: null, defaultEffort: "high", visibleModels: [] },
      },
    }
    s.resolve(UpdateSettings, { settings: afterClear, seq: 12 })
      .props({ settings: afterClear, connected: true, providerCatalog: sampleProviderCatalog })
      .expect(Locator.text("No models selected — the prompt input will fall back to the agent default.")).toExist()
      .click(selectAllClaude).expectExact(UpdateSettings)
    expect(s.pending[0]?.command.args).toEqual({ agents: { claude: { visibleModels: null } } })
    s.resolve(UpdateSettings, { settings: afterMode, seq: 13 })

    // Refresh models triggers RefreshProviderModels
    s.click(HtmlLocator.role("button", { name: "Refresh models" }))
      .expectExact(RefreshProviderModels)
      .resolve(RefreshProviderModels, { providers: sampleProviderCatalog })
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
    s.expect(HtmlLocator.role("alert")).toHaveText("Failed to fetch models")
      .expect(HtmlLocator.role("button", { name: "Refresh models" })).toBeDisabled()
      .expect(nth(Locator.text("Loading available models…"), 0)).toExist()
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
    s.loaded("workspace", workspace)
      .loaded("providerModels", { providers: sampleProviderCatalog })
      .expect(HtmlLocator.role("button", { name: /^old/ })).toBeAbsent()
      .expect(HtmlLocator.role("button", { name: /^main/ })).toHaveAttribute("aria-current", "true")
      .childEmit(Menu, "history:/Users/me/ade", openMenu)
      .expect(HtmlLocator.role("menuitem", { name: /Kept task/ })).toHaveText(/deleted worktree old/)
      .childEmit(Menu, "history:/Users/me/ade", pickItem("t-kept"))
      .expect(HtmlLocator.role("tab", { name: /Kept task/ })).toHaveAttribute("aria-selected", "true")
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
    const providerSelect = HtmlLocator.role("combobox", { name: "Provider" })
    const modelSelect = HtmlLocator.role("combobox", { name: "Model" })
    const effortSelect = HtmlLocator.role("combobox", { name: "Effort" })
    const messageBox = HtmlLocator.role("textbox", { name: "Message" })
    const sendBtn = HtmlLocator.role("button", { name: "Send" })

    // Permission mode select is removed from NewThreadPanel
    s.expect(HtmlLocator.role("combobox", { name: "Permission mode" })).toBeAbsent()
      .expect(sendBtn).toBeDisabled()

    expect(selectValues(s, "model", "Model")).toEqual(["opus", "sonnet", "haiku"])
    s.expect(modelSelect).toHaveText(showing("Opus 5.5"))
      .expect(effortSelect).toHaveText(showing("Extra High"))

    // Switching to sonnet clamps xhigh -> high; switching to haiku hides effort select
    s.childEmit(SelectMenu, "model", pick("sonnet"))
      .expect(effortSelect).toHaveText(showing("High"))
      .childEmit(SelectMenu, "model", pick("haiku"))
      .expect(effortSelect).toBeAbsent()

    s.childEmit(SelectMenu, "provider", pick("antigravity"))
      .expect(providerSelect).toHaveText(showing("Antigravity"))
    expect(selectValues(s, "model", "Model")).toEqual([
      "gemini-4-neon",
      "gemini-4-carbon",
      "gemini-pro-orchestrator-neon",
    ])
    s.expect(effortSelect).toHaveText(showing("High"))

    s.childEmit(SelectMenu, "effort", pick("xhigh"))
      .expect(effortSelect).toHaveText(showing("Extra High"))
      .childEmit(SelectMenu, "model", pick("gemini-4-carbon"))
      .expect(modelSelect).toHaveText(showing("Gemini 4 Carbon"))
      .expect(effortSelect).toHaveText(showing("High"))
      .type(messageBox, "Inspect repo")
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
    const modelSelect = HtmlLocator.role("combobox", { name: "Model" })
    s.expect(modelSelect).toBeDisabled()
      .expect(modelSelect).toHaveText(showing("Loading models…"))
      .props({ cwd: "/workspace", title: "workspace · main", connected: true, modelsLoading: false })
      .expect(modelSelect).toBeDisabled(false)
      .expect(modelSelect).toHaveText(showing("Default"))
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

test("ThreadPanel sends on Enter, ignores Shift+Enter, and clears draft on success", () => {
  Effect.gen(function*() {
    const s = yield* HtmlScene.make(ThreadPanelNoDeps, {
      thread: makeThread(),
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
    expect(s.pending[0]?.command.args).toEqual({ threadId: "t1", text: "Inspect src/index.ts" })
    s.resolve(SendTurn, { turnId: "turn-1" })
      .expect(messageBox).toHaveValue("")
  }).pipe(Effect.scoped, Effect.runSync)
})

test("ThreadPanel supports interrupt and approval allow/deny with reason, with no session controls", () => {
  const runningThread = makeThread({
    status: "running",
    activeTurnId: "turn-1",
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
      thread: runningThread,
      connected: true,
    })

    const denyInput = HtmlLocator.label("Deny reason for Bash")
    const denyButtons = s.all(HtmlLocator.role("button", { name: "Deny" }))
    const allowButtons = s.all(HtmlLocator.role("button", { name: "Allow" }))
    expect(denyButtons).toHaveLength(2)
    expect(allowButtons).toHaveLength(2)

    s.type(denyInput, "Too risky")
      .click(nth(HtmlLocator.role("button", { name: "Deny" }), 0))
      .expectExact(RespondToApproval)
    expect(s.pending[0]?.command.args).toEqual({
      threadId: "t1",
      requestId: "req-1",
      decision: "deny",
      message: "Too risky",
    })
    s.resolve(RespondToApproval, { requestId: "req-1" })
      .click(nth(HtmlLocator.role("button", { name: "Allow" }), 1))
      .expectExact(RespondToApproval)
    expect(s.pending[0]?.command.args).toEqual({
      threadId: "t1",
      requestId: "req-2",
      decision: "allow",
      message: null,
    })
    s.resolve(RespondToApproval, { requestId: "req-2" })
      .click(HtmlLocator.role("button", { name: "Interrupt" }))
      .expectExact(InterruptThread)
    expect(s.pending[0]?.command.args).toEqual({ threadId: "t1" })
    s.resolve(InterruptThread, { threadId: "t1" })
      .expect(HtmlLocator.role("button", { name: "Stop Thread" })).toBeAbsent()
      .expect(HtmlLocator.role("button", { name: "Resume Thread" })).toBeAbsent()
  }).pipe(Effect.scoped, Effect.runSync)
})

test("ThreadPanel renders Markdown, thinking cards, subagent badges, and switches model via composer select", () => {
  const thread = makeThread({
    model: "claude-opus-5-5",
    items: [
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
    ],
  })

  Effect.gen(function*() {
    const claudeCatalog = sampleProviderCatalog.find((p) => p.provider === "claude")!
    const s = yield* HtmlScene.make(ThreadPanelNoDeps, {
      thread,
      connected: true,
      agentSettings: defaultSettings.agents.claude,
      providerCatalog: claudeCatalog,
    })
    const modelSelect = HtmlLocator.role("combobox", { name: "Model" })

    s.expect(HtmlLocator.role("combobox", { name: "Permission mode" })).toBeAbsent()
      .expect(modelSelect).toExist()
    expect(selectedValue(s, "model", "Model")).toBe("opus")
    expect(selectValues(s, "model", "Model")).toEqual(["default", "opus", "sonnet", "haiku"])

    s.expect(Locator.text("Thinking")).toExist()
      .expect(Locator.text("Inspecting workspace first")).toExist()
      .expect(HtmlLocator.role("heading", { name: "Summary" })).toExist()
      .expect(HtmlLocator.role("heading", { name: "Summary" })).toHaveAttribute("class", /\S/)
      .expect(Locator.testId("md-code-header")).toHaveText("ts")
      .expect(HtmlLocator.role("link", { name: "docs" })).toHaveAttributes({
        href: "https://example.com",
        target: "_blank",
        rel: "noopener noreferrer",
      })
      .expect(Locator.text("Subagent")).toExist()
      .expect(Locator.testId("badge-subagent")).toHaveText("subagent")
      .childEmit(SelectMenu, "model", pick("sonnet"))
      .expectExact(SetModel)
    expect(s.pending[0]?.command.args).toEqual({ threadId: "t1", model: "sonnet" })
    s.resolve(SetModel, { model: "sonnet" })
  }).pipe(Effect.scoped, Effect.runSync)
})

test("ThreadPanel keeps hidden current model selectable and disables model/effort selects while running", () => {
  const claudeCatalog = sampleProviderCatalog.find((p) => p.provider === "claude")!
  Effect.gen(function*() {
    const idleThread = makeThread({ model: "claude-opus-5-5", effort: "high" })
    const s = yield* HtmlScene.make(ThreadPanelNoDeps, {
      thread: idleThread,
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
    expect(s.pending[0]?.command.args).toEqual({ threadId: "t1", effort: "xhigh" })
    s.resolve(SetEffort, { effort: "xhigh" })
      .props({
        thread: { ...idleThread, status: "running", activeTurnId: "turn-1" },
        connected: true,
        agentSettings: { permissionMode: "default", defaultModel: null, defaultEffort: null, visibleModels: ["sonnet"] },
        providerCatalog: claudeCatalog,
      })
      .expect(modelSelect).toBeDisabled()
      .expect(effortSelect).toBeDisabled()
  }).pipe(Effect.scoped, Effect.runSync)
})

test("ThreadPanel safely renders incomplete Markdown code fences during streaming", () => {
  const thread = makeThread({
    status: "running",
    items: [
      {
        _tag: "AssistantMessage",
        id: "seq-2",
        turnId: "turn-1",
        text: "Here is partial code:\n```ts\nconst partial = 42",
        streaming: true,
        parentToolUseId: null,
        at: "2026-12-13T10:00:02.000Z",
      },
    ],
  })

  Effect.gen(function*() {
    const s = yield* HtmlScene.make(ThreadPanelNoDeps, { thread, connected: true })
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

test("ThreadPanel renders Antigravity role label, placeholder, model, and effort options", () => {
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
    const s = yield* HtmlScene.make(ThreadPanelNoDeps, {
      thread,
      connected: true,
      agentSettings: defaultSettings.agents.antigravity,
      providerCatalog: antigravityCatalog,
    })
    const modelSelect = HtmlLocator.role("combobox", { name: "Model" })
    const effortSelect = HtmlLocator.role("combobox", { name: "Effort" })
    const messageBox = HtmlLocator.role("textbox", { name: "Message" })

    s.expect(modelSelect).toExist()
    expect(selectValues(s, "model", "Model")).toEqual([
      "gemini-4-neon",
      "gemini-4-carbon",
      "gemini-pro-orchestrator-neon",
      "claude-opus-5-5",
    ])
    expect(selectValues(s, "effort", "Effort")).toEqual(["low", "medium", "high", "xhigh"])
    expect(selectedValue(s, "effort", "Effort")).toBe("high")

    s.expect(HtmlLocator.role("combobox", { name: "Permission mode" })).toBeAbsent()
      .expect(Locator.testId("thread-provider")).toHaveText("Antigravity")
      .expect(Locator.testId("msg-role")).toHaveText("Antigravity")
      .expect(messageBox).toHaveAttribute(
        "placeholder",
        "Ask Antigravity to inspect, edit, or run commands… (Enter to send, Shift+Enter for newline)",
      )
  }).pipe(Effect.scoped, Effect.runSync)
})

test("ThreadPanel renders Markdown tables, lists, and blockquotes with CSS classes", () => {
  const thread = makeThread({
    items: [
      {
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
    ],
  })

  Effect.gen(function*() {
    const s = yield* HtmlScene.make(ThreadPanelNoDeps, { thread, connected: true })
    s.expect(HtmlLocator.role("blockquote")).toHaveAttribute("class", /\S/)
      .expect(HtmlLocator.role("list")).toHaveAttribute("class", /\S/)
      .expect(HtmlLocator.role("table")).toHaveAttribute("class", /\S/)
      .expect(HtmlLocator.role("columnheader", { name: "Name" })).toHaveAttribute("class", /\S/)
      .expect(HtmlLocator.role("cell", { name: "ok" })).toHaveAttribute("class", /\S/)
  }).pipe(Effect.scoped, Effect.runSync)
})

test("ThreadPanel for a thread kept from a deleted worktree is read-only", () => {
  Effect.gen(function*() {
    const s = yield* HtmlScene.make(ThreadPanelNoDeps, {
      thread: makeThread({ items: [userMessage("Old work")] }),
      connected: true,
      archived: true,
    })
    s.expect(HtmlLocator.role("note")).toHaveText(/worktree was deleted/)
      .expect(HtmlLocator.role("textbox", { name: "Message" })).toBeAbsent()
      .expect(HtmlLocator.role("combobox", { name: "Model" })).toBeAbsent()
      .expect(HtmlLocator.role("combobox", { name: "Permission mode" })).toBeAbsent()
      .expect(Locator.text("Old work")).toExist()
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

test("GitDiffPanelNoDeps shows clean state, grouped files, parsed diffs, binary/truncated banners, filters, refresh, copy, and errors", () => {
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

    // Dirty state: auto-selects first staged file and shows truncated diff with CSS classes
    s.loaded("status", dirty)
      .keepPending("diff")
      .expect(Locator.text("Loading diff…")).toExist()
      .expect(HtmlLocator.role("button", { name: /staged\.ts/ })).toHaveAttribute("aria-current", "true")
      .loaded("diff", stagedDiff)
      .expect(Locator.text("Diff truncated to 256 KB. Open the file in an editor to inspect the full change.")).toExist()
      .expect(Locator.testId("diff-lines")).toHaveAttribute("class", /\S/)
      .expect(Locator.text("const newVal = 2")).toExist()

    // Switch to untracked file and test Copy path (success + error)
    s.click(HtmlLocator.role("button", { name: /notes\.md/ }))
      .keepPending("diff")
      .expect(HtmlLocator.role("button", { name: /notes\.md/ })).toHaveAttribute("aria-current", "true")
      .loaded("diff", notesDiff)
      .expect(Locator.text("hello world")).toExist()
      .click(HtmlLocator.role("button", { name: "Copy file path" }))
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
    s.click(HtmlLocator.role("button", { name: /logo\.png/ }))
      .loaded("diff", binDiff)
      .expect(HtmlLocator.role("heading", { name: "Binary file changed" })).toExist()

    // Filter changed files
    const filterBox = HtmlLocator.role("searchbox", { name: "Filter changed files" })
    s.type(filterBox, "notes")
      .expect(HtmlLocator.role("button", { name: /notes\.md/ })).toExist()
      .expect(HtmlLocator.role("button", { name: /staged\.ts/ })).toBeAbsent()
      .type(filterBox, "nonexistent")
      .expect(Locator.text("No matching files")).toExist()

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
    const changesBtn = HtmlLocator.role("button", { name: "Git changes" })
    const editorBtn = HtmlLocator.role("button", { name: "Open in editor" })
    const terminalBtn = HtmlLocator.role("button", { name: "Open in terminal" })
    const copyBtn = HtmlLocator.role("button", { name: "Copy worktree path" })

    s.loaded("workspace", workspace)
      .loaded("providerModels", { providers: sampleProviderCatalog })
      .expect(HtmlLocator.role("button", { name: /^feat/ })).toHaveAttribute("aria-current", "true")
      .expectBound({ newThreads: [`auto:${wtPath}`] })
      .click(changesBtn)
      .expect(HtmlLocator.role("tab", { name: /Changes/ })).toHaveAttribute("aria-selected", "true")
      .expectBound({ newThreads: [`auto:${wtPath}`], diffs: [wtPath] })

    // Switching to New thread tab and clicking Changes again focuses existing Diff tab without duplicating
    s.childEmit(Tabs, `tabs:${wtPath}`, selectTab(`auto:${wtPath}`))
      .expect(HtmlLocator.role("tab", { name: /Changes/ })).toHaveAttribute("aria-selected", "false")
      .click(changesBtn)
      .expect(HtmlLocator.role("tab", { name: /Changes/ })).toHaveAttribute("aria-selected", "true")
    expect(s.all(HtmlLocator.role("tab"))).toHaveLength(2)

    // External actions
    s.click(editorBtn)
      .expectExact(OpenInEditor)
    expect(s.pending[0]?.command.args).toEqual({ path: wtPath })
    s.resolve(OpenInEditor, { path: wtPath })

    s.click(editorBtn)
      .fail(OpenInEditor, new CommandError({ message: "Editor failed to launch" }))
      .expect(HtmlLocator.role("alert")).toHaveText(/Editor failed to launch/)
      .click(HtmlLocator.role("button", { name: "Dismiss sidebar error" }))
      .expect(HtmlLocator.role("alert")).toBeAbsent()

    s.click(terminalBtn)
      .expectExact(OpenInTerminal)
    expect(s.pending[0]?.command.args).toEqual({ path: wtPath })
    s.resolve(OpenInTerminal, { path: wtPath })

    s.click(copyBtn)
      .expectExact(CopyText)
    expect(s.pending[0]?.command.args).toEqual({ text: wtPath })
    s.resolve(CopyText, { text: wtPath })
      .expectExact(ShowToast)
    expect(s.pending[0]?.command.args).toEqual({ id: "copied-path", title: "Copied path", description: wtPath })
    s.resolve(ShowToast, Component.noop)

    // Closing Diff tab unbinds GitDiffPanel
    s.click(HtmlLocator.role("button", { name: "Close tab Changes" }))
      .expect(HtmlLocator.role("tab", { name: /Changes/ })).toBeAbsent()
      .expectBound({ newThreads: [`auto:${wtPath}`] })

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

test("ThreadPanel renders rich Edit diffs and Bash commands in ToolCall cards and PendingApproval cards", () => {
  const thread = makeThread({
    cwd: "/Users/me/ade",
    status: "running",
    activeTurnId: "turn-1",
    items: [
      {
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
      },
      {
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
      },
    ],
    pendingApprovals: [
      {
        requestId: "req-edit",
        toolName: "Edit",
        inputJson: JSON.stringify({
          file_path: "/Users/me/ade/src/config.ts",
          old_string: "export const debug = false",
          new_string: "export const debug = true",
        }),
        reason: "Modify config",
        at: "2026-12-13T10:00:03.000Z",
      },
      {
        requestId: "req-bash",
        toolName: "Bash",
        inputJson: JSON.stringify({
          command: "rm -rf dist",
          description: "Clean build output",
          dangerouslyDisableSandbox: true,
        }),
        reason: null,
        at: "2026-12-13T10:00:04.000Z",
      },
    ],
  })

  Effect.gen(function*() {
    const s = yield* HtmlScene.make(ThreadPanelNoDeps, { thread, connected: true })

    // Summary previews & subagent badge in ToolCall timeline cards
    const previews = s.all(Locator.testId("tool-summary-preview")).map((node) => Locator.textOf(node))
    expect(previews).toEqual(["src/app.ts", "$ bun test"])
    s.expect(Locator.testId("badge-subagent")).toHaveText("subagent")

    // Rich Edit diff cards (both timeline + approval)
    const editDiffs = s.all(Locator.testId("tool-edit-diff"))
    expect(editDiffs).toHaveLength(2)
    s.expect(nth(Locator.testId("tool-edit-diff"), 0)).toHaveAttribute("class", /\S/)
      .expect(Locator.text("src/app.ts")).toExist()
      .expect(Locator.text("replace all")).toExist()
      .expect(Locator.text("const ready = true")).toExist()
      .expect(Locator.text("src/config.ts")).toExist()
      .expect(Locator.text("export const debug = true")).toExist()

    // Rich Bash command cards (both timeline + approval)
    const bashCards = s.all(Locator.testId("tool-bash-command"))
    expect(bashCards).toHaveLength(2)
    s.expect(nth(Locator.testId("tool-bash-command"), 0)).toHaveAttribute("class", /\S/)
      .expect(Locator.text("Run desktop tests")).toExist()
      .expect(Locator.text("Clean build output")).toExist()
      .expect(Locator.text("rm -rf dist")).toExist()
    expect(s.all(Locator.text("no sandbox"))).toHaveLength(2)

    // Raw JSON disclosures are available for all 4 rich cards, while approval buttons remain intact
    expect(s.all(Locator.text("Raw JSON"))).toHaveLength(4)
    expect(s.all(HtmlLocator.role("button", { name: "Allow" }))).toHaveLength(2)
    expect(s.all(HtmlLocator.role("button", { name: "Deny" }))).toHaveLength(2)
    s.expect(HtmlLocator.label("Deny reason for Edit")).toExist()
      .expect(HtmlLocator.label("Deny reason for Bash")).toExist()
  }).pipe(Effect.scoped, Effect.runSync)
})

test("ThreadPanel renders Antigravity, search, and todo tools richly and falls back to raw JSON safely", () => {
  const thread = makeThread({
    cwd: "/Users/me/ade",
    items: [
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
    ],
  })

  Effect.gen(function*() {
    const s = yield* HtmlScene.make(ThreadPanelNoDeps, { thread, connected: true })

    s.expect(Locator.testId("tool-bash-command")).toExist()
      .expect(Locator.text("Check git status")).toExist()
      .expect(Locator.testId("tool-edit-diff")).toExist()
      .expect(Locator.text("Edit 1 of 2")).toExist()
      .expect(Locator.text("Edit 2 of 2")).toExist()
      .expect(Locator.testId("tool-write-preview")).toExist()
      .expect(Locator.text("overwrite")).toExist()
      .expect(Locator.text("export const n = 1")).toExist()
      .expect(Locator.testId("tool-read-ref")).toExist()
      .expect(Locator.text("L10-20")).toExist()
      .expect(Locator.testId("tool-grep")).toExist()
      .expect(Locator.text("glob: *.ts")).toExist()
      .expect(Locator.testId("tool-glob")).toExist()
      .expect(Locator.text("**/*.test.ts")).toExist()
      .expect(Locator.testId("tool-todo-list")).toExist()
      .expect(Locator.text("Implement parser")).toExist()
      .expect(Locator.text("Run build")).toExist()
      // Unknown MCP and invalid JSON fall back cleanly
      .expect(Locator.text('{"command":"not-a-bash-card"}')).toExist()
      .expect(Locator.text("{broken-json")).toExist()
  }).pipe(Effect.scoped, Effect.runSync)
})

test("ThreadPanel renders choice-based permission option buttons and dispatches selected optionId", () => {
  const thread = makeThread({
    status: "running",
    activeTurnId: "turn-1",
    pendingApprovals: [
      {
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
      },
      {
        requestId: "req-opts-2",
        toolName: "run_command",
        inputJson: JSON.stringify({ CommandLine: "curl https://example.com" }),
        reason: null,
        options: [
          { id: "acp-allow", label: "Allow once", kind: "allow_once" },
          { id: "acp-reject-always", label: "Reject always", kind: "reject_always" },
        ],
        at: "2026-12-13T10:00:02.000Z",
      },
    ],
  })

  Effect.gen(function*() {
    const s = yield* HtmlScene.make(ThreadPanelNoDeps, { thread, connected: true })

    s.expect(Locator.testId("approval-option-hints")).toHaveText(/Allow for session: Bash\(git:\*\)/)
      .expect(HtmlLocator.role("button", { name: "Allow once" })).toExist()
      .click(HtmlLocator.role("button", { name: "Allow for session" }))
      .expectExact(RespondToApproval)
    expect(s.pending[0]?.command.args).toEqual({
      threadId: "t1",
      requestId: "req-opts-1",
      decision: "allow",
      message: null,
      optionId: "allow_always",
    })
    s.resolve(RespondToApproval, { requestId: "req-opts-1" })

    s.type(HtmlLocator.label("Deny reason for run_command"), "Block external curl")
      .click(HtmlLocator.role("button", { name: "Reject always" }))
      .expectExact(RespondToApproval)
    expect(s.pending[0]?.command.args).toEqual({
      threadId: "t1",
      requestId: "req-opts-2",
      decision: "deny",
      message: "Block external curl",
      optionId: "acp-reject-always",
    })
    s.resolve(RespondToApproval, { requestId: "req-opts-2" })
  }).pipe(Effect.scoped, Effect.runSync)
})

test("ThreadPanel renders interactive AskUserQuestion approval cards and read-only AskUserQuestion timeline cards", () => {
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

  const thread = makeThread({
    status: "running",
    activeTurnId: "turn-1",
    items: [
      {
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
      },
    ],
    pendingApprovals: [
      {
        requestId: "req-q-1",
        toolName: "AskUserQuestion",
        inputJson: JSON.stringify(questionInput),
        reason: null,
        at: "2026-12-13T10:00:01.000Z",
      },
    ],
  })

  Effect.gen(function*() {
    const s = yield* HtmlScene.make(ThreadPanelNoDeps, { thread, connected: true })

    // Timeline read-only AskUserQuestion card
    s.expect(Locator.testId("tool-ask-question")).toExist()
      .expect(Locator.text("✓ Option A")).toExist()
      .expect(Locator.text("✓ Feat 1")).toExist()
      .expect(Locator.text("✓ Feat 2")).toExist()

    // Interactive AskUserQuestion approval card
    const card = Locator.testId("approval-question-card")
    const submitBtn = HtmlLocator.role("button", { name: "Submit answers" })
    s.expect(card).toExist()
      .expect(Locator.text("Questions (2)")).toExist()
      .expect(Locator.text("const store = create()")).toExist()
      .expect(submitBtn).toBeDisabled()

    // Answer Q1 (single-select radio) and Q2 (multi-select checkboxes out of order -> canonical order on submit)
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
    // SucceededApproval clears questionDrafts, disabling submit until re-answered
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
    expect(s.pending[0]?.command.args).toEqual({
      threadId: "t1",
      requestId: "req-q-1",
      decision: "deny",
      message: "Skip questions",
    })
    s.resolve(RespondToApproval, { requestId: "req-q-1" })
  }).pipe(Effect.scoped, Effect.runSync)
})

test("App toggles bottom terminal drawer via button and shortcuts without adding a tab, and keeps external Terminal button", () => {
  const repoPath = "/Users/me/ade"
  const wtPath = "/Users/me/wt/feat"
  const workspace = makeWorkspace({
    lastSeq: 2,
    projects: new Map([[repoPath, makeProject(repoPath)]]),
    worktrees: new Map([[wtPath, makeWorktree(wtPath, repoPath, "feat")]]),
    threads: new Map([["t1", makeThread({ cwd: wtPath })]]),
  })

  Effect.gen(function*() {
    const s = yield* HtmlScene.make(AppNoDeps, {})
    const toggleBtn = HtmlLocator.role("button", { name: "Toggle terminal" })
    const externalBtn = HtmlLocator.role("button", { name: "Open in terminal" })

    s.loaded("workspace", workspace)
      .loaded("providerModels", { providers: sampleProviderCatalog })
      .expect(toggleBtn).toHaveAttribute("aria-expanded", "false")
      .expect(externalBtn).toHaveText("Terminal ↗")
      .click(toggleBtn)
      .expect(toggleBtn).toHaveAttribute("aria-expanded", "true")

    // Bottom terminal is NOT added as a tab in the worktree tab bar
    expect(s.all(HtmlLocator.role("tab"))).toHaveLength(1)

    // Child emits resize, selected terminal, and close events for the current worktree
    s.childEmit(TerminalPanelNoDeps, `terminal:${wtPath}`, TerminalPanelEvents.Resized({ height: 360 }))
      .childEmit(
        TerminalPanelNoDeps,
        `terminal:${wtPath}`,
        TerminalPanelEvents.SelectedTerminal({ terminalId: "term-1" }),
      )
      .childEmit(TerminalPanelNoDeps, `terminal:${wtPath}`, TerminalPanelEvents.Closed())
      .expect(toggleBtn).toHaveAttribute("aria-expanded", "false")

    // Ctrl+` and Cmd+J toggle the drawer even while typing inside an editable field
    s.fireDocument("keydown", { key: "`", ctrl: true })
      .expectDefaultPrevented()
      .expect(toggleBtn).toHaveAttribute("aria-expanded", "true")
      .fireDocument("keydown", { key: "j", meta: true, editable: true })
      .expectDefaultPrevented()
      .expect(toggleBtn).toHaveAttribute("aria-expanded", "false")

    // Clicking the button opens and closes cleanly
    s.click(toggleBtn)
      .expect(toggleBtn).toHaveAttribute("aria-expanded", "true")
      .click(toggleBtn)
      .expect(toggleBtn).toHaveAttribute("aria-expanded", "false")

    // External terminal launcher remains intact
    s.click(externalBtn)
      .expectExact(OpenInTerminal)
    expect(s.pending[0]?.command.args).toEqual({ path: wtPath })
    s.resolve(OpenInTerminal, { path: wtPath })
  }).pipe(Effect.scoped, Effect.runSync)
})

test("App switches terminal drawer cwd across worktrees and hides drawer while viewing Settings", () => {
  const repoPath = "/Users/me/ade"
  const wtPath = "/Users/me/wt/feat"
  const workspace = makeWorkspace({
    lastSeq: 2,
    projects: new Map([[repoPath, makeProject(repoPath)]]),
    worktrees: new Map([[wtPath, makeWorktree(wtPath, repoPath, "feat")]]),
    threads: new Map([["t1", makeThread({ cwd: wtPath })]]),
  })

  Effect.gen(function*() {
    const s = yield* HtmlScene.make(AppNoDeps, {})
    const toggleBtn = HtmlLocator.role("button", { name: "Toggle terminal" })

    s.loaded("workspace", workspace)
      .loaded("providerModels", { providers: sampleProviderCatalog })
      .click(toggleBtn)
      .expect(toggleBtn).toHaveAttribute("aria-expanded", "true")
      .childEmit(
        TerminalPanelNoDeps,
        `terminal:${wtPath}`,
        TerminalPanelEvents.SelectedTerminal({ terminalId: "term-feat" }),
      )

    // Switch to project root worktree -> terminal drawer switches to terminal:/Users/me/ade
    s.click(HtmlLocator.role("button", { name: /^main/ }))
      .expect(toggleBtn).toHaveAttribute("aria-expanded", "true")
      .childEmit(
        TerminalPanelNoDeps,
        `terminal:${repoPath}`,
        TerminalPanelEvents.SelectedTerminal({ terminalId: "term-main" }),
      )

    // Opening Settings hides the drawer; closing Settings restores it
    s.click(HtmlLocator.role("button", { name: /Settings/ }))
      .expect(toggleBtn).toBeAbsent()
      .childEmit(SettingsPanel, SettingsPanelEvents.Closed())
      .expect(toggleBtn).toHaveAttribute("aria-expanded", "true")
      .childEmit(TerminalPanelNoDeps, `terminal:${repoPath}`, TerminalPanelEvents.Closed())
      .expect(toggleBtn).toHaveAttribute("aria-expanded", "false")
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
