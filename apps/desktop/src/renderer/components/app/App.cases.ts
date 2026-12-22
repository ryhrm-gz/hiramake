import { Layer } from "effect";
import { Case } from "effect/ui/testing";
import { AppNoDeps } from "./App";
import { autoTabId } from "./lib/tabs";
import { appCommandsLayer, appCommandsPendingLayer, providerModelsLayer } from "../../fixtures/commands";
import { fileQueriesLayer } from "../../fixtures/files";
import { branchFile, gitLayer, makeGitStatus, modifiedFile, stagedFile, untrackedFile } from "../../fixtures/git";
import {
  fakeServerLayer,
  liveReplayLayer,
  liveWorkspaceConnectingLayer,
  liveWorkspaceLayer,
  liveWorkspaceReconnectingLayer,
  sampleThreadsLayer,
} from "../../fixtures/live";
import { makeTerminalInfo, terminalsLayer, terminalSocketLayer } from "../../fixtures/terminal";
import {
  FEAT_WORKTREE,
  FIX_WORKTREE,
  FIXTURE_CWD,
  FIXTURE_HOME,
  LONG_PROJECT,
  makeWorkspace,
  makeWorktree,
  NEW_WORKTREE,
  replayFrames,
  sampleProviderCatalog,
  sampleWorkspace,
} from "../../fixtures/workspace";
import { defaultPreferences } from "../../state/Preferences";
import { defaultLayout } from "../../state/Layout";

/** Git status per folder of `sampleWorkspace`. */
const gitByPath = (path: string) => {
  switch (path) {
    case FIXTURE_CWD:
      return makeGitStatus(path, {
        primaryBranch: "main",
        upstream: "origin/main",
        behind: 2,
        files: [
          modifiedFile("apps/desktop/src/renderer/App.ts", 5, 2),
          stagedFile("apps/server/src/terminal.ts", "added", 184, 0),
          untrackedFile("docs/workbench.md", 40),
        ],
      });
    case FEAT_WORKTREE:
      return makeGitStatus(path, {
        branch: "feat/sidebar-ellipsis",
        primaryBranch: "main",
        baseBranch: "main",
        commitsAheadOfBase: 3,
        files: [modifiedFile("apps/desktop/src/renderer/App.ts", 12, 3)],
      });
    case LONG_PROJECT:
      return makeGitStatus(path, {
        branch: "develop",
        primaryBranch: "main",
        upstream: "origin/develop",
        ahead: 4,
        push: { remote: "origin", ahead: 4, behind: 0 },
      });
    default:
      return makeGitStatus(path);
  }
};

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
);

const withWorkspace = (layer: Layer.Layer<any, never, any>) => Layer.mergeAll(layer, sampleThreadsLayer, platform);
const sample = withWorkspace(liveWorkspaceLayer(sampleWorkspace()));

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
  runningSetups: [],
  dismissedSetupErrors: [],
  gitOperations: {},
  ...defaultLayout,
  activeTerminals: {},
  sidebarPeeking: false,
  sidePanelPeeking: false,
  sidePanelShown: false,
  error: null,
  ...overrides,
});

const threadTab = (threadId: string) => ({ _tag: "Thread" as const, threadId });

const props = { homeDir: FIXTURE_HOME };

export const AppCases = Case.make(AppNoDeps, {
  connecting: { props, layer: withWorkspace(liveWorkspaceConnectingLayer) },
  empty: { props, layer: withWorkspace(liveWorkspaceLayer(makeWorkspace())) },
  /** As the app opens: the most recent thread's folder, on a new-thread composer. */
  opened: { props, layer: sample },
  thread: {
    props,
    model: model({
      selectedWorktree: FIXTURE_CWD,
      tabs: { [FIXTURE_CWD]: { items: [threadTab("t-main")], active: "t-main" } },
    }),
    layer: sample,
  },
  approvalWaiting: {
    props,
    model: model({
      selectedWorktree: FEAT_WORKTREE,
      tabs: { [FEAT_WORKTREE]: { items: [threadTab("t-feat")], active: "t-feat" } },
    }),
    layer: sample,
  },
  /** A worktree as it is created: its branch has no name yet, and closing its only tab removes it. */
  newWorktree: {
    props,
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
    props,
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
    props,
    model: model({
      selectedWorktree: FIXTURE_CWD,
      tabs: { [FIXTURE_CWD]: { items: [threadTab("t-main")], active: "t-main" } },
      sidebarOpen: false,
    }),
    layer: sample,
  },
  /** The closed sidebar, held out by the pointer at the window's left edge. */
  sidebarFloating: {
    props,
    model: model({
      selectedWorktree: FIXTURE_CWD,
      tabs: { [FIXTURE_CWD]: { items: [threadTab("t-main")], active: "t-main" } },
      sidebarOpen: false,
      sidebarPeeking: true,
    }),
    layer: sample,
  },
  files: {
    props,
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
    props,
    model: model({
      selectedWorktree: FIXTURE_CWD,
      tabs: { [FIXTURE_CWD]: { items: [threadTab("t-main")], active: "t-main" } },
      sidePanelPeeking: true,
      sidePanelShown: true,
    }),
    layer: sample,
  },
  changes: {
    props,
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
    props,
    model: model({
      selectedWorktree: FIXTURE_CWD,
      tabs: { [FIXTURE_CWD]: { items: [threadTab("t-main")], active: "t-main" } },
      terminalDrawers: [FIXTURE_CWD],
    }),
    layer: sample,
  },
  history: {
    props,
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
    props,
    model: model({ selectedWorktree: FIXTURE_CWD, showSettings: true }),
    layer: sample,
  },
  settingsWhileConnecting: {
    props,
    model: model({ showSettings: true }),
    layer: withWorkspace(liveWorkspaceConnectingLayer),
  },
  collapsed: {
    props,
    model: model({ selectedWorktree: LONG_PROJECT, collapsedProjects: [FIXTURE_CWD] }),
    layer: sample,
  },
  busySidebar: {
    props,
    model: model({
      selectedWorktree: FIXTURE_CWD,
      creatingWorktrees: [FIXTURE_CWD],
      removingWorktrees: [FIX_WORKTREE],
    }),
    layer: Layer.mergeAll(liveWorkspaceLayer(sampleWorkspace()), sampleThreadsLayer, appCommandsPendingLayer, platform),
  },
  sidebarError: {
    props,
    model: model({
      selectedWorktree: FIXTURE_CWD,
      error: "Git リポジトリではありません — 先に `git init` を実行してください (/Users/me/Downloads)",
    }),
    layer: sample,
  },
  /** A thread kept from a deleted worktree: listed in the project's history, read-only. */
  archivedThread: {
    props,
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
    props,
    model: model({
      selectedWorktree: FIXTURE_CWD,
      tabs: { [FIXTURE_CWD]: { items: [threadTab("t-main")], active: "t-main" } },
    }),
    layer: withWorkspace(liveWorkspaceReconnectingLayer(sampleWorkspace())),
  },
  /** A turn plays out through the live streams, one frame every 1.2s. */
  replay: {
    props,
    model: model({
      selectedWorktree: FIXTURE_CWD,
      tabs: { [FIXTURE_CWD]: { items: [threadTab("t-main")], active: "t-main" } },
    }),
    layer: Layer.mergeAll(liveReplayLayer(replayFrames(), "1200 millis"), platform),
  },
});
