import { Layer } from "effect"
import { Case } from "effect/ui/testing"
import { AppNoDeps } from "./App"
import { DEFAULT_SIDE_PANEL_WIDTH } from "./lib/SidePanelModel"
import { autoTabId } from "./lib/tabs"
import { appCommandsLayer, appCommandsPendingLayer, providerModelsLayer } from "../../fixtures/commands"
import { fileQueriesLayer } from "../../fixtures/files"
import { branchFile, gitLayer, makeGitStatus, modifiedFile, stagedFile, untrackedFile } from "../../fixtures/git"
import {
  fakeServerLayer,
  liveReplayLayer,
  liveWorkspaceConnectingLayer,
  liveWorkspaceLayer,
  liveWorkspaceReconnectingLayer,
  sampleThreadsLayer,
} from "../../fixtures/live"
import { makeTerminalInfo, terminalsLayer, terminalSocketLayer } from "../../fixtures/terminal"
import {
  FEAT_WORKTREE,
  FIX_WORKTREE,
  FIXTURE_CWD,
  LONG_PROJECT,
  makeWorkspace,
  makeWorktree,
  NEW_WORKTREE,
  replayFrames,
  sampleProviderCatalog,
  sampleWorkspace,
} from "../../fixtures/workspace"
import { defaultPreferences } from "../../state/Preferences"
import { DEFAULT_TERMINAL_HEIGHT } from "../terminal/lib/TerminalDrawerModel"

/** Git status per folder of `sampleWorkspace`. */
const gitByPath = (path: string) => {
  switch (path) {
    case FIXTURE_CWD:
      return makeGitStatus(path, {
        upstream: "origin/main",
        behind: 2,
        files: [
          modifiedFile("apps/desktop/src/renderer/App.ts", 5, 2),
          stagedFile("apps/server/src/terminal.ts", "added", 184, 0),
          untrackedFile("docs/workbench.md", 40),
        ],
      })
    case FEAT_WORKTREE:
      return makeGitStatus(path, {
        branch: "feat/sidebar-ellipsis",
        baseBranch: "main",
        commitsAheadOfBase: 3,
        files: [modifiedFile("apps/desktop/src/renderer/App.ts", 12, 3)],
      })
    case LONG_PROJECT:
      return makeGitStatus(path, {
        branch: "develop",
        upstream: "origin/develop",
        ahead: 4,
        push: { remote: "origin", ahead: 4, behind: 0 },
      })
    default:
      return makeGitStatus(path)
  }
}

/** Everything the App needs besides the workspace and thread streams. */
const platform = Layer.mergeAll(
  gitLayer({
    status: gitByPath,
    branchFiles: [
      branchFile("apps/desktop/src/renderer/App.ts", "modified", 42, 18),
      branchFile("apps/desktop/src/renderer/Sidebar.ts", "added", 64, 0),
    ],
  }),
  fileQueriesLayer(),
  terminalsLayer([makeTerminalInfo("term-1"), makeTerminalInfo("term-2", { title: "bun run dev" })]),
  terminalSocketLayer(),
  providerModelsLayer(sampleProviderCatalog),
  appCommandsLayer({ pickedDirectory: "/Users/me/src/new-project", confirmRemove: true }),
  fakeServerLayer,
)

const withWorkspace = (layer: Layer.Layer<any, never, any>) => Layer.mergeAll(layer, sampleThreadsLayer, platform)
const sample = withWorkspace(liveWorkspaceLayer(sampleWorkspace()))

/** The App's Model: what `init` starts from, with `overrides`. */
const model = (overrides: Partial<Case.Case<typeof AppNoDeps>["model"] & object> = {}) => ({
  selectedWorktree: null,
  pendingSeq: null,
  preferences: defaultPreferences,
  showSettings: false,
  tabs: {},
  nextTabId: 1,
  creatingWorktrees: [],
  removingWorktrees: [],
  gitOperations: {},
  collapsedProjects: [],
  terminalDrawers: [],
  terminalHeight: DEFAULT_TERMINAL_HEIGHT,
  activeTerminals: {},
  sidebarOpen: true,
  sidebarPeeking: false,
  sidePanelOpen: false,
  sidePanelPeeking: false,
  sidePanelShown: false,
  sidePanelTab: "files" as const,
  sidePanelWidth: DEFAULT_SIDE_PANEL_WIDTH,
  error: null,
  ...overrides,
})

const threadTab = (threadId: string) => ({ _tag: "Thread" as const, threadId })

export const AppCases = Case.make(AppNoDeps, {
  connecting: { layer: withWorkspace(liveWorkspaceConnectingLayer) },
  empty: { layer: withWorkspace(liveWorkspaceLayer(makeWorkspace())) },
  /** As the app opens: the most recent thread's folder, on a new-thread composer. */
  opened: { layer: sample },
  thread: {
    model: model({
      selectedWorktree: FIXTURE_CWD,
      tabs: { [FIXTURE_CWD]: { items: [threadTab("t-main")], active: "t-main" } },
    }),
    layer: sample,
  },
  approvalWaiting: {
    model: model({
      selectedWorktree: FEAT_WORKTREE,
      tabs: { [FEAT_WORKTREE]: { items: [threadTab("t-feat")], active: "t-feat" } },
    }),
    layer: sample,
  },
  /** A worktree as it is created: its branch has no name yet, and closing its only tab removes it. */
  newWorktree: {
    model: model({ selectedWorktree: NEW_WORKTREE }),
    layer: withWorkspace(
      liveWorkspaceLayer(
        sampleWorkspace({
          worktrees: new Map([
            [NEW_WORKTREE, makeWorktree(NEW_WORKTREE, FIXTURE_CWD, "brave-otter-x3k9q2", { createdSeq: 5 })],
            [FEAT_WORKTREE, makeWorktree(FEAT_WORKTREE, FIXTURE_CWD, "feat/sidebar-ellipsis", { createdSeq: 3 })],
          ]),
        }),
      ),
    ),
  },
  manyTabs: {
    model: model({
      selectedWorktree: FIXTURE_CWD,
      nextTabId: 2,
      tabs: {
        [FIXTURE_CWD]: {
          items: [threadTab("t-main"), threadTab("t-long"), { _tag: "NewThread", id: "new-1" }],
          active: "t-main",
        },
      },
    }),
    layer: sample,
  },
  sidebarClosed: {
    model: model({
      selectedWorktree: FIXTURE_CWD,
      tabs: { [FIXTURE_CWD]: { items: [threadTab("t-main")], active: "t-main" } },
      sidebarOpen: false,
    }),
    layer: sample,
  },
  /** The closed sidebar, held out by the pointer at the window's left edge. */
  sidebarFloating: {
    model: model({
      selectedWorktree: FIXTURE_CWD,
      tabs: { [FIXTURE_CWD]: { items: [threadTab("t-main")], active: "t-main" } },
      sidebarOpen: false,
      sidebarPeeking: true,
    }),
    layer: sample,
  },
  files: {
    model: model({
      selectedWorktree: FIXTURE_CWD,
      tabs: { [FIXTURE_CWD]: { items: [threadTab("t-main")], active: "t-main" } },
      sidePanelOpen: true,
      sidePanelShown: true,
    }),
    layer: sample,
  },
  /** The closed side panel, held out by the pointer at the window's right edge. */
  sidePanelFloating: {
    model: model({
      selectedWorktree: FIXTURE_CWD,
      tabs: { [FIXTURE_CWD]: { items: [threadTab("t-main")], active: "t-main" } },
      sidePanelPeeking: true,
      sidePanelShown: true,
    }),
    layer: sample,
  },
  changes: {
    model: model({
      selectedWorktree: FIXTURE_CWD,
      tabs: { [FIXTURE_CWD]: { items: [threadTab("t-main")], active: "t-main" } },
      sidePanelOpen: true,
      sidePanelShown: true,
      sidePanelTab: "changes",
    }),
    layer: sample,
  },
  terminal: {
    model: model({
      selectedWorktree: FIXTURE_CWD,
      tabs: { [FIXTURE_CWD]: { items: [threadTab("t-main")], active: "t-main" } },
      terminalDrawers: [FIXTURE_CWD],
    }),
    layer: sample,
  },
  history: {
    model: model({
      selectedWorktree: FIXTURE_CWD,
      tabs: { [FIXTURE_CWD]: { items: [{ _tag: "NewThread", id: autoTabId(FIXTURE_CWD) }], active: null } },
      sidePanelOpen: true,
      sidePanelShown: true,
      sidePanelTab: "history",
    }),
    layer: sample,
  },
  settings: {
    model: model({ selectedWorktree: FIXTURE_CWD, showSettings: true }),
    layer: sample,
  },
  settingsWhileConnecting: {
    model: model({ showSettings: true }),
    layer: withWorkspace(liveWorkspaceConnectingLayer),
  },
  collapsed: {
    model: model({ selectedWorktree: LONG_PROJECT, collapsedProjects: [FIXTURE_CWD] }),
    layer: sample,
  },
  busySidebar: {
    model: model({
      selectedWorktree: FIXTURE_CWD,
      creatingWorktrees: [FIXTURE_CWD],
      removingWorktrees: [FIX_WORKTREE],
    }),
    layer: Layer.mergeAll(liveWorkspaceLayer(sampleWorkspace()), sampleThreadsLayer, appCommandsPendingLayer, platform),
  },
  sidebarError: {
    model: model({
      selectedWorktree: FIXTURE_CWD,
      error: "Git リポジトリではありません — 先に `git init` を実行してください (/Users/me/Downloads)",
    }),
    layer: sample,
  },
  /** A thread kept from a deleted worktree: listed in the project's history, read-only. */
  archivedThread: {
    model: model({
      selectedWorktree: FIXTURE_CWD,
      tabs: { [FIXTURE_CWD]: { items: [threadTab("t-fix")], active: "t-fix" } },
      sidePanelOpen: true,
      sidePanelShown: true,
      sidePanelTab: "history",
    }),
    layer: withWorkspace(
      liveWorkspaceLayer(
        sampleWorkspace({
          worktrees: new Map([
            [FEAT_WORKTREE, makeWorktree(FEAT_WORKTREE, FIXTURE_CWD, "feat/sidebar-ellipsis", { createdSeq: 3 })],
            [
              FIX_WORKTREE,
              makeWorktree(FIX_WORKTREE, FIXTURE_CWD, "fix/terminal-resize-flicker-after-webgl-context-loss", {
                createdSeq: 4,
                removed: true,
              }),
            ],
          ]),
        }),
      ),
    ),
  },
  reconnecting: {
    model: model({
      selectedWorktree: FIXTURE_CWD,
      tabs: { [FIXTURE_CWD]: { items: [threadTab("t-main")], active: "t-main" } },
    }),
    layer: withWorkspace(liveWorkspaceReconnectingLayer(sampleWorkspace())),
  },
  /** A turn plays out through the live streams, one frame every 1.2s. */
  replay: {
    model: model({
      selectedWorktree: FIXTURE_CWD,
      tabs: { [FIXTURE_CWD]: { items: [threadTab("t-main")], active: "t-main" } },
    }),
    layer: Layer.mergeAll(liveReplayLayer(replayFrames(), "1200 millis"), platform),
  },
})
