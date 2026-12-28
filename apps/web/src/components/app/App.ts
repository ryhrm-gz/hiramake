import { Layer, Ref, Schema, Stream, Struct } from "effect";
import { AsyncResult } from "effect/reactivity";
import { Command, Component, Subscription } from "effect/ui";
import { Html, HtmlSubscription } from "effect/ui/html";
import { Button, Toaster, TooltipProvider } from "effect/ui/kit";
import {
  formatForwardedReply,
  type GitAction,
  placeAt,
  projectName,
  type RunName,
  runNameOf,
  type WorkspaceState,
} from "@hiramake/protocol";
import { HiramakeClient } from "../../services/HiramakeClient";
import { HiramakeEvents } from "../../services/HiramakeEvents";
import { EventFeed } from "../../services/EventFeed";
import {
  AddProject,
  AddProjectResult,
  ChangeProjectIcon,
  type CommandError,
  ConfirmDeleteThread,
  ConfirmInitGit,
  ConfirmRemoveProject,
  ConfirmRemoveWorktree,
  ConfirmSkipTeardown,
  CopyText,
  CreateProject,
  CreateWorktree,
  DeleteThread,
  DiscardWorktree,
  MarkThreadRead,
  OpenInEditor,
  OpenInTerminal,
  PickDirectory,
  PickNewFolder,
  RemoveProject,
  RenameProject,
  RemoveWorktree,
  RunWorktreeSetup,
  SendGitAction,
  ShowToast,
  WorktreeRemovalResult,
} from "../../services/Commands";
import { FilesPanelNoDeps } from "../files/FilesPanel";
import { GitDiffPanelNoDeps } from "../git/GitDiffPanel";
import { type GitOperation, isGitAction } from "../git/lib/gitOperations";
import { WorktreeFileContent, WorktreeFileList } from "../../services/FileQueries";
import {
  MergeFromBase,
  MergeIntoBase,
  PullMainWorktrees,
  PushBranch,
  RefreshAllWorktreeGit,
  RefreshWorktreeGit,
  ThreadTurnChanges,
  WorktreeGitBranchChanges,
  WorktreeGitDiff,
  WorktreeGitStatus,
} from "../../services/GitQueries";
import {
  CancelAutoMerge,
  ConfirmMergePullRequest,
  LivePullRequest,
  MarkPullRequestReady,
  MergePullRequest,
  type PullRequestMerge,
  RefreshAllPullRequests,
  RefreshPullRequest,
  RerunFailedChecks,
} from "../../services/PullRequestQueries";
import { PullRequestsToOpen } from "../../services/PullRequestsToOpen";
import { LiveThread } from "../../state/LiveThread";
import { LiveWorkspace } from "../../state/LiveWorkspace";
import { NewThreadPanel } from "../thread/NewThreadPanel";
import { PullRequestPanelNoDeps } from "../pull-request/PullRequestPanel";
import { buildResourcePanelProps } from "../resources/lib/ResourcePanelModel";
import { ResourcePanelNoDeps } from "../resources/ResourcePanel";
import { ProviderModels, RefreshProviderModels } from "../../services/ProviderQueries";
import { LiveResources } from "../../services/ResourceQueries";
import { SaveLayout } from "../../services/LayoutStore";
import { SaveOpenTabs } from "../../services/OpenTabsStore";
import { AddPassageComment } from "../../services/PassageComments";
import { ShownWorktree } from "../../services/ShownWorktree";
import { ThreadsToOpen } from "../../services/ThreadsToOpen";
import { WindowInFront } from "../../services/WindowInFront";
import { MIN_PANE_WIDTH, SidePanelTab, TerminalTab } from "@hiramake/protocol/window";
import { Layout } from "../../state/Layout";
import { OpenTabs, type Tab, type WorktreeTabs } from "../../state/OpenTabs";
import { CloseTerminal, OpenTerminal, StartRun, StopRun, WorktreeTerminals } from "../../services/TerminalQueries";
import { RunPanelNoDeps } from "../terminal/RunPanel";
import { TerminalPanelNoDeps } from "../terminal/TerminalPanel";
import { ThreadPanel } from "../thread/ThreadPanel";
import { withToasts } from "../kit/Toasts";
import {
  basenameOf,
  catalogForProvider,
  findWorktree,
  isThreadArchived,
  isThreadVisible,
  projectCwdOf,
  runningGitAction,
  delegatesOf,
  isAtWork,
  isBranchBeingNamed,
  threadsForWorktree,
  threadTitle,
  type WorktreeEntry,
  worktreeOf,
} from "../../state/WorkspaceState";
import { AppMessage, AppModel, initialModel } from "./lib/AppModel";
import { CenterState, LoadingState, PanelError } from "../kit/CenterState";
import { GitButtonNoDeps } from "./GitButton";
import { currentWorktreePath, isConnected, isUnusedWorktree, resolveWorktree, type WorkspaceResult } from "./lib/selection";
import { buildSidebarState, SidebarNoDeps } from "./Sidebar";
import { closePanelTab, openPanelTab, panelTabsOf } from "./lib/SidePanelModel";
import { PanelButtonsNoDeps } from "./PanelButtons";
import { SidePanelLauncher, SidePanelNoDeps } from "./SidePanel";
import { buildThreadHistoryProps, ThreadHistory } from "./ThreadHistory";
import {
  activeTabOf,
  effectiveTabs,
  fullTabOrder,
  materialize,
  moveItem,
  openFirstTabs,
  openThreadTab,
  removeTab,
  replaceInOrder,
  replaceTab,
  setTabs,
  tabKey,
  withoutLostThreads,
} from "./lib/tabs";
import { buildTabBarState, WorktreeViewNoDeps } from "./WorktreeView";
import { WorktreeSetupBannerNoDeps } from "./WorktreeSetupBanner";
import { buttonClass } from "../kit/lib/styles";
import { mentionableModels } from "../thread/lib/modelMenu";
import { threadNames } from "../thread/lib/threadNames";

/** The props of a child that has no keys. */
const unreachable = (): never => {
  throw new Error("unreachable");
};

const AppDef = Html.component({
  name: "App",
  props: Schema.Struct({
    /** What was saved when the app started; from then on the Model has them. */
    openTabs: Schema.optional(OpenTabs),
    layout: Schema.optional(Layout),
    /** The user's home folder, shown as `~` in paths. */
    homeDir: Schema.optional(Schema.String),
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
        panels: Component.childMany(ThreadPanel, { keys: [], props: unreachable }),
        newThreads: Component.childMany(NewThreadPanel, { keys: [], props: unreachable }),
        files: Component.childMany(FilesPanelNoDeps, { keys: [], props: unreachable }),
        changes: Component.childMany(GitDiffPanelNoDeps, { keys: [], props: unreachable }),
        pullRequests: Component.childMany(PullRequestPanelNoDeps, { keys: [], props: unreachable }),
      };
    }
    const workspace = workspaceResult.value;
    const connected = !workspaceResult.waiting;
    const providerModelsResult = $.queries.providerModels;
    const providerCatalog = AsyncResult.isSuccess(providerModelsResult)
      ? providerModelsResult.value.providers
      : undefined;
    const modelsLoading = AsyncResult.isInitial(providerModelsResult) || providerModelsResult.waiting;
    const mentionable = mentionableModels(workspace.settings.agents, providerCatalog);
    const threads = threadNames(workspace);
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
    const shownPath = current !== null && current !== "loading" ? current.path : null;
    const shownPanelTab = shownPath === null ? null : panelTabShown($.model, shownPath);
    return {
      panels: Component.childMany<typeof ThreadPanel, AppMessage>(ThreadPanel, {
        keys: threadKeys,
        props: (id) => {
          const thread = workspace.threads.get(id)!;
          return {
            thread,
            branch: worktreeOf(workspace, thread)?.branch ?? null,
            branchNaming: isBranchBeingNamed(workspace, thread.worktreeId),
            homeDir: $.props.homeDir ?? null,
            connected,
            archived: isThreadArchived(workspace, thread),
            agentSettings: workspace.settings.agents[thread.provider],
            providerCatalog: catalogForProvider(providerCatalog, thread.provider) ?? null,
            modelsLoading,
            mentionable,
            threads,
            delegates: delegatesOf(workspace, thread),
          };
        },
        onEmit: {
          OpenedThread: ({ threadId }) => AppMessage.OpenedMentionedThread({ threadId }),
          Forwarded: (reply) => AppMessage.ForwardedReply(reply),
        },
      }),
      newThreads: Component.childMany<typeof NewThreadPanel, AppMessage>(NewThreadPanel, {
        keys: Array.from(composers.keys()),
        props: (id) => {
          const entry = composers.get(id)!;
          return {
            id,
            cwd: entry.path,
            homeDir: $.props.homeDir ?? null,
            branch: entry.branch,
            branchNaming: isBranchBeingNamed(workspace, entry.worktreeId),
            connected,
            gitAction: gitActionFor($.model, entry.path, id),
            agentsSettings: workspace.settings.agents,
            providerCatalog,
            modelsLoading,
            threads,
          };
        },
        onEmit: {
          Started: ({ threadId, draftLeft }, tabId) => AppMessage.StartedNewThread({ tabId, threadId, draftLeft }),
          FailedGitAction: (_event, tabId) => AppMessage.FailedStartGitAction({ tabId }),
        },
      }),
      files: Component.childMany(FilesPanelNoDeps, {
        keys: worktreePaths,
        props: (path) => ({ path, connected, active: path === shownPath && shownPanelTab === "files" }),
      }),
      changes: Component.childMany<typeof GitDiffPanelNoDeps, AppMessage>(GitDiffPanelNoDeps, {
        keys: worktreePaths,
        props: (path) => {
          const tab = tabToWriteIn($.model, workspace, path);
          return {
            path,
            connected,
            active: path === shownPath && shownPanelTab === "changes",
            composer: tab === null ? null : tabKey(tab),
            threadId: shownThreadIn($.model, path),
          };
        },
        onEmit: {
          Commented: ({ passage, comment, send }, path) =>
            AppMessage.CommentedOnChanges({ path, comment: { passage, comment, send } }),
        },
      }),
      pullRequests: Component.childMany<typeof PullRequestPanelNoDeps, AppMessage>(PullRequestPanelNoDeps, {
        keys: worktreePaths,
        props: (path) => ({ path, connected, running: gitOperationIn($.model, workspace, path) }),
        onEmit: {
          PickedOperation: ({ operation }, path) => AppMessage.PickedGitOperation({ path, operation }),
          PickedMerge: ({ merge }, path) => AppMessage.PickedMergePullRequest({ path, merge }),
        },
      }),
    };
  },
});

/** The worktree's active tab, if a message can be written in it. */
/** The thread in the worktree's active tab, or null where that is a composer for a new one. */
const shownThreadIn = (model: AppModel, path: string): string | null => {
  const active = activeTabOf(effectiveTabs(model.tabs, path));
  return active?._tag === "Thread" ? active.threadId : null;
};

const tabToWriteIn = (model: AppModel, workspace: WorkspaceState, path: string): Tab | null => {
  const active = activeTabOf(effectiveTabs(model.tabs, path));
  if (active === undefined || active._tag === "NewThread") return active ?? null;
  const thread = workspace.threads.get(active.threadId);
  return thread !== undefined && isThreadVisible(workspace, thread) && !isThreadArchived(workspace, thread)
    ? active
    : null;
};

/** Whether the side panel has the whole pane, and its tabs are in one bar with the threads'. */
const isPanelFull = (model: AppModel): boolean => model.sidePanelOpen && model.sidePanelFull;

/** The keys of all tabs in that bar, from its start. */
const fullTabOrderOf = (model: AppModel, path: string): ReadonlyArray<string> =>
  fullTabOrder(
    model.fullTabOrders[path],
    effectiveTabs(model.tabs, path).items.map(tabKey),
    panelTabsOf(model.sidePanelTabs, path).items,
  );

/** The thread that the user has before them: on screen, in a window that is in front. */
const watchedThreadOf = (model: AppModel, workspace: WorkspaceState): string | null => {
  const shown = resolveWorktree(model, workspace);
  if (!model.windowInFront || shown === null || shown === "loading") return null;
  if (isPanelFull(model) && model.sidePanelInFront) return null;
  const active = activeTabOf(effectiveTabs(model.tabs, shown.path));
  return active?._tag === "Thread" ? active.threadId : null;
};

/** The tab of the worktree's side panel that is on screen, if any is. */
const panelTabShown = (model: AppModel, path: string): SidePanelTab | null =>
  model.sidePanelShown && (!model.sidePanelFull || model.sidePanelInFront)
    ? panelTabsOf(model.sidePanelTabs, path).active
    : null;

/** The run commands that can be started in the worktree. */
const runCommandsOf = (workspace: WorkspaceState, path: string): ReadonlyArray<RunName> =>
  (placeAt(workspace, path)?.project.commands.runs ?? []).filter(({ command }) => command !== "").map(runNameOf);

/** Whether a project is on its way, from its folder's dialog until it is on the list. */
const isAddingProject = (h: Pick<Html.H<AppMessage>, "isRunning">): boolean =>
  h.isRunning(PickNewFolder) ||
  h.isRunning(CreateProject) ||
  h.isRunning(PickDirectory) ||
  h.isRunning(ConfirmInitGit) ||
  h.isRunning(AddProject);

/** The window's sidebar. The page only makes room for it (`--sidebar-width`). */
const sidebar = AppDef.fragment((h, model: AppModel) => {
  const workspaceResult = h.queries.workspace;
  const shown = AsyncResult.isSuccess(workspaceResult) ? resolveWorktree(model, workspaceResult.value) : null;
  return SidebarNoDeps(h, {
    props: buildSidebarState({
      model,
      workspaceResult,
      activePath: shown !== null && shown !== "loading" ? shown.path : null,
      watchedThread: AsyncResult.isSuccess(workspaceResult) ? watchedThreadOf(model, workspaceResult.value) : null,
      addingProject: isAddingProject(h),
      removingProject: h.isRunning(RemoveProject),
      confirmingRemoval:
        h.isRunning(ConfirmRemoveProject) || h.isRunning(ConfirmRemoveWorktree) || h.isRunning(ConfirmSkipTeardown),
    }),
    onEmit: {
      ClickedCreateProject: () => AppMessage.ClickedCreateProject(),
      ClickedAddExistingProject: () => AppMessage.ClickedAddExistingProject(),
      DismissedError: () => AppMessage.DismissedSidebarError(),
      ToggledProject: ({ cwd, open }) => AppMessage.ToggledProject({ cwd, open }),
      ClickedCreateWorktree: ({ projectCwd }) => AppMessage.ClickedCreateWorktree({ projectCwd }),
      RenamedProject: ({ cwd, name }) => AppMessage.RenamedProject({ cwd, name }),
      ClickedRemoveProject: ({ cwd }) => AppMessage.ClickedRemoveProject({ cwd }),
      PickedProjectIcon: ({ cwd, icon }) => AppMessage.PickedProjectIcon({ cwd, icon }),
      SelectedWorktree: ({ path }) => AppMessage.SelectedWorktree({ path }),
      ClickedRemoveWorktree: ({ path }) => AppMessage.ClickedRemoveWorktree({ path }),
      ClickedOpenInEditor: ({ path }) => AppMessage.ClickedOpenInEditor({ path }),
      ClickedOpenInTerminal: ({ path }) => AppMessage.ClickedOpenInTerminal({ path }),
      ClickedCopyPath: ({ path }) => AppMessage.ClickedCopyWorktreePath({ path }),
      ClickedRunSetup: ({ path }) => AppMessage.ClickedRunWorktreeSetup({ path }),
    },
  });
});

/**
 * What is right of the sidebar, up to the window's top. Each part keeps its content below the toolbar
 * (`--toolbar-height`).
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
    .class("relative flex-1 min-w-0 flex")
    .children(mainPane(h, model), ...sidePanel(h, model)),
);

/**
 * ```
 * main main-pane
 * └─ worktreePane | LoadingState | CenterState (offline) | noProjects
 * ```
 */
const mainPane = AppDef.fragment((h, model: AppModel) => {
  return h.main.class("flex-1 min-w-0 pt-(--toolbar-height) flex flex-col overflow-hidden").children(
    AsyncResult.match(h.queries.workspace, {
      onInitial: () => LoadingState(h, "サーバーに接続中…"),
      onFailure: () =>
        CenterState(h, {
          heading: "サーバーに接続できません",
          text: "hiramake を終了して、もう一度開いてください。",
          alert: true,
        }),
      onSuccess: ({ value }) => {
        const entry = resolveWorktree(model, value);
        if (entry === null) return noProjects(h);
        return entry === "loading"
          ? LoadingState(h, "読み込み中…")
          : worktreePane(h, model, value, entry);
      },
    }),
  );
});

/** The shown worktree: its tabs, and the active one's panel, also of the side panel's while it is full. */
const worktreePane = AppDef.fragment((h, model: AppModel, workspace: WorkspaceState, entry: WorktreeEntry) => {
  const tabs = effectiveTabs(model.tabs, entry.path);
  const active = activeTabOf(tabs);
  const panel = isPanelFull(model)
    ? {
        tabs: panelTabsOf(model.sidePanelTabs, entry.path),
        front: model.sidePanelInFront,
        order: fullTabOrderOf(model, entry.path),
      }
    : null;
  return WorktreeViewNoDeps(h, {
    key: `worktree:${entry.path}`,
    props: buildTabBarState({
      entry,
      workspace,
      tabs,
      active,
      panel,
      watchedThread: watchedThreadOf(model, workspace),
    }),
    slots: {
      content:
        panel?.front === true
          ? [sidePanelContent(h, model, workspace, entry)]
          : [worktreeSetupBanner(h, model, entry), activePanel(h, workspace, active)],
    },
    onEmit: {
      SelectedTab: ({ key }) => AppMessage.SelectedTab({ key }),
      MovedTab: ({ key, to }) => AppMessage.MovedTab({ key, to }),
      ClosedTab: ({ key }) => AppMessage.ClosedTab({ key }),
      ClickedNewTab: () => AppMessage.ClickedNewTab(),
      ClickedReplaceThread: () => AppMessage.ClickedReplaceThread(),
      ClickedNewTerminal: () => AppMessage.ClickedNewTerminal(),
      SelectedPanelTab: ({ tab }) => AppMessage.SelectedSidePanelTab({ tab }),
      ClosedPanelTab: ({ tab }) => AppMessage.ClosedSidePanelTab({ path: entry.path, tab }),
    },
  });
});

/** One of the worktree's terminals. */
const terminalPanel = AppDef.fragment((h, model: AppModel, path: string, tab: TerminalTab) =>
  TerminalPanelNoDeps(h, {
    key: tab,
    props: {
      terminalId: tab,
      cwd: path,
      connected: isConnected(h.queries.workspace),
      takesKeyboard: model.terminalTakesKeyboard,
    },
    onEmit: { Exited: () => AppMessage.ClosedSidePanelTab({ path, tab }) },
    fallback: () => PanelError(h, "ターミナル"),
  }),
);

/** The output of the project's run commands in the worktree. */
const runPanel = AppDef.fragment((h, model: AppModel, workspace: WorkspaceState, path: string) => {
  const commands = runCommandsOf(workspace, path);
  return RunPanelNoDeps(h, {
    key: `run:${path}`,
    props: {
      path,
      connected: isConnected(h.queries.workspace),
      commands,
      picked: model.pickedRuns[path] ?? null,
      starting: commands.flatMap(({ runId }) => (h.isRunning(StartRun, { cwd: path, runId }) ? [runId] : [])),
    },
    onEmit: {
      Picked: ({ runId }) => AppMessage.PickedRun({ path, runId }),
      ClickedStart: ({ runId }) => AppMessage.ClickedStartRun({ path, runId }),
      ClickedStop: ({ terminalId }) => AppMessage.ClickedStopRun({ path, terminalId }),
    },
    fallback: () => PanelError(h, "実行"),
  });
});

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

/** What git can do in the worktree, as a button in the toolbar after its tabs. */
const gitButton = AppDef.fragment((h, model: AppModel, workspace: WorkspaceState, { path }: WorktreeEntry) =>
  GitButtonNoDeps(h, {
    key: `git:${path}`,
    props: { path, connected: isConnected(h.queries.workspace), running: gitOperationIn(model, workspace, path) },
    onEmit: {
      PickedOperation: ({ operation }) => AppMessage.PickedGitOperation({ path, operation }),
      PickedMerge: ({ merge }) => AppMessage.PickedMergePullRequest({ path, merge }),
    },
  }),
);

/** The side panel right of the main pane, unless it is full. With no worktree there is none. */
const sidePanel = AppDef.fragment((h, model: AppModel) => {
  const workspaceResult = h.queries.workspace;
  if (!AsyncResult.isSuccess(workspaceResult)) return [];
  const entry = resolveWorktree(model, workspaceResult.value);
  if (entry === "loading" || entry === null) return [];
  const { path } = entry;
  return [
    !model.sidePanelFull &&
      SidePanelNoDeps(h, {
        key: "side-panel",
        props: {
          open: model.sidePanelOpen,
          tabs: panelTabsOf(model.sidePanelTabs, path),
          width: model.sidePanelWidth,
        },
        slots: { content: [sidePanelContent(h, model, workspaceResult.value, entry)] },
        onEmit: {
          ClickedNewTerminal: () => AppMessage.ClickedNewTerminal(),
          SelectedTab: ({ tab }) => AppMessage.SelectedSidePanelTab({ tab }),
          ClosedTab: ({ tab }) => AppMessage.ClosedSidePanelTab({ path, tab }),
          Resized: ({ width }) => AppMessage.ResizedSidePanel({ width }),
          FinishedResizing: () => AppMessage.FinishedResizing(),
          Closed: () => AppMessage.ClosedSidePanel(),
        },
      }),
    PanelButtonsNoDeps(h, {
      key: "panel-buttons",
      props: {
        open: model.sidePanelOpen,
        full: model.sidePanelFull,
        path,
        connected: isConnected(workspaceResult),
        commands: runCommandsOf(workspaceResult.value, path),
      },
      onEmit: {
        Toggled: () => AppMessage.ToggledSidePanel(),
        ToggledFull: () => AppMessage.ToggledFullSidePanel(),
        ToggledTerminal: () => AppMessage.ToggledTerminal(),
        ClickedStartRun: ({ runId }) => AppMessage.ClickedStartRun({ path, runId }),
        ClickedStopRun: ({ terminalId }) => AppMessage.ClickedStopRun({ path, terminalId }),
      },
    }),
    gitButton(h, model, workspaceResult.value, entry),
  ];
});

/** What the side panel's tab shows of the worktree. */
const sidePanelContent = AppDef.fragment((h, model: AppModel, workspace: WorkspaceState, entry: WorktreeEntry) => {
  const { path } = entry;
  const { active } = panelTabsOf(model.sidePanelTabs, path);
  switch (active) {
    case null:
      return SidePanelLauncher(h, (kind) =>
        kind === "terminal" ? AppMessage.ClickedNewTerminal() : AppMessage.SelectedSidePanelTab({ tab: kind }),
      );
    case "changes":
      return h.children.changes(path, { fallback: () => PanelError(h, "変更") });
    case "pullRequest":
      return h.children.pullRequests(path, { fallback: () => PanelError(h, "プルリクエスト") });
    case "files":
      return h.children.files(path, { fallback: () => PanelError(h, "ファイル") });
    case "history": {
      const active = activeTabOf(effectiveTabs(model.tabs, path));
      return ThreadHistory(h, {
        key: `history:${path}`,
        props: buildThreadHistoryProps(workspace, entry, {
          shownThreadId: active?._tag === "Thread" ? active.threadId : null,
          canDelete: isConnected(h.queries.workspace) && !h.isRunning(ConfirmDeleteThread),
          watchedThread: watchedThreadOf(model, workspace),
        }),
        onEmit: {
          OpenedThread: ({ threadId }) => AppMessage.OpenedHistoryThread({ threadId }),
          ClickedDelete: ({ threadId }) => AppMessage.ClickedDeleteThread({ threadId }),
        },
      });
    }
    case "run":
      return runPanel(h, model, workspace, path);
    case "resources":
      // One for all worktrees, so that it stays as it is when another is shown.
      return ResourcePanelNoDeps(h, {
        key: "resources",
        props: buildResourcePanelProps(workspace, model.sidePanelTabs, isConnected(h.queries.workspace)),
        fallback: () => PanelError(h, "リソース"),
      });
    default:
      return terminalPanel(h, model, path, active);
  }
});

/** The bound child panel of the active tab: a thread or a new-thread composer. */
const activePanel = AppDef.fragment((h, workspace: WorkspaceState, active: Tab | undefined) => {
  if (active === undefined) return null;
  if (active._tag === "NewThread") {
    return h.children.newThreads(active.id, { fallback: () => PanelError(h, "新しいスレッド") });
  }
  if (!workspace.threads.has(active.threadId)) {
    return LoadingState(h, "スレッドを開始中…");
  }
  return h.children.panels(active.threadId, { fallback: () => PanelError(h, "このスレッド") });
});

/** The empty workspace, with the ways to add the first project. */
const noProjects = AppDef.fragment((h) => {
  const disabled = !isConnected(h.queries.workspace) || isAddingProject(h);
  return CenterState(h, {
    heading: "プロジェクトがまだありません",
    text: "プロジェクトを作成するか、既存のフォルダを選択して、スレッドを始めましょう。",
  }).children(
    h.div
      .class("mt-2 flex flex-wrap justify-center gap-2")
      .children(
        Button(h, { props: { disabled }, onPress: AppMessage.ClickedCreateProject() })
          .class(buttonClass("primary"))
          .children("プロジェクトを作成…"),
        Button(h, { props: { disabled }, onPress: AppMessage.ClickedAddExistingProject() })
          .class(buttonClass("secondary"))
          .children("既存のフォルダを選択…"),
      ),
  );
});

/** Adds the folder, or tells that it has no repository of its own. */
const addProject = (cwd: string, options: { readonly initGit: boolean }) =>
  AddProject.make({ cwd, ...options }).pipe(
    Command.match({
      onSuccess: AddProjectResult.match({
        Added: ({ cwd, seq }) => AppMessage.SucceededAddProject({ cwd, seq }),
        NeedsGit: ({ cwd, outerRepository }) => AppMessage.FoundFolderWithoutGit({ cwd, outerRepository }),
      }),
      onFailure: (err) => AppMessage.FailedAddProject({ message: err.message }),
    }),
  );

/** Asks whether to remove a worktree and what goes with it. `merged` says that a merged pull request has all its work. */
const confirmRemoveWorktree = (workspace: WorkspaceState, entry: WorktreeEntry, { merged }: { merged: boolean }) =>
  Command.map(
    ConfirmRemoveWorktree.make({
      branch: entry.branch ?? basenameOf(entry.path),
      threadCount: threadsForWorktree(workspace, entry).length,
      deleteThreads: workspace.settings.deleteThreadsWithWorktree,
      deleteBranch: workspace.settings.deleteBranchWithWorktree,
      merged,
    }),
    (confirmed) => AppMessage.CompletedConfirmRemoveWorktree({ path: entry.path, confirmed }),
  );

/** What becomes of the worktree at `path` once its removal is over. */
const removalOver = (path: string) =>
  Command.match({
    onSuccess: WorktreeRemovalResult.match({
      Removed: ({ branchError }) => AppMessage.SucceededRemoveWorktree({ path, branchError }),
      InUse: ({ use }) => AppMessage.KeptWorktree({ path, use }),
      TeardownFailed: ({ message, output }) => AppMessage.FailedTeardown({ path, message, output }),
    }),
    onFailure: (err: CommandError) => AppMessage.FailedRemoveWorktree({ path, message: err.message }),
  });

const removeWorktree = (path: string, options: { readonly skipTeardown: boolean }) =>
  RemoveWorktree.make({ path, ...options }).pipe(removalOver(path));

/** Removes a worktree that was closed before any message was sent in it, unless the server finds work in it. */
const discardWorktree = (path: string) =>
  DiscardWorktree.make({ path }).pipe(removalOver(path));

/** The git operation on its way in the worktree at `path`. Only one is at a time. */
const gitOperationIn = (model: AppModel, workspace: WorkspaceState, path: string): GitOperation | null =>
  model.removingWorktrees.includes(path)
    ? "removeWorktree"
    : (model.gitOperations[path]?.operation ?? runningGitAction(workspace, path));

/** Whether a git operation can begin in the worktree at `path`: none is on its way there, and the server is. */
const canStartGitOperation = (
  model: AppModel,
  workspace: AsyncResult.AsyncResult<WorkspaceState, unknown>,
  path: string,
): workspace is AsyncResult.Success<WorkspaceState, never> =>
  AsyncResult.isSuccess(workspace) && !workspace.waiting && gitOperationIn(model, workspace.value, path) === null;

/** The git action that the composer of the tab `tabId` is to start a thread for. */
const gitActionFor = (model: AppModel, path: string, tabId: string): GitAction | null => {
  const picked = model.gitOperations[path];
  return picked?.tabId === tabId && isGitAction(picked.operation) ? picked.operation : null;
};

/** `operations` without the one that the composer of the tab `tabId` starts a thread for. */
const withoutComposer = (operations: AppModel["gitOperations"], tabId: string): AppModel["gitOperations"] =>
  Object.fromEntries(Object.entries(operations).filter(([, picked]) => picked.tabId !== tabId));

const sendGitAction = (path: string, threadId: string, action: GitAction) =>
  SendGitAction.make({ threadId, action }).pipe(
    Command.match({
      onSuccess: () => AppMessage.SucceededSendGitAction({ path }),
      onFailure: (err) => AppMessage.FailedGitOperation({ path, message: err.message }),
    }),
  );

/** Those that need nothing but git and the worktree's path. */
type LocalOperation = "push" | "mergeIntoBase" | "mergeFromBase";

/** A push and the merges run git as it is. */
const runGitOperation = (path: string, operation: LocalOperation) => {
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
  }
};

const mergePullRequest = (path: string, merge: PullRequestMerge) =>
  MergePullRequest.make({ path, merge }).pipe(
    Command.match({
      onSuccess: ({ merged }) => AppMessage.SucceededMergePullRequest({ path, merge, merged }),
      onFailure: (err) => AppMessage.FailedGitOperation({ path, message: err.message }),
    }),
    // Until it is read again, it would look as if it could be merged once more.
    Command.afterRefetch("5 seconds"),
  );

const withoutPath = <A>(map: Readonly<Record<string, A>>, path: string): Readonly<Record<string, A>> =>
  Object.fromEntries(Object.entries(map).filter(([key]) => key !== path));

/** What changes to show another worktree. `pendingSeq` is when one that was just made arrives. */
const selectWorktree = (path: string | null, pendingSeq: number | null = null) => ({
  selectedWorktree: path,
  pendingSeq,
  terminalTakesKeyboard: false,
});

/** What changes to show the thread, in whatever worktree it is; null once it is gone. */
const showThread = (
  model: AppModel,
  workspaceResult: WorkspaceResult,
  threadId: string,
): Partial<AppModel> | null => {
  if (!AsyncResult.isSuccess(workspaceResult)) return null;
  const workspace = workspaceResult.value;
  const thread = workspace.threads.get(threadId);
  // It may have been deleted since, or its project removed.
  if (thread === undefined || !isThreadVisible(workspace, thread)) return null;
  // One kept from a removed worktree is in the history of the project's folder.
  const path = worktreeOf(workspace, thread)?.path ?? workspace.projects.get(thread.projectId)!.cwd;
  const current = currentWorktreePath(model, workspaceResult);
  return {
    tabs: openThreadTab(current === path ? model.tabs : materialize(model.tabs, current), path, threadId),
    sidePanelInFront: false,
    ...selectWorktree(path),
  };
};

/** What changes to open a tab at the worktree's end where a thread is to be started. */
const showNewTab = (model: AppModel, path: string): { readonly id: string; readonly changes: Partial<AppModel> } => {
  const id = `new-${model.nextTabId}`;
  const { items } = effectiveTabs(model.tabs, path);
  return {
    id,
    changes: {
      tabs: setTabs(model.tabs, path, { items: [...items, { _tag: "NewThread", id }], active: id }),
      sidePanelInFront: false,
      nextTabId: model.nextTabId + 1,
    },
  };
};

/** The worktree's threads that run, or whose last turn ended without the user having seen it. */
const threadsToSee = (workspace: WorkspaceState, path: string): ReadonlyArray<string> => {
  const entry = findWorktree(workspace, path);
  return entry === undefined
    ? []
    : threadsForWorktree(workspace, entry)
        .filter((thread) => thread.delegatedBy === null && (isAtWork(thread) || thread.unread))
        .map(({ threadId }) => threadId);
};

const isTerminalTab = Schema.is(TerminalTab);

/** What changes to have the side panel show the tab, opened if it isn't yet. */
const showPanelTab = (model: AppModel, path: string, tab: SidePanelTab): Partial<AppModel> => ({
  sidePanelOpen: true,
  sidePanelShown: true,
  sidePanelInFront: true,
  terminalTakesKeyboard: true,
  sidePanelTabs: openPanelTab(model.sidePanelTabs, path, tab),
  lastTerminals: isTerminalTab(tab) ? { ...model.lastTerminals, [path]: tab } : model.lastTerminals,
});

/** `showPanelTab` for a terminal that is new. Its shell starts once the tab is there (`TerminalPanel`). */
const showNewTerminal = (model: AppModel, path: string): Partial<AppModel> => ({
  ...showPanelTab(model, path, `terminal-${model.nextTerminal}`),
  nextTerminal: model.nextTerminal + 1,
});

const closeTerminal = (path: string, tab: TerminalTab) =>
  CloseTerminal.make({ terminalId: tab, cwd: path }).pipe(
    Command.match({
      onSuccess: () => AppMessage.SucceededCloseTerminal(),
      onFailure: (err) => AppMessage.FailedCloseTerminal({ path, tab, message: err.message }),
    }),
  );

/** Keeps the Model's tabs for the next start. Run it wherever the user opens, closes, picks or moves one. */
const saveOpenTabs = (model: AppModel) =>
  SaveOpenTabs.make({ openTabs: Struct.pick(model, Struct.keys(OpenTabs.fields)) });

/** Keeps the Model's layout for the next start. Run it wherever the user changes a field of `Layout`. */
const saveLayout = (model: AppModel) => SaveLayout.make({ layout: Struct.pick(model, Struct.keys(Layout.fields)) });

export const AppNoDeps = AppDef.make({
  init: ($) => initialModel($.props.openTabs, $.props.layout),
  subscriptions: ({ model, queries }) => {
    const connected = isConnected(queries.workspace);
    const shown = AsyncResult.isSuccess(queries.workspace) ? resolveWorktree(model, queries.workspace.value) : null;
    const shownPath = shown !== null && shown !== "loading" ? shown.path : null;
    const watched = AsyncResult.isSuccess(queries.workspace) ? watchedThreadOf(model, queries.workspace.value) : null;
    const unread =
      watched !== null &&
      AsyncResult.isSuccess(queries.workspace) &&
      queries.workspace.value.threads.get(watched)?.unread === true;
    return [
      Subscription.make(
        "window-in-front",
        Stream.unwrap(WindowInFront).pipe(Stream.map((inFront) => AppMessage.ChangedWindowInFront({ inFront }))),
      ),
      connected &&
        unread &&
        Subscription.make("unread-thread-watched", watched, (threadId) =>
          Stream.succeed(AppMessage.SawUnreadThread({ threadId })),
        ),
      // It stays there while the server is connected to again, so this is once.
      AsyncResult.isSuccess(queries.workspace) &&
        Subscription.make("workspace-loaded", Stream.succeed(AppMessage.LoadedWorkspace())),
      connected && HtmlSubscription.onWindow("focus", AppMessage.FocusedWindow()),
      // Not before the workspace is there to find the thread in.
      connected &&
        Subscription.make(
          "threads-to-open",
          Stream.unwrap(ThreadsToOpen).pipe(Stream.map((threadId) => AppMessage.PickedNotifiedThread({ threadId }))),
        ),
      connected &&
        Subscription.make(
          "pull-requests-to-open",
          Stream.unwrap(PullRequestsToOpen).pipe(
            Stream.map((path) => AppMessage.PickedNotifiedPullRequest({ path })),
          ),
        ),
      shownPath !== null &&
        Subscription.make("shown-worktree", shownPath, (path) =>
          Stream.fromEffect(ShownWorktree.use((shown) => Ref.set(shown, path))).pipe(Stream.drain),
        ),
    ];
  },
  update: {
    ClickedCreateProject: ($) => {
      if (!isConnected($.queries.workspace)) return $.model;
      return $.evolve({ error: null }).run(
        PickNewFolder.make().pipe(
          Command.match({
            onSuccess: (path) => AppMessage.CompletedPickNewFolder({ path }),
            onFailure: (err) => AppMessage.FailedAddProject({ message: err.message }),
          }),
        ),
      );
    },
    CompletedPickNewFolder: ($, { path }) => {
      if (path === null) return $.model;
      return $.run(
        CreateProject.make({ cwd: path }).pipe(
          Command.match({
            onSuccess: ({ cwd, seq }) => AppMessage.SucceededAddProject({ cwd, seq }),
            onFailure: (err) => AppMessage.FailedAddProject({ message: err.message }),
          }),
        ),
      );
    },
    ClickedAddExistingProject: ($) => {
      if (!isConnected($.queries.workspace)) return $.model;
      return $.evolve({ error: null }).run(
        PickDirectory.make().pipe(
          Command.match({
            onSuccess: (path) => AppMessage.CompletedPickDirectory({ path }),
            onFailure: (err) => AppMessage.FailedAddProject({ message: err.message }),
          }),
        ),
      );
    },
    CompletedPickDirectory: ($, { path }) => (path === null ? $.model : $.run(addProject(path, { initGit: false }))),
    FoundFolderWithoutGit: ($, { cwd, outerRepository }) =>
      $.run(
        Command.map(ConfirmInitGit.make({ name: basenameOf(cwd), outerRepository }), (confirmed) =>
          AppMessage.CompletedConfirmInitGit({ cwd, confirmed }),
        ),
      ),
    CompletedConfirmInitGit: ($, { cwd, confirmed }) =>
      confirmed ? $.run(addProject(cwd, { initGit: true })) : $.model,
    SucceededAddProject: ($, { cwd, seq }) => {
      const current = currentWorktreePath($.model, $.queries.workspace);
      const next = $.evolve({
        tabs: (tabs) => materialize(tabs, current),
        ...selectWorktree(cwd, seq),
        collapsedProjects: (list) => list.filter((item) => item !== cwd),
        error: null,
      });
      return next.run(saveLayout(next.model));
    },
    FailedAddProject: ($, { message }) => $.evolve({ error: message }),
    ClickedRemoveProject: ($, { cwd }) => {
      const workspaceResult = $.queries.workspace;
      if (!isConnected(workspaceResult)) return $.model;
      const project = AsyncResult.isSuccess(workspaceResult) ? placeAt(workspaceResult.value, cwd)?.project : undefined;
      if (project === undefined) return $.model;
      return $.evolve({ error: null }).run(
        Command.map(ConfirmRemoveProject.make({ name: projectName(project) }), (confirmed) =>
          AppMessage.CompletedConfirmRemoveProject({ cwd, confirmed }),
        ),
      );
    },
    CompletedConfirmRemoveProject: ($, { cwd, confirmed }) => {
      if (!confirmed) return $.model;
      return $.run(
        RemoveProject.make({ cwd }).pipe(
          Command.match({
            onSuccess: () => AppMessage.SucceededRemoveProject({ cwd }),
            onFailure: (err) => AppMessage.FailedRemoveProject({ message: err.message }),
          }),
        ),
      );
    },
    SucceededRemoveProject: ($, { cwd }) => {
      const workspaceResult = $.queries.workspace;
      const belongsToProject = (path: string) =>
        path === cwd || (AsyncResult.isSuccess(workspaceResult) && projectCwdOf(workspaceResult.value, path) === cwd);
      const ofOthers = <A>(map: Readonly<Record<string, A>>) =>
        Object.fromEntries(Object.entries(map).filter(([path]) => !belongsToProject(path)));
      const selected = $.model.selectedWorktree;
      const next = $.evolve({
        collapsedProjects: (list) => list.filter((item) => item !== cwd),
        tabs: ofOthers,
        fullTabOrders: ofOthers,
        sidePanelTabs: ofOthers,
        lastTerminals: ofOthers,
        pickedRuns: ofOthers,
        gitOperations: ofOthers,
        ...(selected !== null && belongsToProject(selected) ? selectWorktree(null) : {}),
        error: null,
      });
      return next.run(saveOpenTabs(next.model), saveLayout(next.model));
    },
    FailedRemoveProject: ($, { message }) => $.evolve({ error: message }),
    RenamedProject: ($, { cwd, name }) =>
      $.evolve({ error: null }).run(
        RenameProject.make({ cwd, name }).pipe(
          Command.match({
            onSuccess: () => AppMessage.SucceededRenameProject(),
            onFailure: (err) => AppMessage.FailedRenameProject({ message: err.message }),
          }),
        ),
      ),
    SucceededRenameProject: ($) => $.model,
    FailedRenameProject: ($, { message }) => $.evolve({ error: message }),
    ToggledProject: ($, { cwd, open }) => {
      const next = $.evolve({
        collapsedProjects: (list) => {
          const others = list.filter((item) => item !== cwd);
          return open ? others : [...others, cwd];
        },
      });
      return next.run(saveLayout(next.model));
    },
    PickedProjectIcon: ($, { cwd, icon }) =>
      $.evolve({ error: null }).run(
        ChangeProjectIcon.make({ cwd, icon }).pipe(
          Command.match({
            onSuccess: () => AppMessage.SucceededChangeProjectIcon(),
            onFailure: (err) => AppMessage.FailedChangeProjectIcon({ message: err.message }),
          }),
        ),
      ),
    SucceededChangeProjectIcon: ($) => $.model,
    FailedChangeProjectIcon: ($, { message }) => $.evolve({ error: message }),
    ClickedCreateWorktree: ($, { projectCwd }) => {
      if (!isConnected($.queries.workspace) || $.model.creatingWorktrees.includes(projectCwd)) return $.model;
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
      const current = currentWorktreePath($.model, $.queries.workspace);
      const next = $.evolve({
        creatingWorktrees: (list) => list.filter((item) => item !== projectCwd),
        tabs: (tabs) => materialize(tabs, current),
        ...selectWorktree(path, seq),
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
      return $.evolve({ error: null }).run(confirmRemoveWorktree(workspace, entry, { merged: false }));
    },
    CompletedConfirmRemoveWorktree: ($, { path, confirmed }) => {
      if (!confirmed || $.model.removingWorktrees.includes(path)) return $.model;
      return $.evolve({ removingWorktrees: (list) => [...list, path], error: null }).run(
        removeWorktree(path, { skipTeardown: false }),
      );
    },
    FailedTeardown: ($, { path, message, output }) => {
      const next = $.evolve({ removingWorktrees: (list) => list.filter((item) => item !== path) });
      const workspaceResult = $.queries.workspace;
      if (!AsyncResult.isSuccess(workspaceResult)) return next;
      const entry = findWorktree(workspaceResult.value, path);
      return entry === undefined
        ? next
        : next.run(
            Command.map(
              ConfirmSkipTeardown.make({ branch: entry.branch ?? basenameOf(path), message, output }),
              (confirmed) => AppMessage.CompletedConfirmSkipTeardown({ path, confirmed }),
            ),
          );
    },
    CompletedConfirmSkipTeardown: ($, { path, confirmed }) => {
      if (!confirmed || $.model.removingWorktrees.includes(path)) return $.model;
      return $.evolve({ removingWorktrees: (list) => [...list, path], error: null }).run(
        removeWorktree(path, { skipTeardown: true }),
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
        tabs: (tabs) => withoutPath(tabs, path),
        fullTabOrders: (orders) => withoutPath(orders, path),
        sidePanelTabs: (tabs) => withoutPath(tabs, path),
        lastTerminals: (map) => withoutPath(map, path),
        pickedRuns: (map) => withoutPath(map, path),
        gitOperations: (operations) => withoutPath(operations, path),
        ...(current === path || $.model.selectedWorktree === path ? selectWorktree(projectCwd) : {}),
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
      return entry === undefined
        ? next
        : next.run(confirmRemoveWorktree(workspaceResult.value, entry, { merged: false }));
    },
    FailedRemoveWorktree: ($, { path, message }) =>
      $.evolve({
        removingWorktrees: (list) => list.filter((item) => item !== path),
        error: message,
      }),
    SelectedWorktree: ($, { path }) => {
      const workspaceResult = $.queries.workspace;
      const current = currentWorktreePath($.model, workspaceResult);
      const before = materialize($.model.tabs, current);
      const tabs = AsyncResult.isSuccess(workspaceResult)
        ? openFirstTabs(before, path, threadsToSee(workspaceResult.value, path))
        : before;
      const next = $.evolve({ tabs: () => tabs, ...selectWorktree(path) });
      return tabs === before ? next : next.run(saveOpenTabs(next.model));
    },
    SelectedTab: ($, { key }) => {
      const current = currentWorktreePath($.model, $.queries.workspace);
      if (current === null) return $.model;
      const next = $.evolve({
        tabs: (tabs) => setTabs(tabs, current, { ...effectiveTabs(tabs, current), active: key }),
        sidePanelInFront: false,
      });
      return next.run(saveOpenTabs(next.model));
    },
    MovedTab: ($, { key, to }) => {
      const current = currentWorktreePath($.model, $.queries.workspace);
      if (current === null) return $.model;
      const before = effectiveTabs($.model.tabs, current);
      const isFull = isPanelFull($.model);
      const shown = isFull ? fullTabOrderOf($.model, current) : before.items.map(tabKey);
      const from = shown.indexOf(key);
      if (from < 0) return $.model;
      const order = moveItem(shown, from, to);
      const moved = $.evolve({
        tabs: (tabs) =>
          setTabs(tabs, current, {
            ...before,
            items: before.items.toSorted((a, b) => order.indexOf(tabKey(a)) - order.indexOf(tabKey(b))),
          }),
      });
      if (!isFull) return moved.run(saveOpenTabs(moved.model));
      const panelTabs = panelTabsOf($.model.sidePanelTabs, current);
      const next = moved.evolve({
        fullTabOrders: (orders) => ({ ...orders, [current]: order }),
        // Beside the chat the panel has them in the same order.
        sidePanelTabs: (tabs) => ({
          ...tabs,
          [current]: { ...panelTabs, items: panelTabs.items.toSorted((a, b) => order.indexOf(a) - order.indexOf(b)) },
        }),
      });
      return next.run(saveOpenTabs(next.model), saveLayout(next.model));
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
          fullTabOrders: (orders) => replaceInOrder(orders, current, key, [id]),
          nextTabId: (n) => n + 1,
          gitOperations: (operations) => withoutComposer(operations, key),
        });
        if (!isUnusedWorktree($.queries.workspace, current) || $.model.removingWorktrees.includes(current)) {
          return next.run(saveOpenTabs(next.model));
        }
        const removing = next.evolve({ removingWorktrees: (list) => [...list, current], error: null });
        return removing.run(saveOpenTabs(removing.model), discardWorktree(current));
      }
      const next = $.evolve({
        tabs: (tabs) => setTabs(tabs, current, after),
        fullTabOrders: (orders) => replaceInOrder(orders, current, key, []),
        gitOperations: (operations) => withoutComposer(operations, key),
      });
      return next.run(saveOpenTabs(next.model));
    },
    ClickedNewTab: ($) => {
      const current = currentWorktreePath($.model, $.queries.workspace);
      if (current === null) return $.model;
      const next = $.evolve(showNewTab($.model, current).changes);
      return next.run(saveOpenTabs(next.model));
    },
    ClickedReplaceThread: ($) => {
      const current = currentWorktreePath($.model, $.queries.workspace);
      if (current === null) return $.model;
      const before = effectiveTabs($.model.tabs, current);
      const active = activeTabOf(before);
      // A composer is already what this is for, and may have a draft.
      if (active?._tag !== "Thread") return $.model;
      const composer: Tab = { _tag: "NewThread", id: `new-${$.model.nextTabId}` };
      const next = $.evolve({
        tabs: (tabs) => setTabs(tabs, current, replaceTab(before, tabKey(active), composer)),
        fullTabOrders: (orders) => replaceInOrder(orders, current, tabKey(active), [composer.id]),
        sidePanelInFront: false,
        nextTabId: (n) => n + 1,
      });
      return next.run(saveOpenTabs(next.model));
    },
    ToggledSidePanel: ($) => {
      const next = $.model.sidePanelOpen
        ? $.evolve({ sidePanelOpen: false })
        : $.evolve({ sidePanelOpen: true, sidePanelShown: true, terminalTakesKeyboard: true });
      return next.run(saveLayout(next.model));
    },
    ToggledFullSidePanel: ($) => {
      const next = $.evolve({
        sidePanelFull: (full) => !full,
        sidePanelInFront: true,
        terminalTakesKeyboard: true,
      });
      return next.run(saveLayout(next.model));
    },
    SelectedSidePanelTab: ($, { tab }) => {
      const current = currentWorktreePath($.model, $.queries.workspace);
      if (current === null) return $.model;
      const next = $.evolve(
        tab === null
          ? { sidePanelOpen: true, sidePanelShown: true, sidePanelInFront: true }
          : showPanelTab($.model, current, tab),
      );
      const saved = next.run(saveLayout(next.model));
      return tab === "pullRequest" && isConnected($.queries.workspace)
        ? saved.run(RefreshPullRequest.make({ path: current }))
        : saved;
    },
    ClickedNewTerminal: ($) => {
      const current = currentWorktreePath($.model, $.queries.workspace);
      if (current === null) return $.model;
      const next = $.evolve(showNewTerminal($.model, current));
      return next.run(saveLayout(next.model));
    },
    ClosedSidePanelTab: ($, { path, tab }) => {
      const isTerminal = isTerminalTab(tab);
      // Its shell would go on without a tab.
      if (isTerminal && !isConnected($.queries.workspace)) return $.model;
      // The launcher is there because nothing else is, so the panel closes with it. Full, it has no slide to wait for.
      const next =
        tab === null
          ? $.evolve({
              sidePanelOpen: false,
              sidePanelFull: false,
              sidePanelShown: (shown) => shown && !$.model.sidePanelFull,
            })
          : $.evolve({
              sidePanelTabs: (tabs) => closePanelTab(tabs, path, tab),
              // Opened again, it comes last like any other.
              fullTabOrders: (orders) => replaceInOrder(orders, path, tab, []),
            });
      const hasLeftOrder = next.model.fullTabOrders !== $.model.fullTabOrders;
      const saved = next.run(saveLayout(next.model), ...(hasLeftOrder ? [saveOpenTabs(next.model)] : []));
      return isTerminal ? saved.run(closeTerminal(path, tab)) : saved;
    },
    SucceededCloseTerminal: ($) => $.model,
    // It still runs, so its tab is back.
    FailedCloseTerminal: ($, { path, tab, message }) => {
      const next = $.evolve({ error: message, sidePanelTabs: (tabs) => openPanelTab(tabs, path, tab) });
      return next.run(saveLayout(next.model));
    },
    ResizedSidePanel: ($, { width }) => $.evolve({ sidePanelWidth: Math.max(MIN_PANE_WIDTH, width) }),
    FinishedResizing: ($) => $.run(saveLayout($.model)),
    ClosedSidePanel: ($) => ($.model.sidePanelOpen ? $.model : $.evolve({ sidePanelShown: false })),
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
      $.run(ShowToast.make({ id: "copied-path", title: "パスをコピーしました", description: path })),
    FailedCopyWorktreePath: ($, { message }) => $.evolve({ error: message }),
    PickedGitOperation: ($, { path, operation }) => {
      const workspaceResult = $.queries.workspace;
      if (!canStartGitOperation($.model, workspaceResult, path)) return $.model;
      if (operation === "removeWorktree") {
        const entry = findWorktree(workspaceResult.value, path);
        if (entry === undefined || entry.worktreeId === null) return $.model;
        return $.evolve({ error: null }).run(confirmRemoveWorktree(workspaceResult.value, entry, { merged: true }));
      }
      if (operation === "openPullRequest") {
        const next = $.evolve({ error: null, ...showPanelTab($.model, path, "pullRequest") });
        return next.run(saveLayout(next.model));
      }
      // It comes with the pull request that is meant (`PickedMergePullRequest`).
      if (operation === "mergePullRequest") return $.model;
      const start = (tabId: string | null) =>
        $.evolve({
          gitOperations: (operations) => ({ ...operations, [path]: { operation, tabId } }),
          error: null,
        });
      if (!isGitAction(operation)) return start(null).run(runGitOperation(path, operation));
      const active = activeTabOf(effectiveTabs($.model.tabs, path));
      if (active === undefined) return $.model;
      // The thread comes to the front: the agent may ask for approval there, and says in it how it went. Without one,
      // the composer has what to start it with (`gitActionFor`).
      return active._tag === "Thread"
        ? start(null)
            .evolve({ sidePanelInFront: false })
            .run(sendGitAction(path, active.threadId, operation))
        : start(active.id).evolve({ sidePanelInFront: false });
    },
    PickedMergePullRequest: ($, { path, merge }) => {
      const workspaceResult = $.queries.workspace;
      if (!canStartGitOperation($.model, workspaceResult, path)) return $.model;
      return $.evolve({ error: null }).run(
        Command.map(ConfirmMergePullRequest.make(merge), (confirmed) =>
          AppMessage.CompletedConfirmMergePullRequest({ path, merge, confirmed }),
        ),
      );
    },
    CompletedConfirmMergePullRequest: ($, { path, merge, confirmed }) => {
      if (!confirmed || !canStartGitOperation($.model, $.queries.workspace, path)) return $.model;
      return $.evolve({
        gitOperations: (operations) => ({ ...operations, [path]: { operation: "mergePullRequest", tabId: null } }),
      }).run(mergePullRequest(path, merge));
    },
    SucceededMergePullRequest: ($, { path, merge: { number, title, auto }, merged }) =>
      $.evolve({ gitOperations: (operations) => withoutPath(operations, path) }).run(
        ShowToast.make({
          id: `merged-pull-request:${path}`,
          title: merged
            ? `PR #${number} をマージしました`
            : auto
              ? `PR #${number} の自動マージを有効にしました`
              : `PR #${number} のマージをリクエストしました`,
          description: title,
        }),
      ),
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
    SucceededSendGitAction: ($, { path }) => $.evolve({ gitOperations: (operations) => withoutPath(operations, path) }),
    FailedStartGitAction: ($, { tabId }) =>
      $.evolve({ gitOperations: (operations) => withoutComposer(operations, tabId) }),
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
      const next = $.evolve({ tabs: (tabs) => openThreadTab(tabs, current, threadId), sidePanelInFront: false });
      return next.run(saveOpenTabs(next.model));
    },
    PickedNotifiedThread: ($, { threadId }) => {
      const changes = showThread($.model, $.queries.workspace, threadId);
      if (changes === null) return $.model;
      const next = $.evolve(changes);
      return next.run(saveOpenTabs(next.model));
    },
    OpenedMentionedThread: ($, { threadId }) => {
      const workspaceResult = $.queries.workspace;
      if (!AsyncResult.isSuccess(workspaceResult)) return $.model;
      // A delegate has no tab: it is in the thread that it works for.
      const shown = workspaceResult.value.threads.get(threadId)?.delegatedBy ?? threadId;
      const changes = showThread($.model, workspaceResult, shown);
      if (changes === null) return $.model;
      const next = $.evolve(changes);
      return next.run(saveOpenTabs(next.model));
    },
    // It waits in the draft there for what the user has to say about it.
    ForwardedReply: ($, { from, to, text }) => {
      const comment = { passage: formatForwardedReply(from, text), comment: "", send: false };
      const quoteIn = (tabId: string, changes: Partial<AppModel>) => {
        const next = $.evolve(changes);
        return next.run(saveOpenTabs(next.model), AddPassageComment.make({ tabId, comment }));
      };
      if (to === null) {
        const current = currentWorktreePath($.model, $.queries.workspace);
        if (current === null) return $.model;
        const { id, changes } = showNewTab($.model, current);
        return quoteIn(id, changes);
      }
      const changes = showThread($.model, $.queries.workspace, to);
      return changes === null
        ? $.evolve({ error: "転送先のスレッドが見つかりませんでした。" })
        : quoteIn(to, changes);
    },
    PickedNotifiedPullRequest: ($, { path }) => {
      const workspaceResult = $.queries.workspace;
      // The worktree may have been removed since.
      if (!AsyncResult.isSuccess(workspaceResult) || findWorktree(workspaceResult.value, path) === undefined) {
        return $.model;
      }
      const current = currentWorktreePath($.model, workspaceResult);
      const next = $.evolve({
        tabs: (tabs) => (current === path ? tabs : materialize(tabs, current)),
        ...showPanelTab($.model, path, "pullRequest"),
        ...selectWorktree(path),
      });
      return next.run(saveLayout(next.model));
    },
    ClickedDeleteThread: ($, { threadId }) => {
      const workspaceResult = $.queries.workspace;
      if (!AsyncResult.isSuccess(workspaceResult) || workspaceResult.waiting) return $.model;
      const thread = workspaceResult.value.threads.get(threadId);
      if (thread === undefined) return $.model;
      return $.evolve({ error: null }).run(
        Command.map(
          ConfirmDeleteThread.make({ title: threadTitle(thread), running: isAtWork(thread) }),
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
    CommentedOnChanges: ($, { path, comment }) => {
      if (!AsyncResult.isSuccess($.queries.workspace)) return $.model;
      const tab = tabToWriteIn($.model, $.queries.workspace.value, path);
      if (tab === null) return $.model;
      const add = AddPassageComment.make({ tabId: tabKey(tab), comment });
      const isComposerShown = !$.model.sidePanelFull || !$.model.sidePanelInFront;
      if (isComposerShown) return $.run(add);
      // The app sends what is in a composer it shows. A comment that is only added leaves the user at the diff.
      return comment.send
        ? $.evolve({ sidePanelInFront: false }).run(add)
        : $.run(add, ShowToast.make({ id: "commented", title: "コメントを入力欄に追加しました" }));
    },
    StartedNewThread: ($, { tabId, threadId, draftLeft }) => {
      const composerGone = $.evolve({ gitOperations: (operations) => withoutComposer(operations, tabId) });
      const current = currentWorktreePath($.model, $.queries.workspace);
      const all = current === null ? $.model.tabs : materialize($.model.tabs, current);
      const entry = Object.entries(all).find(([, { items }]) => items.some((tab) => tabKey(tab) === tabId));
      if (entry === undefined) return composerGone.run(saveOpenTabs(composerGone.model));
      const [path, worktreeTabs] = entry;
      const thread: Tab = { _tag: "Thread", threadId };
      const next = composerGone.evolve({
        tabs: () =>
          setTabs(all, path, {
            // The thread takes the composer's place, or the one after it while something is written there.
            items: worktreeTabs.items.flatMap((tab): ReadonlyArray<Tab> => {
              if (tabKey(tab) !== tabId) return [tab];
              return draftLeft ? [tab, thread] : [thread];
            }),
            active: worktreeTabs.active === tabId ? threadId : worktreeTabs.active,
          }),
        fullTabOrders: (orders) => replaceInOrder(orders, path, tabId, draftLeft ? [tabId, threadId] : [threadId]),
      });
      return next.run(saveOpenTabs(next.model));
    },
    ToggledTerminal: ($) => {
      const current = currentWorktreePath($.model, $.queries.workspace);
      if (current === null) return $.model;
      const shown = $.model.sidePanelOpen && isTerminalTab(panelTabShown($.model, current));
      const open = panelTabsOf($.model.sidePanelTabs, current).items.filter(isTerminalTab);
      const last = open.find((tab) => tab === $.model.lastTerminals[current]) ?? open.at(-1);
      const next = !shown
        ? $.evolve(last === undefined ? showNewTerminal($.model, current) : showPanelTab($.model, current, last))
        : $.model.sidePanelFull
          ? $.evolve({ sidePanelInFront: false })
          : $.evolve({ sidePanelOpen: false });
      return next.run(saveLayout(next.model));
    },
    PickedRun: ($, { path, runId }) => $.evolve({ pickedRuns: (map) => ({ ...map, [path]: runId }) }),
    // The keyboard stays where it is: the output is to be watched.
    ClickedStartRun: ($, { path, runId }) => {
      if (!isConnected($.queries.workspace)) return $.model;
      const next = $.evolve({
        ...showPanelTab($.model, path, "run"),
        pickedRuns: (map) => ({ ...map, [path]: runId }),
        terminalTakesKeyboard: false,
        error: null,
      });
      return next.run(
        saveLayout(next.model),
        StartRun.make({ cwd: path, runId }).pipe(
          Command.match({
            onSuccess: () => AppMessage.SucceededStartRun(),
            onFailure: (err) => AppMessage.FailedRun({ message: err.message }),
          }),
        ),
      );
    },
    SucceededStartRun: ($) => $.model,
    ClickedStopRun: ($, { path, terminalId }) =>
      $.run(
        StopRun.make({ cwd: path, terminalId }).pipe(
          Command.match({
            onSuccess: () => AppMessage.SucceededStopRun(),
            onFailure: (err) => AppMessage.FailedRun({ message: err.message }),
          }),
        ),
      ),
    SucceededStopRun: ($) => $.model,
    FailedRun: ($, { message }) => $.evolve({ error: message }),
    DismissedSidebarError: ($) => $.evolve({ error: null }),
    LoadedWorkspace: ($) => {
      if (!AsyncResult.isSuccess($.queries.workspace)) return $.model;
      const { threads } = $.queries.workspace.value;
      // The tabs kept from the last start can be of threads that are gone, as with another database, and would wait for
      // them forever. Only one that is started from now on may be missing for a moment.
      const tabs = withoutLostThreads($.model.tabs, (threadId) => threads.has(threadId));
      if (tabs === $.model.tabs) return $.model;
      const next = $.evolve({ tabs });
      return next.run(saveOpenTabs(next.model));
    },
    FocusedWindow: ($) => {
      if (!isConnected($.queries.workspace)) return $.model;
      const next = $.run(
        RefreshAllWorktreeGit.make(),
        RefreshAllPullRequests.make(),
        PullMainWorktrees.make(),
        RefreshProviderModels.make(),
      );
      const shown = currentWorktreePath($.model, $.queries.workspace);
      // The user may just have been to its page, so also if it was read a moment ago.
      return shown === null ? next : next.run(RefreshPullRequest.make({ path: shown }));
    },
    ChangedWindowInFront: ($, { inFront }) => $.evolve({ windowInFront: inFront }),
    SawUnreadThread: ($, { threadId }) =>
      $.run(
        MarkThreadRead.make({ threadId }).pipe(
          Command.match({
            onSuccess: () => AppMessage.SucceededMarkThreadRead(),
            onFailure: () => AppMessage.FailedMarkThreadRead(),
          }),
        ),
      ),
    SucceededMarkThreadRead: ($) => $.model,
    // It stays unread, and is told again when the user next comes to it.
    FailedMarkThreadRead: ($) => $.model,
  },
  view: (h, model) =>
    withToasts(
      h,
      TooltipProvider(h, {
        props: {},
        view: () =>
          h.div
            // The window's sidebar lies over the page, which keeps clear of it and follows as it slides (`PageWindow.swift`).
            // `clip`, not `hidden`: scrolling to something in a panel still outside the window would scroll the app.
            .class(
              "relative @container flex h-full pl-(--sidebar-width) overflow-clip bg-bg transition-[padding] duration-(--sidebar-duration) ease-smooth-out",
            )
            .children(sidebar(h, model), pane(h, model)),
      }),
    ),
}).pipe(
  // The toast stack and what goes between the panels are the app's own UI, not a domain service: every mount of the app
  // gets them.
  Component.provide(Layer.mergeAll(Layer.provideMerge(ShowToast.layer, Toaster.layer), AddPassageComment.layer)),
);

const AppDomainLive = Layer.mergeAll(
  // One feed for both, so every thread on screen follows the workspace's connection.
  Layer.mergeAll(
    LiveWorkspace.layer.pipe(Layer.provide(HiramakeEvents.layer)),
    LiveThread.layer.pipe(Layer.provide(HiramakeClient.layer)),
  ).pipe(Layer.provide(EventFeed.layer)),
  Layer.mergeAll(
    ProviderModels.layer,
    WorktreeGitBranchChanges.layer,
    ThreadTurnChanges.layer,
    WorktreeGitDiff.layer,
    LivePullRequest.layer,
    RefreshPullRequest.layer,
    MergePullRequest.layer,
    CancelAutoMerge.layer,
    MarkPullRequestReady.layer,
    RerunFailedChecks.layer,
    WorktreeFileList.layer,
    WorktreeFileContent.layer,
    SendGitAction.layer,
    PushBranch.layer,
    MergeFromBase.layer,
    MergeIntoBase.layer,
    PullMainWorktrees.layer,
    LiveResources.layer,
    WorktreeTerminals.layer,
    OpenTerminal.layer,
    CloseTerminal.layer,
    StartRun.layer,
    StopRun.layer,
    AddProject.layer,
    CreateProject.layer,
    RemoveProject.layer,
    RenameProject.layer,
    CreateWorktree.layer,
    ChangeProjectIcon.layer,
    RemoveWorktree.layer,
    DiscardWorktree.layer,
    RunWorktreeSetup.layer,
    DeleteThread.layer,
    MarkThreadRead.layer,
    PickDirectory.layer,
    PickNewFolder.layer,
    OpenInEditor.layer,
    OpenInTerminal.layer,
  ).pipe(Layer.provide(HiramakeClient.layer)),
  WorktreeGitStatus.layer.pipe(Layer.provide([HiramakeClient.layer, ShownWorktree.layer])),
  RefreshWorktreeGit.layer,
  RefreshAllWorktreeGit.layer,
  RefreshAllPullRequests.layer,
  RefreshProviderModels.layer,
  ConfirmInitGit.layer,
  ConfirmRemoveProject.layer,
  ConfirmRemoveWorktree.layer,
  ConfirmSkipTeardown.layer,
  ConfirmDeleteThread.layer,
  ConfirmMergePullRequest.layer,
  CopyText.layer,
  ThreadsToOpen.layer,
  PullRequestsToOpen.layer,
  WindowInFront.layer,
  ShownWorktree.layer,
  SaveOpenTabs.layer,
  SaveLayout.layer,
);

export const App = AppNoDeps.pipe(Component.provide(AppDomainLive));
