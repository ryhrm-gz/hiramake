import { Layer } from "effect"
import { Case } from "effect/ui/testing"
import { AppNoDeps } from "./App"
import { autoTabId, DIFF_TAB_KEY } from "./lib/tabs"
import { appCommandsLayer, appCommandsPendingLayer, providerModelsLayer } from "../../fixtures/commands"
import { gitLayer, makeGitStatus, modifiedFile, stagedFile, untrackedFile } from "../../fixtures/git"
import {
  fakeServerLayer,
  liveWorkspaceConnectingLayer,
  liveWorkspaceLayer,
  liveWorkspaceReconnectingLayer,
  liveWorkspaceReplayLayer,
} from "../../fixtures/live"
import { makeTerminalInfo, terminalsLayer, terminalSocketLayer } from "../../fixtures/terminal"
import {
  FEAT_WORKTREE,
  FIX_WORKTREE,
  FIXTURE_CWD,
  LONG_PROJECT,
  makeWorkspace,
  makeWorktree,
  replayFrames,
  sampleProviderCatalog,
  sampleWorkspace,
} from "../../fixtures/workspace"
import { defaultPreferences } from "../../state/Preferences"
import { DEFAULT_TERMINAL_HEIGHT } from "../terminal/lib/TerminalMounts"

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
      return makeGitStatus(path, { branch: "develop", upstream: "origin/develop", ahead: 4 })
    default:
      return makeGitStatus(path)
  }
}

/** Everything the App needs besides the workspace stream. */
const platform = Layer.mergeAll(
  gitLayer({ status: gitByPath }),
  terminalsLayer([makeTerminalInfo("term-1"), makeTerminalInfo("term-2", { title: "bun run dev" })]),
  terminalSocketLayer(),
  providerModelsLayer(sampleProviderCatalog),
  appCommandsLayer({ pickedDirectory: "/Users/me/src/new-project", confirmRemove: true }),
  fakeServerLayer,
)

const withWorkspace = (layer: Layer.Layer<any, never, any>) => Layer.mergeAll(layer, platform)
const sample = withWorkspace(liveWorkspaceLayer(sampleWorkspace()))

/** The App's Model: what `init` starts from, with `overrides`. */
const model = (overrides: Partial<Case.Case<typeof AppNoDeps>["model"] & object> = {}) => ({
  selectedWorktree: null,
  pendingSeq: null,
  preferences: defaultPreferences,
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
  manyTabs: {
    model: model({
      selectedWorktree: FIXTURE_CWD,
      nextTabId: 2,
      tabs: {
        [FIXTURE_CWD]: {
          items: [threadTab("t-main"), threadTab("t-long"), { _tag: "NewThread", id: "new-1" }, { _tag: "Diff" }],
          active: "t-main",
        },
      },
    }),
    layer: sample,
  },
  diff: {
    model: model({
      selectedWorktree: FIXTURE_CWD,
      tabs: { [FIXTURE_CWD]: { items: [threadTab("t-main"), { _tag: "Diff" }], active: DIFF_TAB_KEY } },
    }),
    layer: sample,
  },
  terminal: {
    model: model({
      selectedWorktree: FIXTURE_CWD,
      tabs: { [FIXTURE_CWD]: { items: [threadTab("t-main")], active: "t-main" } },
      terminalOpen: true,
    }),
    layer: sample,
  },
  history: {
    model: model({
      selectedWorktree: FIXTURE_CWD,
      tabs: { [FIXTURE_CWD]: { items: [{ _tag: "NewThread", id: autoTabId(FIXTURE_CWD) }], active: null } },
      historyOpen: true,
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
    layer: Layer.mergeAll(liveWorkspaceLayer(sampleWorkspace()), appCommandsPendingLayer, platform),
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
      historyOpen: true,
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
  /** A turn plays out through the live stream, one frame every 1.2s. */
  replay: {
    model: model({
      selectedWorktree: FIXTURE_CWD,
      tabs: { [FIXTURE_CWD]: { items: [threadTab("t-main")], active: "t-main" } },
    }),
    layer: withWorkspace(liveWorkspaceReplayLayer(replayFrames(), "1200 millis")),
  },
})
