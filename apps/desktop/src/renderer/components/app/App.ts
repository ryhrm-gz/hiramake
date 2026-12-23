import { Layer, Schema, Struct } from "effect";
import { AsyncResult } from "effect/reactivity";
import { Command, Component } from "effect/ui";
import { Html, HtmlSubscription } from "effect/ui/html";
import { Button, Toaster, TooltipProvider } from "effect/ui/kit";
import { defaultSettings, hasWorktreeSetup, normalizeCwd, type WorkspaceState } from "@hiramake/protocol";
import { HiramakeClient } from "../../services/HiramakeClient";
import { HiramakeEvents } from "../../services/HiramakeEvents";
import { EventFeed } from "../../services/EventFeed";
import {
  AddProject,
  ConfirmDeleteThread,
  ConfirmRemoveProject,
  ConfirmRemoveWorktree,
  CopyText,
  CreateWorktree,
  DeleteThread,
  DiscardWorktree,
  failureMessage,
  OpenInEditor,
  OpenInTerminal,
  PickDirectory,
  RemoveProject,
  RemoveWorktree,
  RunWorktreeSetup,
  ShowToast,
  StartGitAction,
} from "../../services/Commands";
import { FilesPanelNoDeps } from "../files/FilesPanel";
import { GitDiffPanelNoDeps } from "../git/GitDiffPanel";
import type { GitOperation } from "../git/lib/gitOperations";
import { WorktreeFileContent, WorktreeFileList } from "../../services/FileQueries";
import {
  MergeFromBase,
  MergeIntoBase,
  PullPrimaryBranches,
  PushBranch,
  RefreshAllWorktreeGit,
  RefreshWorktreeGit,
  WorktreeGitBranchChanges,
  WorktreeGitDiff,
  WorktreeGitStatus,
} from "../../services/GitQueries";
import { LiveThread } from "../../state/LiveThread";
import { LiveWorkspace } from "../../state/LiveWorkspace";
import { NewThreadPanel } from "../thread/NewThreadPanel";
import { ProviderModels } from "../../services/ProviderQueries";
import { SaveLayout } from "../../services/LayoutStore";
import { SaveOpenTabs } from "../../services/OpenTabsStore";
import { SavePreferences } from "../../services/PreferencesStore";
import { defaultLayout, Layout } from "../../state/Layout";
import { noOpenTabs, OpenTabs, type Tab, type WorktreeTabs } from "../../state/OpenTabs";
import { defaultPreferences, Preferences } from "../../state/Preferences";
import { SettingsDialog } from "../settings/SettingsDialog";
import { SettingsPanel } from "../settings/SettingsPanel";
import { MAX_TERMINAL_HEIGHT, MIN_TERMINAL_HEIGHT } from "../terminal/lib/TerminalDrawerModel";
import { CloseTerminal, CreateTerminal, WorktreeTerminals } from "../../services/TerminalQueries";
import { TerminalDrawer } from "../terminal/TerminalDrawer";
import { TerminalPanelNoDeps } from "../terminal/TerminalPanel";
import { ThreadPanel } from "../thread/ThreadPanel";
import { withToasts } from "../kit/Toasts";
import {
  basenameOf,
  catalogForProvider,
  findWorktree,
  isThreadArchived,
  isThreadVisible,
  orderedProjects,
  projectCwdOf,
  runningGitAction,
  threadsForWorktree,
  threadTitle,
  type WorktreeEntry,
  worktreeOf,
} from "../../state/WorkspaceState";
import { AppMessage, AppModel } from "./lib/AppModel";
import { BranchMenuNoDeps } from "./BranchMenu";
import { EmptyState, PanelError } from "./EmptyState";
import { worktreeTitle } from "./lib/labels";
import {
  currentWorktreePath,
  isConnected,
  isUnusedWorktree,
  type ResolvedMain,
  resolveMain,
  resolveWorktree,
} from "./lib/selection";
import { buildSidebarProps, SidebarNoDeps } from "./Sidebar";
import { MIN_SIDE_PANEL_WIDTH, sidePanelWidthCss } from "./lib/SidePanelModel";
import { SidePanelNoDeps, SidePanelToggle } from "./SidePanel";
import { SidePanelRail } from "./SidePanelRail";
import { SidebarDock } from "./SidebarDock";
import { buildThreadHistoryProps, ThreadHistory } from "./ThreadHistory";
import {
  activeTabOf,
  effectiveTabs,
  materialize,
  moveItem,
  openThreadTab,
  removeTab,
  setTabs,
  tabKey,
} from "./lib/tabs";
import { buildWorktreeViewProps, WorktreeViewNoDeps } from "./WorktreeView";
import { WorktreeSetupBannerNoDeps } from "./WorktreeSetupBanner";
import { buttonClass } from "../kit/lib/styles";

const AppDef = Html.component({
  name: "App",
  props: Schema.Struct({
    /** What was saved when the app started; from then on the Model has them. */
    preferences: Schema.optional(Preferences),
    openTabs: Schema.optional(OpenTabs),
    layout: Schema.optional(Layout),
    /** The user's home folder, shown as `~` in paths. */
    homeDir: Schema.optional(Schema.NullOr(Schema.String)),
  }),
  model: AppModel,
  message: AppMessage,
  queries: {
    workspace: { query: LiveWorkspace, args: () => ({}) },
    providerModels: { query: ProviderModels, args: () => ({}) },
  },
  // Every open tab of every worktree stays bound, so drafts and running turns survive switching, and so
  // do its side panel's tabs, which keep what was picked in them.
  children: ($) => {
    const workspaceResult = $.queries.workspace;
    if (!AsyncResult.isSuccess(workspaceResult)) {
      return {
        panels: Component.childMany(ThreadPanel, {
          keys: [],
          props: () => {
            throw new Error("unreachable");
          },
        }),
        newThreads: Component.childMany(NewThreadPanel, {
          keys: [],
          props: () => {
            throw new Error("unreachable");
          },
        }),
        files: Component.childMany(FilesPanelNoDeps, {
          keys: [],
          props: () => {
            throw new Error("unreachable");
          },
        }),
        changes: Component.childMany(GitDiffPanelNoDeps, {
          keys: [],
          props: () => {
            throw new Error("unreachable");
          },
        }),
      };
    }
    const workspace = workspaceResult.value;
    const connected = !workspaceResult.waiting;
    const providerModelsResult = $.queries.providerModels;
    const providerCatalog = AsyncResult.isSuccess(providerModelsResult)
      ? providerModelsResult.value.providers
      : undefined;
    const modelsLoading = AsyncResult.isInitial(providerModelsResult) || providerModelsResult.waiting;
    const current = resolveWorktree($.model, workspace);
    const tabsByPath: Record<string, WorktreeTabs> = { ...$.model.tabs };
    if (current !== null && current !== "loading") {
      tabsByPath[current.path] = effectiveTabs($.model.tabs, current.path);
    }
    const threadKeys: Array<string> = [];
    const composers = new Map<string, WorktreeEntry>();
    const worktreePaths: Array<string> = [];
    for (const [path, worktreeTabs] of Object.entries(tabsByPath)) {
      const entry = findWorktree(workspace, path);
      if (entry === undefined) continue;
      worktreePaths.push(entry.path);
      for (const tab of worktreeTabs.items) {
        if (tab._tag === "Thread") {
          const thread = workspace.threads.get(tab.threadId);
          if (thread !== undefined && isThreadVisible(workspace, thread)) threadKeys.push(tab.threadId);
        } else {
          composers.set(tab.id, entry);
        }
      }
    }
    const shownPath = current !== null && current !== "loading" && $.model.sidePanelShown ? current.path : null;
    return {
      panels: Component.childMany(ThreadPanel, {
        keys: threadKeys,
        props: (id) => {
          const thread = workspace.threads.get(id)!;
          return {
            thread,
            branch: worktreeOf(workspace, thread)?.branch ?? null,
            homeDir: $.props.homeDir ?? null,
            connected,
            archived: isThreadArchived(workspace, thread),
            sendKey: $.model.preferences.sendKey,
            agentSettings: workspace.settings.agents[thread.provider],
            providerCatalog: catalogForProvider(providerCatalog, thread.provider) ?? null,
            modelsLoading,
          };
        },
      }),
      newThreads: Component.childMany(NewThreadPanel, {
        keys: Array.from(composers.keys()),
        props: (id) => {
          const entry = composers.get(id)!;
          return {
            cwd: entry.path,
            homeDir: $.props.homeDir ?? null,
            title: worktreeTitle(entry),
            connected,
            sendKey: $.model.preferences.sendKey,
            agentsSettings: workspace.settings.agents,
            ...(providerCatalog !== undefined ? { providerCatalog } : {}),
            modelsLoading,
          };
        },
        onEmit: {
          Started: ({ threadId }, tabId) => AppMessage.StartedNewThread({ tabId, threadId }),
        },
      }),
      files: Component.childMany(FilesPanelNoDeps, {
        keys: worktreePaths,
        props: (path) => ({ path, connected, active: path === shownPath && $.model.sidePanelTab === "files" }),
      }),
      changes: Component.childMany(GitDiffPanelNoDeps, {
        keys: worktreePaths,
        props: (path) => ({ path, connected, active: path === shownPath && $.model.sidePanelTab === "changes" }),
      }),
    };
  },
});

/**
 * ```
 * SidebarDock
 * └─ aside sidebar  Sidebar
 * ```
 */
const sidebar = AppDef.fragment((h, model: AppModel) => {
  const workspaceResult = h.queries.workspace;
  const shown = AsyncResult.isSuccess(workspaceResult) ? resolveWorktree(model, workspaceResult.value) : null;
  const content = SidebarNoDeps(h, {
    props: buildSidebarProps({
      model,
      workspaceResult,
      activePath: shown !== null && shown !== "loading" ? shown.path : null,
      addingProject: h.isRunning(PickDirectory) || h.isRunning(AddProject),
      removingProject: h.isRunning(RemoveProject),
      confirmingRemoval: h.isRunning(ConfirmRemoveProject) || h.isRunning(ConfirmRemoveWorktree),
    }),
    onEmit: {
      ClickedAddProject: () => AppMessage.ClickedAddProject(),
      DismissedError: () => AppMessage.DismissedSidebarError(),
      ClickedSettings: () => AppMessage.ClickedSettings(),
      ToggledProject: ({ cwd, open }) => AppMessage.ToggledProject({ cwd, open }),
      ClickedCreateWorktree: ({ projectCwd }) => AppMessage.ClickedCreateWorktree({ projectCwd }),
      ClickedRemoveProject: ({ cwd }) => AppMessage.ClickedRemoveProject({ cwd }),
      SelectedWorktree: ({ path }) => AppMessage.SelectedWorktree({ path }),
      ClickedRemoveWorktree: ({ path }) => AppMessage.ClickedRemoveWorktree({ path }),
    },
  });
  return SidebarDock(h, {
    open: model.sidebarOpen,
    peeking: model.sidebarPeeking,
    // Errors are shown nowhere else, so one brings the sidebar out until it is dismissed.
    floating: !model.sidebarOpen && (model.sidebarPeeking || model.error !== null),
    sidebar: content,
  });
});

/**
 * What is right of the sidebar. The title bar lies across its top, over the main pane and the side panel alike.
 *
 * ```
 * div pane
 * ├─ mainPane
 * └─ sidePanel
 * ```
 */
const pane = AppDef.fragment((h, model: AppModel) =>
  h.div
    .key("pane")
    // Over the sidebar while the side panel is held out, so its backdrop covers the sidebar too.
    .class("group/pane relative flex-1 min-w-0 flex", model.sidePanelPeeking && "z-20")
    // What the tab bar leaves to the docked side panel, whose edge runs up through it, and how long the panel slides.
    .style({
      "--docked-panel-width": model.sidePanelOpen ? sidePanelWidthCss(model.sidePanelWidth) : "0px",
      "--docked-panel-duration": model.sidePanelOpen ? "400ms" : "350ms",
    })
    .children(mainPane(h, model), ...sidePanel(h, model)),
);

/**
 * ```
 * main main-pane (under the title bar)
 * ├─ div titlebar (unless a worktree's tab bar is the title bar)
 * └─ worktreePane | EmptyState (connecting, offline, loading) | noProjects
 * ```
 */
const mainPane = AppDef.fragment((h, model: AppModel) => {
  const workspaceResult = h.queries.workspace;
  const main: ResolvedMain = AsyncResult.isSuccess(workspaceResult)
    ? resolveMain(model, workspaceResult.value)
    : { _tag: "Empty" };
  return h.main.class("flex-1 min-w-0 pt-(--titlebar-height) flex flex-col overflow-hidden").children(
    main._tag !== "Worktree" && h.div.key("titlebar").class("titlebar absolute inset-x-0 top-0"),
    AsyncResult.match(workspaceResult, {
      onInitial: () =>
        EmptyState(h, {
          heading: "サーバーに接続中",
          description: "hiramake サーバーに接続しています… 起動していない場合は `bun run dev` を実行してください。",
        }),
      onFailure: () =>
        EmptyState(h, {
          heading: "サーバーに接続できません",
          description: "サーバーに接続できません。`bun run dev` を実行してください。",
          alert: true,
        }),
      onSuccess: ({ value }) => {
        switch (main._tag) {
          case "Worktree":
            return worktreePane(h, model, value, main.entry);
          case "Loading":
            return EmptyState(h, { heading: "読み込み中…", description: "サーバーの準備完了を待っています。" });
          case "Empty":
            return noProjects(h);
        }
      },
    }),
  );
});

/** The shown worktree: its tabs, its branch menu, the active tab's panel, and the terminal drawer. */
const worktreePane = AppDef.fragment((h, model: AppModel, workspace: WorkspaceState, entry: WorktreeEntry) => {
  const tabs = effectiveTabs(model.tabs, entry.path);
  const active = activeTabOf(tabs);
  const terminalOpen = model.terminalDrawers.includes(entry.path);
  return [
    WorktreeViewNoDeps(h, {
      key: `worktree:${entry.path}`,
      props: buildWorktreeViewProps({ entry, workspace, model, tabs, active }),
      slots: {
        content: [worktreeSetupBanner(h, model, entry), activePanel(h, workspace, active)],
        branch: [branchMenu(h, model, workspace, entry)],
        rail: [
          SidePanelRail(h, {
            open: model.sidePanelOpen,
            terminalOpen,
            path: entry.path,
            connected: isConnected(h.queries.workspace),
          }),
        ],
      },
      onEmit: {
        SelectedTab: ({ key }) => AppMessage.SelectedTab({ key }),
        MovedTab: ({ key, to }) => AppMessage.MovedTab({ key, to }),
        ClosedTab: ({ key }) => AppMessage.ClosedTab({ key }),
        ClickedNewTab: () => AppMessage.ClickedNewTab(),
      },
    }),
    TerminalDrawer(h, {
      key: `terminal-drawer:${entry.path}`,
      props: { open: terminalOpen, height: model.terminalHeight },
      slots: { content: [terminalPanel(h, model, entry)] },
      onEmit: {
        Resized: ({ height }) => AppMessage.ResizedTerminalDrawer({ height }),
        FinishedResizing: () => AppMessage.FinishedResizing(),
      },
    }),
  ];
});

/** The worktree's terminals, in the drawer. */
const terminalPanel = AppDef.fragment((h, model: AppModel, entry: WorktreeEntry) =>
  TerminalPanelNoDeps(h, {
    key: `terminal:${entry.path}`,
    props: {
      cwd: entry.path,
      connected: isConnected(h.queries.workspace),
      preferredTerminalId: model.activeTerminals[entry.path] ?? null,
    },
    onEmit: {
      Closed: () => AppMessage.ClosedTerminalDrawer({ path: entry.path }),
      SelectedTerminal: ({ terminalId }) => AppMessage.SelectedTerminal({ path: entry.path, terminalId }),
    },
    fallback: () => PanelError(h, "ターミナル"),
  }),
);

/** The worktree's setup status banner (while running or after failure). */
const worktreeSetupBanner = AppDef.fragment((h, model: AppModel, entry: WorktreeEntry) =>
  WorktreeSetupBannerNoDeps(h, {
    key: `setup-banner:${entry.path}`,
    props: {
      setup: entry.setup,
      connected: isConnected(h.queries.workspace),
      rerunning: model.runningSetups.includes(entry.path),
      dismissed: model.dismissedSetupErrors.includes(entry.path),
    },
    onEmit: {
      ClickedRerun: () => AppMessage.ClickedRunWorktreeSetup({ path: entry.path }),
      ClickedDismiss: () => AppMessage.DismissedWorktreeSetupBanner({ path: entry.path }),
    },
  }),
);

/** The worktree's uncommitted lines, at the end of its tab bar, and what to do with the worktree. */
const branchMenu = AppDef.fragment((h, model: AppModel, workspace: WorkspaceState, entry: WorktreeEntry) => {
  const { path } = entry;
  const project = workspace.projects.get(entry.projectId);
  const hasSetup = entry.worktreeId !== null && project !== undefined && hasWorktreeSetup(project.worktreeSetup);
  const setupRunning = entry.setup?.status === "running" || model.runningSetups.includes(path);
  return BranchMenuNoDeps(h, {
    key: `branch:${path}`,
    props: {
      path,
      connected: isConnected(h.queries.workspace),
      running: gitOperationIn(model, workspace, path),
      hasSetup,
      setupRunning,
    },
    onEmit: {
      PickedGitOperation: ({ operation }) => AppMessage.PickedGitOperation({ path, operation }),
      ClickedRunSetup: () => AppMessage.ClickedRunWorktreeSetup({ path }),
      ClickedChanges: () => AppMessage.SelectedSidePanelTab({ tab: "changes" }),
      ClickedOpenInEditor: () => AppMessage.ClickedOpenInEditor({ path }),
      ClickedOpenInTerminal: () => AppMessage.ClickedOpenInTerminal({ path }),
      ClickedCopyPath: () => AppMessage.ClickedCopyWorktreePath({ path }),
    },
  });
});

/** The side panel right of the main pane, and the button that opens it. With no worktree there is neither. */
const sidePanel = AppDef.fragment((h, model: AppModel) => {
  const workspaceResult = h.queries.workspace;
  if (!AsyncResult.isSuccess(workspaceResult)) return [];
  const main = resolveMain(model, workspaceResult.value);
  if (main._tag !== "Worktree") return [];
  return [
    SidePanelNoDeps(h, {
      key: "side-panel",
      props: {
        open: model.sidePanelOpen,
        peeking: model.sidePanelPeeking,
        tab: model.sidePanelTab,
        width: model.sidePanelWidth,
      },
      slots: { content: [sidePanelContent(h, model, workspaceResult.value, main.entry)] },
      onEmit: {
        SelectedTab: ({ tab }) => AppMessage.SelectedSidePanelTab({ tab }),
        Resized: ({ width }) => AppMessage.ResizedSidePanel({ width }),
        FinishedResizing: () => AppMessage.FinishedResizing(),
        EnteredEdge: () => AppMessage.EnteredSidePanelEdge(),
        Left: () => AppMessage.LeftSidePanel(),
        Closed: () => AppMessage.ClosedSidePanel(),
      },
    }),
    SidePanelToggle(h, { open: model.sidePanelOpen, onPress: AppMessage.ToggledSidePanel() }),
  ];
});

/** What the side panel's tab shows of the worktree. */
const sidePanelContent = AppDef.fragment((h, model: AppModel, workspace: WorkspaceState, entry: WorktreeEntry) => {
  const { path } = entry;
  switch (model.sidePanelTab) {
    case "changes":
      return h.children.changes(path, { fallback: () => PanelError(h, "変更") });
    case "files":
      return h.children.files(path, { fallback: () => PanelError(h, "ファイル") });
    case "history": {
      const active = activeTabOf(effectiveTabs(model.tabs, path));
      return ThreadHistory(h, {
        key: `history:${path}`,
        props: buildThreadHistoryProps(workspace, entry, {
          shownThreadId: active?._tag === "Thread" ? active.threadId : null,
          canDelete: isConnected(h.queries.workspace) && !h.isRunning(ConfirmDeleteThread),
        }),
        onEmit: {
          OpenedThread: ({ threadId }) => AppMessage.OpenedHistoryThread({ threadId }),
          ClickedDelete: ({ threadId }) => AppMessage.ClickedDeleteThread({ threadId }),
        },
      });
    }
  }
});

/** The bound child panel of the active tab: a thread or a new-thread composer. */
const activePanel = AppDef.fragment((h, workspace: WorkspaceState, active: Tab | undefined) => {
  if (active === undefined) return null;
  if (active._tag === "NewThread") {
    return h.children.newThreads(active.id, { fallback: () => PanelError(h, "新規スレッド画面") });
  }
  if (!workspace.threads.has(active.threadId)) {
    return EmptyState(h, { heading: "スレッドを開始中…", description: "セッションの初期化を待っています。" });
  }
  return h.children.panels(active.threadId, { fallback: () => PanelError(h, "このスレッド") });
});

/**
 * The settings, in a dialog over the app. They open before the server connects too, with its own
 * settings disabled, so the theme and the send key can always be changed.
 */
const settingsDialog = AppDef.fragment((h, model: AppModel) => {
  const workspaceResult = h.queries.workspace;
  const providerModelsResult = h.queries.providerModels;
  const providerCatalog = AsyncResult.isSuccess(providerModelsResult)
    ? providerModelsResult.value.providers
    : undefined;
  return SettingsDialog(h, {
    open: model.showSettings,
    onClose: AppMessage.ClosedSettings(),
    content: () =>
      SettingsPanel(h, {
        props: {
          preferences: model.preferences,
          settings: AsyncResult.isSuccess(workspaceResult) ? workspaceResult.value.settings : defaultSettings,
          projects: AsyncResult.isSuccess(workspaceResult) ? orderedProjects(workspaceResult.value) : [],
          ...(h.props.homeDir !== undefined ? { homeDir: h.props.homeDir } : {}),
          connected: isConnected(workspaceResult),
          ...(providerCatalog !== undefined ? { providerCatalog } : {}),
          modelsLoading: AsyncResult.isInitial(providerModelsResult) || providerModelsResult.waiting,
          modelsError: AsyncResult.isFailure(providerModelsResult) ? failureMessage(providerModelsResult.cause) : null,
        },
        onEmit: { ChangedPreferences: ({ preferences }) => AppMessage.ChangedPreferences({ preferences }) },
        fallback: () => PanelError(h, "設定"),
      }),
  });
});

/** The empty workspace, with a button that picks the first project's folder. */
const noProjects = AppDef.fragment((h) => {
  const adding = h.isRunning(PickDirectory) || h.isRunning(AddProject);
  return EmptyState(h, {
    heading: "プロジェクトがまだありません",
    description: "Git リポジトリのフォルダを選択してスレッドを始めましょう。",
  }).children(
    Button(h, {
      props: { disabled: !isConnected(h.queries.workspace) || adding },
      onPress: AppMessage.ClickedAddProject(),
    })
      .class(buttonClass("primary"), "mt-4")
      .children(adding ? "追加中…" : "フォルダを選択…"),
  );
});

/** Asks whether to remove a worktree and what goes with it. */
const confirmRemoveWorktree = (workspace: WorkspaceState, entry: WorktreeEntry) =>
  Command.map(
    ConfirmRemoveWorktree.make({
      branch: entry.branch ?? basenameOf(entry.path),
      threadCount: threadsForWorktree(workspace, entry).length,
      deleteThreads: workspace.settings.deleteThreadsWithWorktree,
      deleteBranch: workspace.settings.deleteBranchWithWorktree,
    }),
    (confirmed) => AppMessage.CompletedConfirmRemoveWorktree({ path: entry.path, confirmed }),
  );

/** Removes a worktree that was closed before any message was sent in it, unless the server finds work in it. */
const discardWorktree = (path: string) =>
  DiscardWorktree.make({ path }).pipe(
    Command.match({
      onSuccess: ({ kept, branchError }) =>
        kept === null
          ? AppMessage.SucceededRemoveWorktree({ path, branchError })
          : AppMessage.KeptWorktree({ path, use: kept }),
      onFailure: (err) => AppMessage.FailedRemoveWorktree({ path, message: err.message }),
    }),
  );

/** The git operation on its way in the worktree at `path`. Only one is at a time. */
const gitOperationIn = (model: AppModel, workspace: WorkspaceState, path: string): GitOperation | null =>
  model.gitOperations[path] ?? runningGitAction(workspace, path);

/** A push and the merges run git as it is. The rest is for an agent, in a thread of its own. */
const runGitOperation = (path: string, operation: GitOperation) => {
  const onFailure = (err: { readonly message: string }) =>
    AppMessage.FailedGitOperation({ path, message: err.message });
  switch (operation) {
    case "push":
      return PushBranch.make({ path }).pipe(
        Command.match({
          onSuccess: ({ remote, branch }) => AppMessage.SucceededPush({ path, remote, branch }),
          onFailure,
        }),
        // Until git's status is read again, the commits would look as if they could be pushed once more.
        Command.afterRefetch("5 seconds"),
      );
    case "mergeIntoBase":
      return MergeIntoBase.make({ path }).pipe(
        Command.match({
          onSuccess: ({ branch, baseBranch }) => AppMessage.SucceededMerge({ path, branch, baseBranch }),
          onFailure,
        }),
        Command.afterRefetch("5 seconds"),
      );
    case "mergeFromBase":
      return MergeFromBase.make({ path }).pipe(
        Command.match({
          onSuccess: ({ branch, baseBranch }) => AppMessage.SucceededMergeFromBase({ path, branch, baseBranch }),
          onFailure,
        }),
        Command.afterRefetch("5 seconds"),
      );
    default:
      return StartGitAction.make({ path, action: operation }).pipe(
        Command.match({ onSuccess: ({ threadId }) => AppMessage.StartedGitAction({ path, threadId }), onFailure }),
      );
  }
};

const withoutPath = <A>(map: Readonly<Record<string, A>>, path: string): Readonly<Record<string, A>> =>
  Object.fromEntries(Object.entries(map).filter(([key]) => key !== path));

/** Keeps the Model's tabs for the next start. Run it wherever the user opens, closes, picks or moves one. */
const saveOpenTabs = ({ tabs, nextTabId }: AppModel) => SaveOpenTabs.make({ openTabs: { tabs, nextTabId } });

/** Keeps the Model's layout for the next start. Run it wherever the user changes a field of `Layout`. */
const saveLayout = (model: AppModel) => SaveLayout.make({ layout: Struct.pick(model, Struct.keys(Layout.fields)) });

export const AppNoDeps = AppDef.make({
  init: ($) => ({
    selectedWorktree: null,
    pendingSeq: null,
    preferences: $.props.preferences ?? defaultPreferences,
    showSettings: false,
    ...($.props.openTabs ?? noOpenTabs),
    creatingWorktrees: [],
    removingWorktrees: [],
    runningSetups: [],
    dismissedSetupErrors: [],
    gitOperations: {},
    ...($.props.layout ?? defaultLayout),
    activeTerminals: {},
    sidebarPeeking: false,
    sidePanelPeeking: false,
    sidePanelShown: ($.props.layout ?? defaultLayout).sidePanelOpen,
    error: null,
  }),
  subscriptions: ({ model, queries }) => {
    const workspace = AsyncResult.isSuccess(queries.workspace) ? queries.workspace.value : null;
    const inWorktree = workspace !== null && resolveMain(model, workspace)._tag === "Worktree";
    return [
      AsyncResult.isSuccess(queries.workspace) &&
        !queries.workspace.waiting &&
        HtmlSubscription.onWindow("focus", AppMessage.FocusedWindow()),
      // The pointer may have left for another window, so it won't send the sidebar or the side panel away itself.
      model.sidebarPeeking && HtmlSubscription.onWindow("blur", AppMessage.LeftSidebar()),
      model.sidePanelPeeking && HtmlSubscription.onWindow("blur", AppMessage.LeftSidePanel()),
      inWorktree &&
        !model.showSettings &&
        HtmlSubscription.shortcuts([
          { key: "`", ctrl: true, whileTyping: true, message: AppMessage.ToggledTerminal() },
          { key: "j", meta: true, shift: false, whileTyping: true, message: AppMessage.ToggledTerminal() },
        ]),
    ];
  },
  update: {
    ClickedAddProject: ($) => {
      const workspaceResult = $.queries.workspace;
      if (!AsyncResult.isSuccess(workspaceResult) || workspaceResult.waiting) {
        return $.model;
      }
      return $.evolve({ error: null }).run(
        PickDirectory.make().pipe(
          Command.match({
            onSuccess: (path) => AppMessage.CompletedPickDirectory({ path }),
            onFailure: (err) => AppMessage.FailedAddProject({ message: err.message }),
          }),
        ),
      );
    },
    CompletedPickDirectory: ($, { path }) => {
      if (path === null) return $.model;
      return $.evolve({ error: null }).run(
        AddProject.make({ cwd: path }).pipe(
          Command.match({
            onSuccess: ({ cwd, seq }) => AppMessage.SucceededAddProject({ cwd, seq }),
            onFailure: (err) => AppMessage.FailedAddProject({ message: err.message }),
          }),
        ),
      );
    },
    SucceededAddProject: ($, { cwd, seq }) => {
      const normalized = normalizeCwd(cwd) || cwd;
      const current = currentWorktreePath($.model, $.queries.workspace);
      const next = $.evolve({
        tabs: (tabs) => materialize(tabs, current),
        selectedWorktree: normalized,
        pendingSeq: seq,
        collapsedProjects: (list) => list.filter((item) => item !== normalized),
        error: null,
      });
      return next.run(saveLayout(next.model));
    },
    FailedAddProject: ($, { message }) => $.evolve({ error: message }),
    ClickedRemoveProject: ($, { cwd }) => {
      const workspaceResult = $.queries.workspace;
      if (!AsyncResult.isSuccess(workspaceResult) || workspaceResult.waiting) {
        return $.model;
      }
      return $.evolve({ error: null }).run(
        Command.map(ConfirmRemoveProject.make({ name: basenameOf(cwd) }), (confirmed) =>
          AppMessage.CompletedConfirmRemoveProject({ cwd, confirmed }),
        ),
      );
    },
    CompletedConfirmRemoveProject: ($, { cwd, confirmed }) => {
      if (!confirmed) return $.model;
      return $.evolve({ error: null }).run(
        RemoveProject.make({ cwd }).pipe(
          Command.match({
            onSuccess: (res) => AppMessage.SucceededRemoveProject({ cwd: res.cwd }),
            onFailure: (err) => AppMessage.FailedRemoveProject({ message: err.message }),
          }),
        ),
      );
    },
    SucceededRemoveProject: ($, { cwd }) => {
      const normalized = normalizeCwd(cwd) || cwd;
      const workspaceResult = $.queries.workspace;
      const belongsToProject = (path: string) => {
        if (normalizeCwd(path) === normalized) return true;
        return AsyncResult.isSuccess(workspaceResult) && projectCwdOf(workspaceResult.value, path) === normalized;
      };
      const selected = $.model.selectedWorktree;
      const next = $.evolve({
        collapsedProjects: (list) => list.filter((item) => item !== normalized),
        tabs: (tabs) => Object.fromEntries(Object.entries(tabs).filter(([path]) => !belongsToProject(path))),
        terminalDrawers: (paths) => paths.filter((path) => !belongsToProject(path)),
        activeTerminals: (map) => Object.fromEntries(Object.entries(map).filter(([path]) => !belongsToProject(path))),
        selectedWorktree: selected !== null && belongsToProject(selected) ? null : selected,
        pendingSeq: null,
        error: null,
      });
      return next.run(saveOpenTabs(next.model), saveLayout(next.model));
    },
    FailedRemoveProject: ($, { message }) => $.evolve({ error: message }),
    ToggledProject: ($, { cwd, open }) => {
      const normalized = normalizeCwd(cwd) || cwd;
      const next = $.evolve({
        collapsedProjects: (list) =>
          open
            ? list.filter((item) => item !== normalized)
            : [...list.filter((item) => item !== normalized), normalized],
      });
      return next.run(saveLayout(next.model));
    },
    ClickedCreateWorktree: ($, { projectCwd }) => {
      const workspaceResult = $.queries.workspace;
      if (
        !AsyncResult.isSuccess(workspaceResult) ||
        workspaceResult.waiting ||
        $.model.creatingWorktrees.includes(projectCwd)
      ) {
        return $.model;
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
      );
    },
    SucceededCreateWorktree: ($, { projectCwd, path, seq }) => {
      const normalized = normalizeCwd(path) || path;
      const current = currentWorktreePath($.model, $.queries.workspace);
      const next = $.evolve({
        creatingWorktrees: (list) => list.filter((item) => item !== projectCwd),
        tabs: (tabs) => materialize(tabs, current),
        selectedWorktree: normalized,
        pendingSeq: seq,
        collapsedProjects: (list) => list.filter((item) => item !== projectCwd),
      });
      return next.run(saveLayout(next.model));
    },
    FailedCreateWorktree: ($, { projectCwd, message }) =>
      $.evolve({
        creatingWorktrees: (list) => list.filter((item) => item !== projectCwd),
        error: message,
      }),
    ClickedRemoveWorktree: ($, { path }) => {
      const workspaceResult = $.queries.workspace;
      if (
        !AsyncResult.isSuccess(workspaceResult) ||
        workspaceResult.waiting ||
        $.model.removingWorktrees.includes(path)
      ) {
        return $.model;
      }
      const workspace = workspaceResult.value;
      const entry = findWorktree(workspace, path);
      if (entry === undefined || entry.worktreeId === null) return $.model;
      return $.evolve({ error: null }).run(confirmRemoveWorktree(workspace, entry));
    },
    CompletedConfirmRemoveWorktree: ($, { path, confirmed }) => {
      if (!confirmed || $.model.removingWorktrees.includes(path)) return $.model;
      return $.evolve({ removingWorktrees: (list) => [...list, path], error: null }).run(
        RemoveWorktree.make({ path }).pipe(
          Command.match({
            onSuccess: ({ branchError }) =>
              AppMessage.SucceededRemoveWorktree({ path, branchError: branchError ?? null }),
            onFailure: (err) => AppMessage.FailedRemoveWorktree({ path, message: err.message }),
          }),
        ),
      );
    },
    SucceededRemoveWorktree: ($, { path, branchError }) => {
      const workspaceResult = $.queries.workspace;
      const projectCwd = AsyncResult.isSuccess(workspaceResult) ? projectCwdOf(workspaceResult.value, path) : null;
      const current = currentWorktreePath($.model, $.queries.workspace);
      const next = $.evolve({
        removingWorktrees: (list) => list.filter((item) => item !== path),
        runningSetups: (list) => list.filter((item) => item !== path),
        dismissedSetupErrors: (list) => list.filter((item) => item !== path),
        // Its tabs go with it; if it was shown, its project folder is shown instead.
        tabs: (tabs) => Object.fromEntries(Object.entries(tabs).filter(([tabPath]) => tabPath !== path)),
        terminalDrawers: (paths) => paths.filter((item) => item !== path),
        activeTerminals: (map) => Object.fromEntries(Object.entries(map).filter(([termPath]) => termPath !== path)),
        selectedWorktree: (selected) => (current === path || selected === path ? projectCwd : selected),
        pendingSeq: null,
        error:
          branchError === null ? null : `Worktree は削除されましたが、ブランチを削除できませんでした: ${branchError}`,
      });
      return next.run(saveOpenTabs(next.model), saveLayout(next.model));
    },
    KeptWorktree: ($, { path, use }) => {
      const next = $.evolve({ removingWorktrees: (list) => list.filter((item) => item !== path) });
      const workspaceResult = $.queries.workspace;
      // A thread started meanwhile means the worktree is wanted. Changes may be left from work in a terminal.
      if (use === "threads" || !AsyncResult.isSuccess(workspaceResult)) return next;
      const entry = findWorktree(workspaceResult.value, path);
      return entry === undefined ? next : next.run(confirmRemoveWorktree(workspaceResult.value, entry));
    },
    FailedRemoveWorktree: ($, { path, message }) =>
      $.evolve({
        removingWorktrees: (list) => list.filter((item) => item !== path),
        runningSetups: (list) => list.filter((item) => item !== path),
        dismissedSetupErrors: (list) => list.filter((item) => item !== path),
        error: message,
      }),
    SelectedWorktree: ($, { path }) => {
      const current = currentWorktreePath($.model, $.queries.workspace);
      return $.evolve({
        tabs: (tabs) => materialize(tabs, current),
        selectedWorktree: path,
        pendingSeq: null,
      });
    },
    SelectedTab: ($, { key }) => {
      const current = currentWorktreePath($.model, $.queries.workspace);
      if (current === null) return $.model;
      const next = $.evolve({
        tabs: (tabs) => setTabs(tabs, current, { ...effectiveTabs(tabs, current), active: key }),
      });
      return next.run(saveOpenTabs(next.model));
    },
    MovedTab: ($, { key, to }) => {
      const current = currentWorktreePath($.model, $.queries.workspace);
      if (current === null) return $.model;
      const before = effectiveTabs($.model.tabs, current);
      const from = before.items.findIndex((tab) => tabKey(tab) === key);
      if (from < 0) return $.model;
      const next = $.evolve({
        tabs: (tabs) => setTabs(tabs, current, { ...before, items: moveItem(before.items, from, to) }),
      });
      return next.run(saveOpenTabs(next.model));
    },
    ClosedTab: ($, { key }) => {
      const current = currentWorktreePath($.model, $.queries.workspace);
      if (current === null) return $.model;
      const before = effectiveTabs($.model.tabs, current);
      if (!before.items.some((tab) => tabKey(tab) === key)) return $.model;
      const after = removeTab(before, key);
      // Closing the last tab leaves a fresh composer, not the closed one's draft.
      if (after.items.length === 0) {
        const id = `new-${$.model.nextTabId}`;
        const next = $.evolve({
          tabs: (tabs) => setTabs(tabs, current, { items: [{ _tag: "NewThread", id }], active: id }),
          nextTabId: (n) => n + 1,
        });
        if (!isUnusedWorktree($.queries.workspace, current) || $.model.removingWorktrees.includes(current)) {
          return next.run(saveOpenTabs(next.model));
        }
        const removing = next.evolve({ removingWorktrees: (list) => [...list, current], error: null });
        return removing.run(saveOpenTabs(removing.model), discardWorktree(current));
      }
      const next = $.evolve({ tabs: (tabs) => setTabs(tabs, current, after) });
      return next.run(saveOpenTabs(next.model));
    },
    ClickedNewTab: ($) => {
      const current = currentWorktreePath($.model, $.queries.workspace);
      if (current === null) return $.model;
      const id = `new-${$.model.nextTabId}`;
      const next = $.evolve({
        tabs: (tabs) => {
          const before = effectiveTabs(tabs, current);
          return setTabs(tabs, current, { items: [...before.items, { _tag: "NewThread", id }], active: id });
        },
        nextTabId: (n) => n + 1,
      });
      return next.run(saveOpenTabs(next.model));
    },
    ToggledSidebar: ($) => {
      const next = $.evolve({ sidebarOpen: (open) => !open, sidebarPeeking: false });
      return next.run(saveLayout(next.model));
    },
    EnteredSidebarEdge: ($) => ($.model.sidebarOpen ? $.model : $.evolve({ sidebarPeeking: true })),
    LeftSidebar: ($) => $.evolve({ sidebarPeeking: false }),
    ToggledSidePanel: ($) => {
      const next = $.model.sidePanelOpen
        ? $.evolve({ sidePanelOpen: false })
        : $.evolve({ sidePanelOpen: true, sidePanelPeeking: false, sidePanelShown: true });
      return next.run(saveLayout(next.model));
    },
    EnteredSidePanelEdge: ($) =>
      $.model.sidePanelOpen ? $.model : $.evolve({ sidePanelPeeking: true, sidePanelShown: true }),
    LeftSidePanel: ($) => $.evolve({ sidePanelPeeking: false }),
    SelectedSidePanelTab: ($, { tab }) => {
      const next = $.model.sidePanelPeeking
        ? $.evolve({ sidePanelTab: tab })
        : $.evolve({ sidePanelOpen: true, sidePanelShown: true, sidePanelTab: tab });
      return next.run(saveLayout(next.model));
    },
    ResizedSidePanel: ($, { width }) => $.evolve({ sidePanelWidth: Math.max(MIN_SIDE_PANEL_WIDTH, width) }),
    FinishedResizing: ($) => $.run(saveLayout($.model)),
    ClosedSidePanel: ($) =>
      $.model.sidePanelOpen || $.model.sidePanelPeeking ? $.model : $.evolve({ sidePanelShown: false }),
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
      $.evolve({ error: null }).run(
        ShowToast.make({ id: "copied-path", title: "パスをコピーしました", description: path }),
      ),
    FailedCopyWorktreePath: ($, { message }) => $.evolve({ error: message }),
    PickedGitOperation: ($, { path, operation }) => {
      const workspaceResult = $.queries.workspace;
      if (
        !AsyncResult.isSuccess(workspaceResult) ||
        workspaceResult.waiting ||
        gitOperationIn($.model, workspaceResult.value, path) !== null
      ) {
        return $.model;
      }
      return $.evolve({ gitOperations: (operations) => ({ ...operations, [path]: operation }), error: null }).run(
        runGitOperation(path, operation),
      );
    },
    SucceededPush: ($, { path, remote, branch }) =>
      $.evolve({ gitOperations: (operations) => withoutPath(operations, path) }).run(
        ShowToast.make({ id: `pushed:${path}`, title: "プッシュしました", description: `${remote}/${branch}` }),
      ),
    SucceededMerge: ($, { path, branch, baseBranch }) =>
      $.evolve({ gitOperations: (operations) => withoutPath(operations, path) }).run(
        ShowToast.make({ id: `merged:${path}`, title: `${baseBranch} にマージしました`, description: branch }),
      ),
    SucceededMergeFromBase: ($, { path, branch, baseBranch }) =>
      $.evolve({ gitOperations: (operations) => withoutPath(operations, path) }).run(
        ShowToast.make({
          id: `merged-from-base:${path}`,
          title: `${baseBranch} を取り込みました`,
          description: branch,
        }),
      ),
    // Its tab comes to the front: the agent may ask for approval there, and says in it how it went.
    StartedGitAction: ($, { path, threadId }) => {
      const next = $.evolve({
        gitOperations: (operations) => withoutPath(operations, path),
        // The starting composer stays beside it: something may be written in it already.
        tabs: (tabs) => openThreadTab(materialize(tabs, path), path, threadId),
      });
      return next.run(saveOpenTabs(next.model));
    },
    FailedGitOperation: ($, { path, message }) =>
      $.evolve({ gitOperations: (operations) => withoutPath(operations, path), error: message }),
    ClickedRunWorktreeSetup: ($, { path }) => {
      if (!isConnected($.queries.workspace) || $.model.runningSetups.includes(path)) return $.model;
      return $.evolve({
        runningSetups: (list) => [...list, path],
        dismissedSetupErrors: (list) => list.filter((item) => item !== path),
        error: null,
      }).run(
        RunWorktreeSetup.make({ path }).pipe(
          Command.match({
            onSuccess: () => AppMessage.SucceededRunWorktreeSetup({ path }),
            onFailure: (err) => AppMessage.FailedRunWorktreeSetup({ path, message: err.message }),
          }),
        ),
      );
    },
    SucceededRunWorktreeSetup: ($, { path }) =>
      $.evolve({ runningSetups: (list) => list.filter((item) => item !== path) }),
    FailedRunWorktreeSetup: ($, { path, message }) =>
      $.evolve({ runningSetups: (list) => list.filter((item) => item !== path), error: message }),
    DismissedWorktreeSetupBanner: ($, { path }) =>
      $.evolve({
        dismissedSetupErrors: (list) => (list.includes(path) ? list : [...list, path]),
      }),
    OpenedHistoryThread: ($, { threadId }) => {
      const current = currentWorktreePath($.model, $.queries.workspace);
      if (current === null) return $.model;
      const next = $.evolve({ tabs: (tabs) => openThreadTab(tabs, current, threadId) });
      return next.run(saveOpenTabs(next.model));
    },
    ClickedDeleteThread: ($, { threadId }) => {
      const workspaceResult = $.queries.workspace;
      if (!AsyncResult.isSuccess(workspaceResult) || workspaceResult.waiting) return $.model;
      const thread = workspaceResult.value.threads.get(threadId);
      if (thread === undefined) return $.model;
      return $.evolve({ error: null }).run(
        Command.map(
          ConfirmDeleteThread.make({ title: threadTitle(thread), running: thread.status === "running" }),
          (confirmed) => AppMessage.CompletedConfirmDeleteThread({ threadId, confirmed }),
        ),
      );
    },
    CompletedConfirmDeleteThread: ($, { threadId, confirmed }) => {
      if (!confirmed) return $.model;
      // Its tabs close first, so none is left showing a thread that is gone.
      const next = $.evolve({
        tabs: (tabs) =>
          Object.fromEntries(Object.entries(tabs).map(([path, open]) => [path, removeTab(open, threadId)])),
      });
      return next.run(
        saveOpenTabs(next.model),
        DeleteThread.make({ threadId }).pipe(
          Command.match({
            onSuccess: () => AppMessage.SucceededDeleteThread(),
            onFailure: (err) => AppMessage.FailedDeleteThread({ message: err.message }),
          }),
        ),
      );
    },
    SucceededDeleteThread: ($) => $.model,
    FailedDeleteThread: ($, { message }) => $.evolve({ error: `スレッドを削除できませんでした: ${message}` }),
    StartedNewThread: ($, { tabId, threadId }) => {
      const next = $.evolve({
        tabs: (tabs) => {
          const current = currentWorktreePath($.model, $.queries.workspace);
          const all = current === null ? tabs : materialize(tabs, current);
          const entry = Object.entries(all).find(([, wt]) => wt.items.some((tab) => tabKey(tab) === tabId));
          if (entry === undefined) return tabs;
          const [path, worktreeTabs] = entry;
          return setTabs(all, path, {
            items: worktreeTabs.items.map((tab): Tab => (tabKey(tab) === tabId ? { _tag: "Thread", threadId } : tab)),
            active: worktreeTabs.active === tabId ? threadId : worktreeTabs.active,
          });
        },
      });
      return next.run(saveOpenTabs(next.model));
    },
    ClickedSettings: ($) => $.evolve({ showSettings: true }),
    ClosedSettings: ($) => $.evolve({ showSettings: false }),
    ChangedPreferences: ($, { preferences }) => $.evolve({ preferences }).run(SavePreferences.make({ preferences })),
    ToggledTerminal: ($) => {
      const workspaceResult = $.queries.workspace;
      if (!AsyncResult.isSuccess(workspaceResult)) return $.model;
      const main = resolveMain($.model, workspaceResult.value);
      if (main._tag !== "Worktree") return $.model;
      const { path } = main.entry;
      const next = $.evolve({
        terminalDrawers: (paths) => (paths.includes(path) ? paths.filter((item) => item !== path) : [...paths, path]),
      });
      return next.run(saveLayout(next.model));
    },
    ClosedTerminalDrawer: ($, { path }) => {
      const next = $.evolve({ terminalDrawers: (paths) => paths.filter((item) => item !== path) });
      return next.run(saveLayout(next.model));
    },
    ResizedTerminalDrawer: ($, { height }) =>
      $.evolve({
        terminalHeight: Math.round(Math.min(MAX_TERMINAL_HEIGHT, Math.max(MIN_TERMINAL_HEIGHT, height))),
      }),
    SelectedTerminal: ($, { path, terminalId }) =>
      $.evolve({
        activeTerminals: (map) => {
          if (terminalId === null) {
            if (!(path in map)) return map;
            const { [path]: _removed, ...rest } = map;
            return rest;
          }
          return { ...map, [path]: terminalId };
        },
      }),
    DismissedSidebarError: ($) => $.evolve({ error: null }),
    FocusedWindow: ($) =>
      AsyncResult.isSuccess($.queries.workspace) && !$.queries.workspace.waiting
        ? $.run(RefreshAllWorktreeGit.make(), PullPrimaryBranches.make())
        : $.model,
  },
  view: (h, model) =>
    withToasts(
      h,
      TooltipProvider(h, {
        props: {},
        view: () =>
          h.div
            // A strip that drags the window takes the pointer from the page, which would send away what it holds out.
            .attr("data-window-drag", model.sidebarPeeking || model.sidePanelPeeking ? "off" : undefined)
            // `clip`, not `hidden`: scrolling to a tab of a panel that is still outside the window would scroll the app.
            .class("relative @container flex h-full overflow-clip bg-bg")
            .children(sidebar(h, model), pane(h, model), settingsDialog(h, model)),
      }),
    ),
}).pipe(
  // The toast stack is the app's own UI, not a domain service: every mount of the app gets it.
  Component.provide(Layer.provideMerge(ShowToast.layer, Toaster.layer)),
);

const AppDomainLive = Layer.mergeAll(
  // One feed for both, so every thread on screen follows the workspace's connection.
  Layer.mergeAll(
    LiveWorkspace.layer.pipe(Layer.provide(HiramakeEvents.layer.pipe(Layer.provide(HiramakeClient.layer)))),
    LiveThread.layer.pipe(Layer.provide(HiramakeClient.layer)),
  ).pipe(Layer.provide(EventFeed.layer)),
  ProviderModels.layer.pipe(Layer.provide(HiramakeClient.layer)),
  WorktreeGitStatus.layer.pipe(Layer.provide(HiramakeClient.layer)),
  WorktreeGitBranchChanges.layer.pipe(Layer.provide(HiramakeClient.layer)),
  WorktreeGitDiff.layer.pipe(Layer.provide(HiramakeClient.layer)),
  WorktreeFileList.layer.pipe(Layer.provide(HiramakeClient.layer)),
  WorktreeFileContent.layer.pipe(Layer.provide(HiramakeClient.layer)),
  StartGitAction.layer.pipe(Layer.provide(HiramakeClient.layer)),
  PushBranch.layer.pipe(Layer.provide(HiramakeClient.layer)),
  MergeFromBase.layer.pipe(Layer.provide(HiramakeClient.layer)),
  MergeIntoBase.layer.pipe(Layer.provide(HiramakeClient.layer)),
  RefreshWorktreeGit.layer,
  RefreshAllWorktreeGit.layer,
  PullPrimaryBranches.layer.pipe(Layer.provide(HiramakeClient.layer)),
  WorktreeTerminals.layer.pipe(Layer.provide(HiramakeClient.layer)),
  CreateTerminal.layer.pipe(Layer.provide(HiramakeClient.layer)),
  CloseTerminal.layer.pipe(Layer.provide(HiramakeClient.layer)),
  AddProject.layer.pipe(Layer.provide(HiramakeClient.layer)),
  RemoveProject.layer.pipe(Layer.provide(HiramakeClient.layer)),
  CreateWorktree.layer.pipe(Layer.provide(HiramakeClient.layer)),
  RemoveWorktree.layer.pipe(Layer.provide(HiramakeClient.layer)),
  DiscardWorktree.layer.pipe(Layer.provide(HiramakeClient.layer)),
  RunWorktreeSetup.layer.pipe(Layer.provide(HiramakeClient.layer)),
  ConfirmRemoveProject.layer,
  ConfirmRemoveWorktree.layer,
  ConfirmDeleteThread.layer,
  DeleteThread.layer.pipe(Layer.provide(HiramakeClient.layer)),
  PickDirectory.layer.pipe(Layer.provide(HiramakeClient.layer)),
  OpenInEditor.layer.pipe(Layer.provide(HiramakeClient.layer)),
  OpenInTerminal.layer.pipe(Layer.provide(HiramakeClient.layer)),
  CopyText.layer,
  SavePreferences.layer,
  SaveOpenTabs.layer,
  SaveLayout.layer,
);

export const App = AppNoDeps.pipe(Component.provide(AppDomainLive));
