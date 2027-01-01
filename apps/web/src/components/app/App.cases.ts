import { Layer } from "effect";
import { Case } from "effect/ui/testing";
import { AppNoDeps } from "./App";
import { appCommandsLayer, providerModelsLayer } from "../../fixtures/commands";
import { comparedFile } from "../../fixtures/changes";
import { fileQueriesLayer } from "../../fixtures/files";
import { branchFile, gitLayer, makeGitStatus, modifiedFile, stagedFile, untrackedFile } from "../../fixtures/git";
import {
  fakeServerLayer,
  liveReplayLayer,
  liveThreadsLayer,
  liveWorkspaceConnectingLayer,
  liveWorkspaceLayer,
  liveWorkspaceReconnectingLayer,
} from "../../fixtures/live";
import {
  makePane,
  makePanes,
  makeSplit,
  newThreadTab,
  threadBesideTools,
  threadTab,
  toolTab,
} from "../../fixtures/panes";
import { leadTimeline, PROJECT_FOLDER, sampleProject, sampleProjectWorkspace } from "../../fixtures/projects";
import { makeTerminalInfo, terminalsLayer, terminalSocketLayer } from "../../fixtures/terminal";
import {
  FEAT_WORKTREE,
  FIX_WORKTREE,
  FIXTURE_CWD,
  FIXTURE_HOME,
  LONG_REPOSITORY,
  makeWorkspace,
  makeWorktree,
  NEW_WORKTREE,
  replayFrames,
  sampleProviderCatalog,
  sampleTimelines,
  sampleWorkspace,
  turnFiles,
} from "../../fixtures/workspace";
import { type AppModel, initialModel } from "./lib/AppModel";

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
      });
    case FEAT_WORKTREE:
      return makeGitStatus(path, {
        branch: "feat/sidebar-ellipsis",
        baseBranch: "main",
        commitsAheadOfBase: 3,
        files: [modifiedFile("apps/desktop/src/renderer/App.ts", 12, 3)],
      });
    case LONG_REPOSITORY:
      return makeGitStatus(path, {
        branch: "develop",
        upstream: "origin/develop",
        ahead: 4,
        push: { remote: "origin", ahead: 4, behind: 0 },
      });
    default:
      return makeGitStatus(path);
  }
};

const branchFiles = [
  branchFile("apps/desktop/src/renderer/App.ts", "modified", 42, 18),
  branchFile("apps/desktop/src/renderer/Sidebar.ts", "added", 64, 0),
];
const changedFiles = branchFiles.map((file) => comparedFile(file));
const laterFiles = [
  comparedFile(branchFile("apps/server/src/terminal.ts", "added", 184, 0)),
  comparedFile(branchFile("docs/workbench.md", "modified", 6, 2)),
];

/** Everything the App needs besides the workspace and thread streams. */
const platform = Layer.mergeAll(
  gitLayer({
    status: gitByPath,
    branchFiles,
    changes: {
      files: changedFiles,
      // The second is that of the main thread, which has its files below the reply too.
      turns: [
        { title: "ターミナルの起動をサーバー側に移して", agoMinutes: 2, files: laterFiles },
        { threadId: "t-main", title: "サイドバーのリポジトリ名を省略表示に", agoMinutes: 5, files: changedFiles },
      ],
      uncommitted: changedFiles,
    },
  }),
  fileQueriesLayer(),
  terminalsLayer([makeTerminalInfo("terminal-1"), makeTerminalInfo("terminal-2")]),
  terminalSocketLayer(),
  providerModelsLayer(sampleProviderCatalog),
  appCommandsLayer({ pickedDirectory: "/Users/me/src/new-repository", confirmRemove: true }),
  fakeServerLayer,
);

/** The timelines of the sample's threads, with what the turn of the main one changed. */
const threads = liveThreadsLayer((threadId) =>
  (sampleTimelines[threadId] ?? []).map((item) =>
    threadId === "t-main" && item._tag === "TurnSummary" ? { ...item, changes: turnFiles(branchFiles) } : item,
  ),
);

const withWorkspace = (layer: Layer.Layer<any, never, any>) => Layer.mergeAll(layer, threads, platform);
const sample = withWorkspace(liveWorkspaceLayer(sampleWorkspace()));

/** The same with a project whose threads stand in every way they can. */
const withProject = Layer.mergeAll(
  liveWorkspaceLayer(
    sampleProjectWorkspace(
      sampleProject({
        actions: [
          {
            actionId: "a1",
            batch: "turn-1",
            note: "指示を更新して次のページに進めます",
            summary: "プロジェクトの指示に追記する",
            reason: "設定の行を共通の部品でそろえるため",
            action: {
              _tag: "UpdateProject",
              patch: {},
              appendInstructions: "設定の行は、必ず共通の部品で書く。",
            },
            decision: null,
            outcome: null,
            notified: false,
          },
        ],
      }),
    ),
  ),
  liveThreadsLayer((threadId) => (threadId === "lead" ? leadTimeline() : [])),
  platform,
);

const model = (overrides: Partial<AppModel>): AppModel => ({ ...initialModel(), ...overrides });

/** A worktree with one pane of threads, the first of which is shown. */
const onThreads = (...threadIds: ReadonlyArray<string>) => makePanes(makePane("pane-0", threadIds.map(threadTab)));

/** The repository's folder, on its main thread. */
const mainThread: Partial<AppModel> = {
  selectedPath: FIXTURE_CWD,
  panes: { [FIXTURE_CWD]: onThreads("t-main") },
};

/** The same with tools in a pane right of the thread. */
const besideMainThread = (...tools: Parameters<typeof threadBesideTools>[1]): Partial<AppModel> => ({
  selectedPath: FIXTURE_CWD,
  nextPaneId: 2,
  panes: { [FIXTURE_CWD]: threadBesideTools([threadTab("t-main")], tools) },
});

const props = { homeDir: FIXTURE_HOME };

export const AppCases = Case.make(AppNoDeps, {
  connecting: { props, layer: withWorkspace(liveWorkspaceConnectingLayer) },
  empty: { props, layer: withWorkspace(liveWorkspaceLayer(makeWorkspace())) },
  /** As the app opens: the most recent thread's folder, on a new-thread composer. */
  opened: { props, layer: sample },
  thread: {
    props,
    model: model(mainThread),
    layer: sample,
  },
  approvalWaiting: {
    props,
    model: model({ selectedPath: FEAT_WORKTREE, panes: { [FEAT_WORKTREE]: onThreads("t-feat") } }),
    layer: sample,
  },
  /** A worktree as it is created: its branch has no name yet, and closing its only tab removes it. */
  newWorktree: {
    props,
    model: model({ selectedPath: NEW_WORKTREE }),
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
      selectedPath: FIXTURE_CWD,
      nextTabId: 2,
      panes: {
        [FIXTURE_CWD]: makePanes(makePane("pane-0", [threadTab("t-main"), threadTab("t-long"), newThreadTab("new-1")])),
      },
    }),
    layer: sample,
  },
  files: { props, model: model(besideMainThread("files")), layer: sample },
  changes: { props, model: model(besideMainThread("changes", "files", "terminal-1")), layer: sample },
  terminal: { props, model: model(besideMainThread("terminal-1", "terminal-2")), layer: sample },
  /** Threads and tools among the tabs of one pane. */
  mixedTabs: {
    props,
    model: model({
      selectedPath: FIXTURE_CWD,
      panes: {
        [FIXTURE_CWD]: makePanes(makePane("pane-0", [threadTab("t-main"), toolTab("changes"), toolTab("files")])),
      },
    }),
    layer: sample,
  },
  /** Two threads side by side, and a terminal below the second. */
  splitThreads: {
    props,
    model: model({
      selectedPath: FIXTURE_CWD,
      nextPaneId: 3,
      panes: {
        [FIXTURE_CWD]: makePanes(
          makeSplit("row", [
            makePane("pane-0", [threadTab("t-main")]),
            makeSplit("column", [
              makePane("pane-1", [threadTab("t-long")]),
              makePane("pane-2", [toolTab("terminal-1"), toolTab("changes")]),
            ]),
          ]),
        ),
      },
    }),
    layer: sample,
  },
  history: {
    props,
    model: model({
      selectedPath: FIXTURE_CWD,
      nextPaneId: 2,
      panes: { [FIXTURE_CWD]: threadBesideTools([newThreadTab("new-1")], ["history"]) },
      nextTabId: 2,
    }),
    layer: sample,
  },
  /** A thread kept from a deleted worktree: listed in the repository's history, read-only. */
  archivedThread: {
    props,
    model: model({
      selectedPath: FIXTURE_CWD,
      nextPaneId: 2,
      panes: { [FIXTURE_CWD]: threadBesideTools([threadTab("t-fix")], ["history"]) },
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
  /** A project with its lead, and its threads beside it. */
  project: { props, model: model({ selectedPath: PROJECT_FOLDER }), layer: withProject },
  reconnecting: {
    props,
    model: model(mainThread),
    layer: withWorkspace(liveWorkspaceReconnectingLayer(sampleWorkspace())),
  },
  /** A turn plays out through the live streams, one frame every 1.2s. */
  replay: {
    props,
    model: model(mainThread),
    layer: Layer.mergeAll(liveReplayLayer(replayFrames(), "1200 millis"), platform),
  },
});
