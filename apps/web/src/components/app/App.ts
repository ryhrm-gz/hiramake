import { Effect, Layer, Ref, Schema, Stream, Struct } from "effect";
import { AsyncResult } from "effect/reactivity";
import { Command, Component, Subscription, type View } from "effect/ui";
import { Html, HtmlSubscription } from "effect/ui/html";
import { Button, Toaster, TooltipProvider } from "effect/ui/kit";
import {
  formatForwardedReply,
  type GitAction,
  isAtWork,
  orderedRepositories,
  placeAt,
  projectAt,
  type ProjectState,
  ProviderKinds,
  repositoryName,
  type RunName,
  runNameOf,
  type TerminalInfo,
  type WorkspaceState,
} from "@hiramake/protocol";
import { AppLocale, t } from "../../services/AppLanguage";
import { HiramakeClient } from "../../services/HiramakeClient";
import { HiramakeEvents } from "../../services/HiramakeEvents";
import { EventFeed } from "../../services/EventFeed";
import {
  AddRepository,
  AddRepositoryResult,
  ChangeRepositoryIcon,
  type CommandError,
  ConfirmDeleteThread,
  ConfirmDiscardChanges,
  ConfirmInitGit,
  ConfirmRemoveRepository,
  ConfirmRemoveWorktree,
  ConfirmSkipTeardown,
  CopyText,
  CreateRepository,
  CreateWorktree,
  DeleteThread,
  DiscardWorktree,
  MarkThreadRead,
  OpenInEditor,
  OpenInTerminal,
  PickDirectory,
  PickNewFolder,
  RemoveRepository,
  RenameRepository,
  RemoveWorktree,
  RunWorktreeSetup,
  SendGitAction,
  SetEffort,
  SetModel,
  ShowToast,
  WorktreeRemovalResult,
} from "../../services/Commands";
import { FilePanelNoDeps } from "../files/FilePanel";
import { FilesPanelNoDeps } from "../files/FilesPanel";
import type { LineRange } from "../files/lib/fileReferences";
import { filesTop } from "../files/lib/FilesPanelModel";
import { splitPath } from "../files/lib/fileTree";
import { GitDiffPanelNoDeps } from "../git/GitDiffPanel";
import { type GitOperation, isGitAction } from "../git/lib/gitOperations";
import {
  WorktreeFileContent,
  WorktreeFileImageUrl,
  WorktreeFileList,
  WorktreeFolder,
} from "../../services/FileQueries";
import {
  MergeFromBase,
  MergeIntoBase,
  PullMainWorktrees,
  PushBranch,
  PutBackFiles,
  RefreshAllWorktreeGit,
  RefreshWorktreeGit,
  RetryComparisons,
  ReviewFile,
  WorktreeGitBranchChanges,
  WorktreeGitChanges,
  WorktreeGitCommits,
  WorktreeGitComparison,
  WorktreeGitDiff,
  WorktreeGitStatus,
  WorktreeGitTurns,
  WorktreePastFile,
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
import {
  ClearProjectWaits,
  CompleteProjectThread,
  ConfirmDeleteMemo,
  ConfirmDeleteProject,
  CreateProject,
  DeclineProjectThread,
  DeleteProject,
  DeleteProjectMemo,
  LookAtProjects,
  PauseProject,
  ProjectMemoVersions,
  ProjectUsage,
  RefreshProjectMemos,
  ResumeProject,
  SaveProjectMemo,
  SettleProjectActions,
  StartProjectThreads,
  UpdateProject,
} from "../../services/ProjectCommands";
import { PullRequestsToOpen } from "../../services/PullRequestsToOpen";
import { LiveThread } from "../../state/LiveThread";
import { LiveWorkspace } from "../../state/LiveWorkspace";
import { NewThreadPanel } from "../thread/NewThreadPanel";
import type { NewThreadTarget } from "../thread/NewThreadTargetPicker";
import { ProjectFormNoDeps } from "../project/ProjectForm";
import { ProjectMemosNoDeps } from "../project/ProjectMemos";
import { ProjectSettingsNoDeps } from "../project/ProjectSettings";
import { ProjectThreadsNoDeps } from "../project/ProjectThreads";
import { projectMemosProps, projectSettingsProps, projectThreadsProps } from "../project/lib/projectPanels";
import { pickableRepositories } from "../project/lib/repositories";
import { threadProjectOf } from "../project/lib/threadProject";
import { PullRequestPanelNoDeps } from "../pull-request/PullRequestPanel";
import { ProviderModels, RefreshProviderModels } from "../../services/ProviderQueries";
import { SaveLayout } from "../../services/LayoutStore";
import { SaveOpenTabs } from "../../services/OpenTabsStore";
import { AddPassageComment } from "../../services/PassageComments";
import { GitReads } from "../../services/GitReads";
import { ReportShownWorktree, ReportShownWorktreeLive, ShownWorktree } from "../../services/ShownWorktree";
import { ThreadsToOpen } from "../../services/ThreadsToOpen";
import { trimHighlightCache } from "../../services/CodeHighlight";
import { WindowInFront } from "../../services/WindowInFront";
import { WindowVisible } from "../../services/WindowVisible";
import { PaneAction, type TerminalName, TerminalTab, type ToolKind, type ToolTab } from "@hiramake/protocol/window";
import { Layout } from "../../state/Layout";
import { OpenTabs, type Pane, type Tab, type WorktreePanes } from "../../state/OpenTabs";
import { CloseTerminal, OpenTerminal, StartRun, StopRun, WorktreeTerminals } from "../../services/TerminalQueries";
import { RunPanelNoDeps } from "../terminal/RunPanel";
import { TerminalPanelNoDeps } from "../terminal/TerminalPanel";
import { terminalNames } from "../terminal/lib/terminalNames";
import { ThreadPanel } from "../thread/ThreadPanel";
import { withToasts } from "../kit/Toasts";
import {
  basenameOf,
  catalogForProvider,
  findWorktree,
  isThreadArchived,
  isThreadVisible,
  isTurnRunningIn,
  isUnnamedWorktree,
  projectFolderOf,
  repositoryCwdOf,
  runningGitAction,
  delegatesOf,
  findPlace,
  isBranchBeingNamed,
  isProjectPlace,
  type Place,
  placeOf,
  type ProjectPlace,
  threadsForWorktree,
  threadTitle,
  type WorktreeEntry,
  worktreeLabel,
  worktreeOf,
  worktreesForRepository,
} from "../../state/WorkspaceState";
import { AppMessage, AppModel, initialModel } from "./lib/AppModel";
import { CenterState, LoadingState, PanelError } from "../kit/CenterState";
import { GitButtonNoDeps } from "./GitButton";
import { currentPath, isConnected, isUnusedWorktree, resolvePlace, type WorkspaceResult } from "./lib/selection";
import { buildSidebarState, SidebarNoDeps } from "./Sidebar";
import { ToolbarButtonsNoDeps } from "./ToolbarButtons";
import { buildThreadHistoryProps, ThreadHistory } from "./ThreadHistory";
import {
  activeTabOf,
  addTab,
  closeEverywhere,
  closeTab,
  dropTab,
  effectivePanes,
  filePathOf,
  focusedPane,
  focusPane,
  materialize,
  moveTab,
  openFirstTabs,
  openThreadIn,
  openTools,
  type PaneEdge,
  paneEdges,
  paneOfTab,
  type PaneRect,
  paneRects,
  type PanesByWorktree,
  panesOf,
  replaceTab,
  resizeAt,
  selectTab,
  setPanes,
  shownTabs,
  showTool,
  tabKey,
  type ThreadTab,
  threadTabOf,
  toolTitle,
  withoutLostThreads,
  worktreeOfTab,
} from "./lib/panes";
import { PaneEdgeNoDeps } from "./PaneEdge";
import { buildPaneState, PaneViewNoDeps } from "./PaneView";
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
  reads: { lang: { provider: AppLocale, optional: true } },
  queries: {
    workspace: { query: LiveWorkspace, args: () => ({}) },
    providerModels: { queryMany: ProviderModels, args: () => ProviderKinds.map((provider) => ({ provider })) },
    /** Those of the shown worktree, which a message in it can name. */
    terminals: {
      query: WorktreeTerminals,
      dropPrevious: true,
      args: ({ model, queries }) => {
        if (!AsyncResult.isSuccess(queries.workspace) || !isConnected(queries.workspace)) return undefined;
        const path = terminalPath(model, queries.workspace.value);
        return path !== null && hasTerminals(model, queries.workspace.value, path) ? { path } : undefined;
      },
    },
  },
  // Every open tab of every worktree stays bound, so drafts and running turns survive switching, and so
  // do the worktree's files, changes and pull request, which keep what was picked in them.
  children: ($) => {
    const workspaceResult = $.queries.workspace;
    if (!AsyncResult.isSuccess(workspaceResult)) {
      return {
        panels: Component.childMany(ThreadPanel, { keys: [], props: unreachable }),
        newThreads: Component.childMany(NewThreadPanel, { keys: [], props: unreachable }),
        files: Component.childMany(FilesPanelNoDeps, { keys: [], props: unreachable }),
        openFiles: Component.childMany(FilePanelNoDeps, { keys: [], props: unreachable }),
        changes: Component.childMany(GitDiffPanelNoDeps, { keys: [], props: unreachable }),
        pullRequests: Component.childMany(PullRequestPanelNoDeps, { keys: [], props: unreachable }),
        projectForms: Component.childMany(ProjectFormNoDeps, { keys: [], props: unreachable }),
        projectThreads: Component.childMany(ProjectThreadsNoDeps, { keys: [], props: unreachable }),
        projectMemos: Component.childMany(ProjectMemosNoDeps, { keys: [], props: unreachable }),
        projectSettings: Component.childMany(ProjectSettingsNoDeps, { keys: [], props: unreachable }),
      };
    }
    const workspace = workspaceResult.value;
    const connected = !workspaceResult.waiting;
    // Only of the agents that have answered.
    const providerCatalog = $.queries.providerModels.flatMap(({ result }) =>
      AsyncResult.isSuccess(result) ? [result.value] : [],
    );
    const modelsLoading = $.queries.providerModels.flatMap(({ args, result }) =>
      result.waiting ? [args.provider] : [],
    );
    const mentionable = mentionableModels(workspace.settings.agents, providerCatalog);
    const threads = threadNames(workspace);
    const current = resolvePlace($.model, workspace);
    const panesByPath: Record<string, WorktreePanes> = { ...$.model.panes };
    if (current !== null && current !== "loading") {
      panesByPath[current.path] = panesIn($.model, workspace, current.path);
    }
    const threadKeys: Array<string> = [];
    const composers = new Map<string, WorktreeEntry>();
    const filesPaths: Array<string> = [];
    const changesPaths: Array<string> = [];
    const pullRequestPaths: Array<string> = [];
    const projects = new Map<string, ProjectState>();
    const openFiles = new Map<string, { readonly path: string; readonly tool: ToolTab; readonly file: string }>();
    for (const [path, layout] of Object.entries(panesByPath)) {
      const place = findPlace(workspace, path);
      if (place === undefined) continue;
      if (isProjectPlace(place)) {
        projects.set(place.project.projectId, place.project);
        // A project is there a moment before the thread of its lead.
        if (workspace.threads.has(place.project.leadId)) threadKeys.push(place.project.leadId);
        continue;
      }
      const entry = place;
      let hasFiles = false;
      let hasChanges = false;
      let hasPullRequest = false;
      for (const tab of panesOf(layout.root).flatMap((pane) => pane.tabs)) {
        if (tab._tag === "Thread") {
          const thread = workspace.threads.get(tab.threadId);
          if (thread !== undefined && isThreadVisible(workspace, thread)) threadKeys.push(tab.threadId);
        } else if (tab._tag === "NewThread") {
          composers.set(tab.id, entry);
        } else if (tab.tool === "files") {
          hasFiles = true;
        } else if (tab.tool === "changes") {
          hasChanges = true;
        } else if (tab.tool === "pullRequest") {
          hasPullRequest = true;
        } else {
          const file = filePathOf(tab.tool);
          if (file !== null)
            openFiles.set(openFileKey(entry.path, tab.tool), { path: entry.path, tool: tab.tool, file });
        }
      }
      if (hasFiles) filesPaths.push(entry.path);
      if (hasChanges) changesPaths.push(entry.path);
      if (hasPullRequest) pullRequestPaths.push(entry.path);
    }
    const shownPath = shownPlace($.model, workspace)?.path ?? null;
    const activeTerminalPath = terminalPath($.model, workspace);
    const terminals = terminalsIn($.model, workspace, activeTerminalPath, $.queries.terminals);
    const terminalsOf = (path: string | undefined) => (path === activeTerminalPath ? terminals : noTerminals);
    const focusedThread = focusedThreadOf($.model, workspace);
    const isShown = (path: string, tool: ToolTab) =>
      !$.model.suspended && path === shownPath && isToolShown($.model, workspace, path, tool);
    const standaloneTarget = $.model.newThread === null ? null : resolveNewThreadTarget($.model, workspace);
    const newThreadKeys = [
      ...composers.keys(),
      ...($.model.newThread !== null && standaloneTarget !== null ? [$.model.newThread.tabId] : []),
    ];
    return {
      panels: Component.childMany<typeof ThreadPanel, AppMessage>(ThreadPanel, {
        keys: threadKeys,
        props: (id) => {
          const thread = workspace.threads.get(id)!;
          const delegates = delegatesOf(workspace, thread);
          return {
            thread,
            branch: worktreeOf(workspace, thread)?.branch ?? null,
            branchNaming: isBranchBeingNamed(workspace, thread.worktreeId),
            homeDir: $.props.homeDir ?? null,
            connected,
            focused: id === focusedThread,
            archived: isThreadArchived(workspace, thread),
            agentSettings: workspace.settings.agents[thread.provider],
            providerCatalog: catalogForProvider(providerCatalog, thread.provider) ?? null,
            modelsLoading: modelsLoading.includes(thread.provider),
            mentionable,
            threads,
            terminals: terminalsOf(worktreeOf(workspace, thread)?.path),
            delegates,
            archivedDelegates: delegates.flatMap((delegate) =>
              isThreadArchived(workspace, delegate) ? [delegate.threadId] : [],
            ),
            project: threadProjectOf(workspace, thread, connected),
          };
        },
        onEmit: {
          OpenedThread: ({ threadId }) => AppMessage.OpenedMentionedThread({ threadId }),
          OpenedFile: ({ reference: { file, lines } }, id) => {
            const path = worktreeOf(workspace, workspace.threads.get(id)!)?.path;
            return path === undefined ? undefined : AppMessage.OpenedFile({ path, file, lines });
          },
          OpenedChanges: ({ threadId, turnId, file }) => {
            // A delegate may have a worktree of its own.
            const thread = workspace.threads.get(threadId);
            const path = thread === undefined ? undefined : worktreeOf(workspace, thread)?.path;
            return path === undefined ? undefined : AppMessage.OpenedChanges({ path, threadId, turnId, file });
          },
          Forwarded: (reply) => AppMessage.ForwardedReply(reply),
        },
      }),
      newThreads: Component.childMany<typeof NewThreadPanel, AppMessage>(NewThreadPanel, {
        keys: newThreadKeys,
        props: (id) => {
          const shared = {
            id,
            homeDir: $.props.homeDir ?? null,
            connected,
            agentsSettings: workspace.settings.agents,
            providerCatalog,
            modelsLoading,
            threads,
          };
          if (id === $.model.newThread?.tabId && standaloneTarget !== null) {
            const { repositoryCwd, worktreePath } = standaloneTarget;
            return {
              ...shared,
              cwd: worktreePath ?? repositoryCwd,
              terminals: worktreePath === null ? noTerminals : terminalsOf(worktreePath),
              target: standaloneTarget,
            };
          }
          const entry = composers.get(id)!;
          return {
            ...shared,
            cwd: entry.path,
            branch: entry.branch,
            branchNaming: isBranchBeingNamed(workspace, entry.worktreeId),
            gitAction: gitActionFor($.model, entry.path, id),
            terminals: terminalsOf(entry.path),
          };
        },
        onEmit: {
          Started: ({ threadId, path, draftLeft }, tabId) =>
            AppMessage.StartedNewThread({ tabId, threadId, path, draftLeft }),
          FailedGitAction: (_event, tabId) => AppMessage.FailedStartGitAction({ tabId }),
          PickedRepository: ({ cwd }) => AppMessage.PickedNewThreadRepository({ cwd }),
          PickedWorktree: ({ path }) => AppMessage.PickedNewThreadWorktree({ path }),
          ClickedAddRepository: () => AppMessage.ClickedAddRepositoryFromNewThread(),
        },
      }),
      files: Component.childMany<typeof FilesPanelNoDeps, AppMessage>(FilesPanelNoDeps, {
        keys: filesPaths,
        props: (path) => {
          const repository = placeAt(workspace, path)?.repository;
          return {
            path,
            name: repository === undefined ? basenameOf(path) : repositoryName(repository),
            location: $.model.filesLocations[path] ?? filesTop,
            connected,
            active: isShown(path, "files"),
          };
        },
        onEmit: {
          EnteredFolder: ({ folder }, path) => AppMessage.EnteredFolder({ path, folder }),
          OpenedFile: ({ file }, path) => AppMessage.OpenedFile({ path, file, lines: null }),
        },
      }),
      openFiles: Component.childMany<typeof FilePanelNoDeps, AppMessage>(FilePanelNoDeps, {
        keys: Array.from(openFiles.keys()),
        props: (key) => {
          const { path, tool, file } = openFiles.get(key)!;
          return {
            path,
            file,
            connected,
            active: isShown(path, tool),
            composer: composerIn($.model, workspace, path),
            target: $.model.fileTargets[path]?.[file] ?? null,
          };
        },
        onEmit: {
          Commented: ({ passage, comment, send }, key) =>
            AppMessage.CommentedInTool({ path: openFiles.get(key)!.path, comment: { passage, comment, send } }),
          OpenedFile: ({ file, lines }, key) => AppMessage.OpenedFile({ path: openFiles.get(key)!.path, file, lines }),
          ShownInList: (_event, key) => {
            const { path, file } = openFiles.get(key)!;
            return AppMessage.ShownFileInList({ path, file });
          },
        },
      }),
      changes: Component.childMany<typeof GitDiffPanelNoDeps, AppMessage>(GitDiffPanelNoDeps, {
        keys: changesPaths,
        props: (path) => ({
          path,
          connected,
          active: isShown(path, "changes"),
          composer: composerIn($.model, workspace, path),
          atWork: isTurnRunningIn(workspace, path),
          target: $.model.changesTargets[path] ?? null,
        }),
        onEmit: {
          Commented: ({ passage, comment, send }, path) =>
            AppMessage.CommentedInTool({ path, comment: { passage, comment, send } }),
        },
      }),
      pullRequests: Component.childMany<typeof PullRequestPanelNoDeps, AppMessage>(PullRequestPanelNoDeps, {
        keys: pullRequestPaths,
        props: (path) => ({
          path,
          connected,
          active: isShown(path, "pullRequest"),
          running: gitOperationIn($.model, workspace, path),
        }),
        onEmit: {
          PickedOperation: ({ operation }, path) => AppMessage.PickedGitOperation({ path, operation }),
          PickedMerge: ({ merge }, path) => AppMessage.PickedMergePullRequest({ path, merge }),
        },
      }),
      // Always there, so that what is written in it stays once its dialog is closed.
      projectForms: Component.childMany<typeof ProjectFormNoDeps, AppMessage>(ProjectFormNoDeps, {
        keys: [String($.model.projectForm)],
        props: () => ({
          repositories: pickableRepositories(workspace, $.props.homeDir ?? null),
          current: current === null || current === "loading" ? [] : repositoriesOf(current),
          added: repositoryIdAt(workspace, $.model.addedForProject),
          agentsSettings: workspace.settings.agents,
          providerCatalog,
          modelsLoading,
          connected,
        }),
        onEmit: {
          Created: ({ folder, seq }) => AppMessage.CreatedProject({ folder, seq }),
          Closed: () => AppMessage.ClosedProjectForm(),
          ClickedAddRepository: () => AppMessage.ClickedAddExistingRepository(),
        },
      }),
      projectThreads: Component.childMany<typeof ProjectThreadsNoDeps, AppMessage>(ProjectThreadsNoDeps, {
        keys: Array.from(projects.keys()),
        props: (projectId) => {
          const project = projects.get(projectId)!;
          const active = isShown(project.folder, "projectThreads");
          return projectThreadsProps(workspace, project, { connected, active });
        },
        onEmit: { OpenedThread: ({ threadId }) => AppMessage.OpenedMentionedThread({ threadId }) },
      }),
      projectMemos: Component.childMany<typeof ProjectMemosNoDeps, AppMessage>(ProjectMemosNoDeps, {
        keys: Array.from(projects.keys()),
        props: (projectId) => {
          const project = projects.get(projectId)!;
          const active = isShown(project.folder, "projectMemos");
          return projectMemosProps(workspace, project, { connected, active });
        },
      }),
      projectSettings: Component.childMany<typeof ProjectSettingsNoDeps, AppMessage>(ProjectSettingsNoDeps, {
        keys: Array.from(projects.keys()),
        props: (projectId) => {
          const project = projects.get(projectId)!;
          return projectSettingsProps(workspace, project, {
            connected,
            active: isShown(project.folder, "projectSettings"),
            deleting: $.model.deletingProjects.includes(projectId),
            homeDir: $.props.homeDir ?? null,
            providerCatalog,
          });
        },
        onEmit: { ClickedDelete: (_event, projectId) => AppMessage.ClickedDeleteProject({ projectId }) },
      }),
    };
  },
});

/** What the panel of an open file goes by, as two worktrees may have the same one open. */
const openFileKey = (path: string, tool: ToolTab): string => `${path}//${tool}`;

const loaded = (result: WorkspaceResult): WorkspaceState | null =>
  AsyncResult.isSuccess(result) ? result.value : null;

/** The id of the repository with the folder `cwd`, once it is on the list. */
const repositoryIdAt = (workspace: WorkspaceState, cwd: string | null): string | null =>
  orderedRepositories(workspace).find((repository) => repository.cwd === cwd)?.repositoryId ?? null;

const repositoriesOf = (place: Place): ReadonlyArray<string> =>
  isProjectPlace(place) ? place.project.repositoryIds : [place.repositoryId];

/** The lead's thread of the project at `path`; null for a worktree. */
const leadAt = (workspace: WorkspaceState | null, path: string): string | null =>
  workspace === null ? null : (projectAt(workspace, path)?.leadId ?? null);

const panesIn = (model: AppModel, workspace: WorkspaceState | null, path: string): WorktreePanes =>
  effectivePanes(model.panes, path, leadAt(workspace, path));

/** What is on screen: a worktree or a project, or null while loading or on the standalone New Thread screen. */
const shownPlace = (model: AppModel, workspace: WorkspaceState): Place | null => {
  if (model.showingNewThread) return null;
  const place = resolvePlace(model, workspace);
  return place === "loading" ? null : place;
};

/** The worktree whose terminals can be `@`-mentioned in the active composer. */
const terminalPath = (model: AppModel, workspace: WorkspaceState): string | null => {
  if (model.showingNewThread) return resolveNewThreadTarget(model, workspace)?.worktreePath ?? null;
  return shownPlace(model, workspace)?.path ?? null;
};

/** Resolves the repository and worktree picker state for the standalone New Thread screen. */
const resolveNewThreadTarget = (model: AppModel, workspace: WorkspaceState): NewThreadTarget | null => {
  const ordered = orderedRepositories(workspace);
  if (ordered.length === 0) return null;
  const repositories = ordered.map((repo) => ({
    cwd: repo.cwd,
    name: repositoryName(repo),
    branch: repo.branch,
    worktrees: worktreesForRepository(workspace, repo)
      .filter((entry) => entry.worktreeId !== null)
      .map((entry) => ({
        path: entry.path,
        label: isUnnamedWorktree(entry) ? `${worktreeLabel(entry)} (${basenameOf(entry.path)})` : worktreeLabel(entry),
      })),
  }));
  const wantedRepository = model.newThread?.repositoryCwd ?? model.lastRepositoryCwd;
  const repository = repositories.find(({ cwd }) => cwd === wantedRepository) ?? repositories[0]!;
  const worktreePath = [repository.cwd, ...repository.worktrees.map(({ path }) => path)].find(
    (path) => path === model.newThread?.worktreePath,
  );
  return { repositories, repositoryCwd: repository.cwd, worktreePath: worktreePath ?? null };
};

/** The repository that the standalone New Thread screen begins with, once the user was at `path`. */
const lastRepositoryAt = (
  model: AppModel,
  workspace: WorkspaceState | null,
  path: string | null | undefined,
): string | null =>
  (workspace === null || path == null ? null : repositoryCwdOf(workspace, path)) ?? model.lastRepositoryCwd;

/** The panes, with those of the shown place stored, as the user is about to see another. */
const keepPanes = (model: AppModel, workspaceResult: WorkspaceResult): AppModel["panes"] => {
  const path = currentPath(model, workspaceResult);
  return materialize(model.panes, path, path === null ? null : leadAt(loaded(workspaceResult), path));
};

/** The thread that the user is in, in the worktree, or was in last. Null where that is a composer for a new one. */
const shownThreadIn = (model: AppModel, workspace: WorkspaceState, path: string): string | null => {
  const tab = threadTabOf(panesIn(model, workspace, path));
  return tab?._tag === "Thread" ? tab.threadId : null;
};

/** The tab of the worktree that what comes from elsewhere is written in, if a message can be written there. */
const tabToWriteIn = (model: AppModel, workspace: WorkspaceState, path: string): Tab | null => {
  const tab = threadTabOf(panesIn(model, workspace, path));
  if (tab === null || tab._tag === "NewThread") return tab;
  const thread = workspace.threads.get(tab.threadId);
  return thread !== undefined && isThreadVisible(workspace, thread) && !isThreadArchived(workspace, thread)
    ? tab
    : null;
};

/** The id of that tab, which its composer has too. */
const composerIn = (model: AppModel, workspace: WorkspaceState, path: string): string | null => {
  const tab = tabToWriteIn(model, workspace, path);
  return tab === null ? null : tabKey(tab);
};

/** Whether there can be anything in a terminal of the worktree. */
const hasTerminals = (model: AppModel, workspace: WorkspaceState, path: string): boolean =>
  openTools(panesIn(model, workspace, path)).some(isTerminalTab) || runCommandsOf(workspace, path).length > 0;

const noTerminals: ReadonlyArray<TerminalName> = [];

/** The terminals and run commands of the shown worktree, by their titles. */
const terminalsIn = (
  model: AppModel,
  workspace: WorkspaceState,
  path: string | null,
  terminals: AsyncResult.AsyncResult<ReadonlyArray<TerminalInfo>, unknown>,
): ReadonlyArray<TerminalName> =>
  path !== null && AsyncResult.isSuccess(terminals)
    ? terminalNames(panesIn(model, workspace, path), terminals.value)
    : noTerminals;

/** The threads that the user has before them: on screen, in a window that is in front. */
const watchedThreadsOf = (model: AppModel, workspace: WorkspaceState): ReadonlyArray<string> => {
  const shown = shownPlace(model, workspace);
  if (!model.windowInFront || shown === null) return [];
  return shownTabs(panesIn(model, workspace, shown.path)).flatMap((tab) =>
    tab._tag === "Thread" ? [tab.threadId] : [],
  );
};

/** The thread in the pane that the user is in, if one is shown there. */
const focusedThreadOf = (model: AppModel, workspace: WorkspaceState): string | null => {
  const shown = shownPlace(model, workspace);
  const tab = shown === null ? undefined : activeTabOf(focusedPane(panesIn(model, workspace, shown.path)));
  return tab?._tag === "Thread" ? tab.threadId : null;
};

/** Whether the tool's tab is on screen once the worktree is. */
const isToolShown = (model: AppModel, workspace: WorkspaceState, path: string, tool: ToolTab): boolean =>
  shownTabs(panesIn(model, workspace, path)).some((tab) => tab._tag === "Tool" && tab.tool === tool);

/** The run commands that can be started in the worktree. */
const runCommandsOf = (workspace: WorkspaceState, path: string): ReadonlyArray<RunName> =>
  (placeAt(workspace, path)?.repository.commands.runs ?? []).filter(({ command }) => command !== "").map(runNameOf);

/** Whether a repository is on its way, from its folder's dialog until it is on the list. */
const isAddingRepository = (h: Pick<Html.H<AppMessage>, "isRunning">): boolean =>
  h.isRunning(PickNewFolder) ||
  h.isRunning(CreateRepository) ||
  h.isRunning(PickDirectory) ||
  h.isRunning(ConfirmInitGit) ||
  h.isRunning(AddRepository);

/** The window's sidebar. The page only makes room for it (`--sidebar-width`). */
const sidebar = AppDef.fragment((h, model: AppModel) => {
  const workspaceResult = h.queries.workspace;
  const workspace = loaded(workspaceResult);
  const shown = workspace === null ? null : shownPlace(model, workspace);
  return SidebarNoDeps(h, {
    props: buildSidebarState({
      model,
      workspaceResult,
      activePath: shown?.path ?? null,
      activeThreadId: workspace === null ? null : focusedThreadOf(model, workspace),
      isNewThread: model.showingNewThread,
      watchedThreads: workspace === null ? [] : watchedThreadsOf(model, workspace),
      addingRepository: isAddingRepository(h),
      removingRepository: h.isRunning(RemoveRepository),
      confirmingRemoval:
        h.isRunning(ConfirmRemoveRepository) ||
        h.isRunning(ConfirmRemoveWorktree) ||
        h.isRunning(ConfirmSkipTeardown) ||
        h.isRunning(ConfirmDeleteProject),
      language: h.reads.lang,
    }),
    onEmit: {
      ClickedNewThread: () => AppMessage.ClickedSidebarNewThread(),
      ClickedCreateRepository: () => AppMessage.ClickedCreateRepository(),
      ClickedAddExistingRepository: () => AppMessage.ClickedAddExistingRepository(),
      DismissedError: () => AppMessage.DismissedSidebarError(),
      ToggledRepository: ({ cwd, open }) => AppMessage.ToggledRepository({ cwd, open }),
      ClickedCreateWorktree: ({ repositoryCwd }) => AppMessage.ClickedCreateWorktree({ repositoryCwd }),
      RenamedRepository: ({ cwd, name }) => AppMessage.RenamedRepository({ cwd, name }),
      ClickedRemoveRepository: ({ cwd }) => AppMessage.ClickedRemoveRepository({ cwd }),
      PickedRepositoryIcon: ({ cwd, icon }) => AppMessage.PickedRepositoryIcon({ cwd, icon }),
      ClickedCreateProject: () => AppMessage.ClickedCreateProject(),
      RenamedProject: ({ projectId, name }) => AppMessage.RenamedProject({ projectId, name }),
      ClickedPauseProject: ({ projectId }) => AppMessage.ClickedPauseProject({ projectId }),
      ClickedResumeProject: ({ projectId }) => AppMessage.ClickedResumeProject({ projectId }),
      ClickedDeleteProject: ({ projectId }) => AppMessage.ClickedDeleteProject({ projectId }),
      SelectedWorktree: ({ path }) => AppMessage.SelectedWorktree({ path }),
      SelectedThread: ({ threadId }) => AppMessage.SelectedSidebarThread({ threadId }),
      ClickedRemoveWorktree: ({ path }) => AppMessage.ClickedRemoveWorktree({ path }),
      ClickedOpenInEditor: ({ path }) => AppMessage.ClickedOpenInEditor({ path }),
      ClickedOpenInTerminal: ({ path }) => AppMessage.ClickedOpenInTerminal({ path }),
      ClickedCopyPath: ({ path }) => AppMessage.ClickedCopyWorktreePath({ path }),
      ClickedRunSetup: ({ path }) => AppMessage.ClickedRunWorktreeSetup({ path }),
    },
  });
});

/** The window's dialog for a new project, while it is open. */
const projectForm = AppDef.fragment((h, model: AppModel) =>
  AsyncResult.isSuccess(h.queries.workspace) && model.creatingProject
    ? h.children.projectForms(String(model.projectForm))
    : null,
);

/** Where a pane or an edge is among the panes, as CSS. */
const share = (value: number): string => `${value * 100}%`;

const rectStyle = ({ x, y, width, height }: PaneRect) => ({
  left: share(x),
  top: share(y),
  width: share(width),
  height: share(height),
});

/**
 * What is right of the sidebar, up to the window's top: the panes of the shown worktree or project. Each keeps its
 * content below the room for its tabs, which is the toolbar's for those at the top (`--toolbar-height`).
 *
 * ```
 * main panes
 * └─ placePanes | Unpaned (LoadingState | CenterState (offline) | noRepositories) | NewThreadPanel
 * ```
 */
const panes = AppDef.fragment((h, model: AppModel) => {
  const tr = t(h.reads.lang);
  return h.main
    .key("panes")
    .class("relative flex-1 min-w-0 overflow-hidden")
    .children(
      model.suspended
        ? []
        : AsyncResult.match(h.queries.workspace, {
            onInitial: () => [Unpaned(h, LoadingState(h, tr("app.connecting")))],
            onFailure: () => [
              Unpaned(
                h,
                CenterState(h, {
                  heading: tr("app.connectionFailedTitle"),
                  text: tr("app.connectionFailedText"),
                  alert: true,
                }),
              ),
            ],
            onSuccess: ({ value }) => {
              if (model.showingNewThread && model.newThread !== null) {
                if (orderedRepositories(value).length === 0) return [Unpaned(h, noRepositories(h))];
                return [
                  h.div
                    .key("unpaned-new-thread")
                    .class(unpanedClass)
                    .children(h.children.newThreads(model.newThread.tabId)),
                ];
              }
              const place = resolvePlace(model, value);
              if (place === null) return [Unpaned(h, noRepositories(h))];
              return place === "loading"
                ? [Unpaned(h, LoadingState(h, tr("common.loading")))]
                : placePanes(h, model, value, place);
            },
          }),
    );
});

/** `div`: what is shown in the place of the panes while there are none, below the toolbar. */
const Unpaned = <R>(h: Html.H<AppMessage>, content: View.Input<AppMessage, R>) =>
  h.div.key("unpaned").class(unpanedClass).children(content);

const unpanedClass = "size-full pt-(--toolbar-height) flex flex-col overflow-hidden";

/**
 * The panes of the shown worktree or project, each where the layout has it, and the edges between them. They are
 * siblings in the order they were made in, whatever is beside what, so that none is drawn anew when another comes or
 * goes. A project has no folder of the user's, and so nothing to do in one.
 *
 * ```
 * div pane-place (one for each pane)
 * └─ PaneView
 *    └─ projectPaneContent | paneContent
 * PaneEdge (one for each edge)
 * ToolbarButtons (of a worktree)
 * gitButton (of a worktree)
 * ```
 */
const placePanes = AppDef.fragment((h, model: AppModel, workspace: WorkspaceState, place: Place) => {
  const { path } = place;
  const layout = panesIn(model, workspace, path);
  const watchedThreads = watchedThreadsOf(model, workspace);
  // The setup is the worktree's, so only one pane tells of it.
  const bannerPane = panesOf(layout.root).find((pane) => activeTabOf(pane)?._tag !== "Tool")?.id;
  const places = paneRects(layout).toSorted((a, b) => a.pane.id.localeCompare(b.pane.id, "en", { numeric: true }));
  return [
    ...places.map(({ pane, rect }) =>
      h.div
        .key(`pane:${path}:${pane.id}`)
        .class("absolute border-ui", rect.x > 0 && "border-l", rect.y > 0 && "border-t")
        .style(rectStyle(rect))
        .children(
          PaneViewNoDeps(h, {
            key: `pane-view:${path}:${pane.id}`,
            props: {
              id: pane.id,
              state: buildPaneState({
                path,
                workspace,
                layout,
                pane,
                top: rect.y === 0,
                watchedThreads,
                language: h.reads.lang,
              }),
            },
            slots: {
              content: isProjectPlace(place)
                ? projectPaneContent(h, workspace, place, pane)
                : paneContent(h, model, workspace, place, pane, pane.id === bannerPane),
            },
            onEmit: (action) => AppMessage.ActedInPane({ pane: pane.id, action }),
          }),
        ),
    ),
    ...paneEdges(layout).map((edge) => paneEdge(h, edge)),
    ...(isProjectPlace(place) ? [] : [toolbarButtons(h, workspace, place), gitButton(h, model, workspace, place)]),
  ];
});

/** The buttons at the toolbar's end, for the worktree's terminals and run commands. */
const toolbarButtons = AppDef.fragment((h, workspace: WorkspaceState, { path }: WorktreeEntry) =>
  ToolbarButtonsNoDeps(h, {
    key: "toolbar-buttons",
    props: {
      path,
      connected: isConnected(h.queries.workspace),
      commands: runCommandsOf(workspace, path),
    },
    onEmit: {
      ToggledTerminal: () => AppMessage.ToggledTerminal(),
      ClickedStartRun: ({ runId }) => AppMessage.ClickedStartRun({ path, runId }),
      ClickedStopRun: ({ terminalId }) => AppMessage.ClickedStopRun({ path, terminalId }),
    },
  }),
);

/** `PaneEdge`: the handle on an edge between two panes. */
const paneEdge = (h: Html.H<AppMessage>, edge: PaneEdge) =>
  PaneEdgeNoDeps(h, {
    key: `edge:${edge.path.join(".")}:${edge.index}`,
    props: Struct.pick(edge, ["direction", "from", "at", "to", "start", "length"]),
    onEmit: {
      Resized: ({ share }) => AppMessage.ResizedPanes({ path: edge.path, index: edge.index, share }),
      FinishedResizing: () => AppMessage.FinishedResizing(),
    },
  });

/** What a project's pane shows: its lead, or its threads, memos or settings. */
const projectPaneContent = AppDef.fragment(
  (h, workspace: WorkspaceState, { project: { projectId } }: ProjectPlace, pane: Pane) => {
    const lang = h.reads.lang;
    const tr = t(lang);
    const active = activeTabOf(pane);
    if (active === undefined) return [];
    if (active._tag !== "Tool") return [threadPanel(h, workspace, active)];
    switch (active.tool) {
      case "projectMemos":
        return [
          h.children.projectMemos(projectId, { fallback: () => PanelError(h, tr("common.toolProjectMemos"), lang) }),
        ];
      case "projectSettings":
        return [
          h.children.projectSettings(projectId, {
            fallback: () => PanelError(h, tr("common.toolProjectSettings"), lang),
          }),
        ];
      default:
        return [
          h.children.projectThreads(projectId, {
            fallback: () => PanelError(h, tr("common.toolProjectThreads"), lang),
          }),
        ];
    }
  },
);

/** What a worktree's pane shows: its active tab's panel. */
const paneContent = AppDef.fragment(
  (h, model: AppModel, workspace: WorkspaceState, entry: WorktreeEntry, pane: Pane, hasBanner: boolean) => {
    const active = activeTabOf(pane);
    if (active === undefined) return [];
    if (active._tag === "Tool") return [toolPanel(h, model, workspace, entry, pane, active.tool)];
    return [hasBanner && worktreeSetupBanner(h, model, entry), threadPanel(h, workspace, active)];
  },
);

/** One of the worktree's terminals. */
const terminalPanel = AppDef.fragment(
  (h, model: AppModel, workspace: WorkspaceState, path: string, pane: Pane, tab: TerminalTab) =>
    TerminalPanelNoDeps(h, {
      key: tab,
      props: {
        terminalId: tab,
        cwd: path,
        title: toolTitle(panesIn(model, workspace, path), tab, h.reads.lang),
        composer: composerIn(model, workspace, path),
        connected: isConnected(h.queries.workspace),
        takesKeyboard: model.terminalTakesKeyboard,
      },
      // The tab closes when the shell ends.
      onEmit: {
        Exited: () => AppMessage.ActedInPane({ pane: pane.id, action: PaneAction.ClosedTab({ key: tab }) }),
        Commented: ({ passage, comment, send }) =>
          AppMessage.CommentedInTool({ path, comment: { passage, comment, send } }),
      },
      fallback: () => PanelError(h, t(h.reads.lang)("common.toolTerminal"), h.reads.lang),
    }),
);

/** The output of the repository's run commands in the worktree. */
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
      composer: composerIn(model, workspace, path),
    },
    onEmit: {
      Picked: ({ runId }) => AppMessage.PickedRun({ path, runId }),
      ClickedStart: ({ runId }) => AppMessage.ClickedStartRun({ path, runId }),
      ClickedStop: ({ terminalId }) => AppMessage.ClickedStopRun({ path, terminalId }),
      Commented: ({ passage, comment, send }) =>
        AppMessage.CommentedInTool({ path, comment: { passage, comment, send } }),
    },
    fallback: () => PanelError(h, t(h.reads.lang)("common.toolRun"), h.reads.lang),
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

/** What a tool's tab shows of the worktree. */
const toolPanel = AppDef.fragment(
  (h, model: AppModel, workspace: WorkspaceState, entry: WorktreeEntry, pane: Pane, tool: ToolTab) => {
    const lang = h.reads.lang;
    const tr = t(lang);
    const { path } = entry;
    switch (tool) {
      case "changes":
        return h.children.changes(path, { fallback: () => PanelError(h, tr("common.toolChanges"), lang) });
      case "pullRequest":
        return h.children.pullRequests(path, { fallback: () => PanelError(h, tr("common.toolPullRequest"), lang) });
      case "files":
        return h.children.files(path, { fallback: () => PanelError(h, tr("common.toolFiles"), lang) });
      case "history":
        return ThreadHistory(h, {
          key: `history:${path}`,
          props: buildThreadHistoryProps(workspace, entry, {
            shownThreadId: shownThreadIn(model, workspace, path),
            canDelete: isConnected(h.queries.workspace) && !h.isRunning(ConfirmDeleteThread),
            watchedThreads: watchedThreadsOf(model, workspace),
            language: lang,
          }),
          onEmit: {
            OpenedThread: ({ threadId }) => AppMessage.OpenedHistoryThread({ threadId }),
            ClickedDelete: ({ threadId }) => AppMessage.ClickedDeleteThread({ threadId }),
          },
        });
      case "run":
        return runPanel(h, model, workspace, path);
      default:
        return isTerminalTab(tool)
          ? terminalPanel(h, model, workspace, path, pane, tool)
          : h.children.openFiles(openFileKey(path, tool), {
              fallback: () => PanelError(h, toolTitle(panesIn(model, workspace, path), tool, lang), lang),
            });
    }
  },
);

/** The bound child panel of a thread's tab, or of a composer's that starts one. */
const threadPanel = AppDef.fragment((h, workspace: WorkspaceState, tab: ThreadTab) => {
  const lang = h.reads.lang;
  const tr = t(lang);
  if (tab._tag === "NewThread") {
    return h.children.newThreads(tab.id, { fallback: () => PanelError(h, tr("common.newThread"), lang) });
  }
  if (!workspace.threads.has(tab.threadId)) {
    return LoadingState(h, tr("app.startingThread"));
  }
  return h.children.panels(tab.threadId, { fallback: () => PanelError(h, tr("app.thisThread"), lang) });
});

/** The empty workspace, with the ways to add the first repository. */
const noRepositories = AppDef.fragment((h) => {
  const tr = t(h.reads.lang);
  const disabled = !isConnected(h.queries.workspace) || isAddingRepository(h);
  return CenterState(h, {
    heading: tr("app.noRepositoriesTitle"),
    text: tr("app.noRepositoriesText"),
  }).children(
    h.div
      .class("mt-2 flex flex-wrap justify-center gap-2")
      .children(
        Button(h, { props: { disabled }, onPress: AppMessage.ClickedCreateRepository() })
          .class(buttonClass("primary"))
          .children(tr("repository.create")),
        Button(h, { props: { disabled }, onPress: AppMessage.ClickedAddExistingRepository() })
          .class(buttonClass("secondary"))
          .children(tr("repository.addExisting")),
      ),
  );
});

const pickRepository = () =>
  PickDirectory.make().pipe(
    Command.match({
      onSuccess: (path) => AppMessage.CompletedPickDirectory({ path }),
      onFailure: (err) => AppMessage.FailedAddRepository({ message: err.message }),
    }),
  );

/** Adds the folder, or tells that it has no repository of its own. */
const addRepository = (cwd: string, options: { readonly initGit: boolean }) =>
  AddRepository.make({ cwd, ...options }).pipe(
    Command.match({
      onSuccess: AddRepositoryResult.match({
        Added: ({ cwd, seq }) => AppMessage.SucceededAddRepository({ cwd, seq }),
        NeedsGit: ({ cwd, outerRepository }) => AppMessage.FoundFolderWithoutGit({ cwd, outerRepository }),
      }),
      onFailure: (err) => AppMessage.FailedAddRepository({ message: err.message }),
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
const discardWorktree = (path: string) => DiscardWorktree.make({ path }).pipe(removalOver(path));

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

/** What comes of what the server does with a project is told over `/events`. */
const toldProject = Command.match({
  onSuccess: () => AppMessage.SucceededProjectCommand(),
  onFailure: ({ message }: { readonly message: string }) => AppMessage.FailedProjectCommand({ message }),
});

const withoutPath = <A>(map: Readonly<Record<string, A>>, path: string): Readonly<Record<string, A>> =>
  Object.fromEntries(Object.entries(map).filter(([key]) => key !== path));

/** What changes to show another worktree or project. `pendingSeq` is when one that was just made arrives. */
const selectPlace = (path: string | null, pendingSeq: number | null = null) => ({
  selectedPath: path,
  showingNewThread: false,
  addingRepositoryForNewThread: false,
  pendingSeq,
  terminalTakesKeyboard: false,
});

/** What changes once the selected place is gone and `path` takes its place, also behind the New Thread screen. */
const replacePlace = (model: AppModel, path: string | null): Partial<AppModel> =>
  model.showingNewThread ? { selectedPath: path } : selectPlace(path);

/** What changes to show the thread, in whatever worktree it is; null once it is gone. */
const showThread = (model: AppModel, workspaceResult: WorkspaceResult, threadId: string): Partial<AppModel> | null => {
  if (!AsyncResult.isSuccess(workspaceResult)) return null;
  const workspace = workspaceResult.value;
  const thread = workspace.threads.get(threadId);
  // It may have been deleted since, or its repository removed.
  if (thread === undefined || !isThreadVisible(workspace, thread)) return null;
  const place = placeOf(workspace, thread);
  // One kept from a removed worktree is in the history of the repository's folder.
  const path = place?.path ?? workspace.repositories.get(thread.repositoryId!)!.cwd;
  const kept = currentPath(model, workspaceResult) === path ? model.panes : keepPanes(model, workspaceResult);
  return {
    panes: openThreadIn(kept, path, leadAt(workspace, path), threadId),
    ...selectPlace(path),
  };
};

/**
 * What changes to open a tab where a thread is to be started: after the tabs of the pane `paneId`, or of the one the
 * user was last in a thread in.
 */
const showNewTab = (
  model: AppModel,
  workspace: WorkspaceState | null,
  path: string,
  paneId?: string,
): { readonly id: string; readonly changes: Partial<AppModel> } => {
  const id = `new-${model.nextTabId}`;
  const layout = panesIn(model, workspace, path);
  const last = threadTabOf(layout);
  const pane = paneId ?? (last === null ? undefined : paneOfTab(layout, tabKey(last))?.id) ?? focusedPane(layout).id;
  return {
    id,
    changes: {
      panes: setPanes(model.panes, path, addTab(layout, pane, { _tag: "NewThread", id })),
      nextTabId: model.nextTabId + 1,
    },
  };
};

/** A worktree with nothing but a fresh composer, which takes the place of its last tab. */
const freshPanes = (id: string, paneId: string): WorktreePanes => ({
  root: { _tag: "Pane", id: paneId, tabs: [{ _tag: "NewThread", id }], active: id },
  focused: paneId,
  lastThread: id,
});

/**
 * `panes` once the user goes to the worktree at `path`: with a tab for each of its threads that run, or whose last turn
 * ended without the user having seen it. One of a project opens with the thread it was made for, and nothing else.
 */
const panesToSee = (panes: PanesByWorktree, workspace: WorkspaceState, path: string): PanesByWorktree => {
  const entry = findWorktree(workspace, path);
  if (entry === undefined) return panes;
  const threads = threadsForWorktree(workspace, entry).filter(({ delegatedBy }) => delegatedBy === null);
  const member = threads.find(({ project }) => project !== null);
  if (member !== undefined && panes[path] === undefined) return openThreadIn(panes, path, null, member.threadId);
  const toSee = threads.filter((thread) => isAtWork(thread) || thread.unread);
  return openFirstTabs(
    panes,
    path,
    toSee.map(({ threadId }) => threadId),
  );
};

const isTerminalTab = Schema.is(TerminalTab);

/** What changes once the user has a tool's tab before them, however it came to be shown. */
const toolShown = (model: AppModel, path: string, tool: ToolTab): Partial<AppModel> => ({
  terminalTakesKeyboard: true,
  lastTerminals: isTerminalTab(tool) ? { ...model.lastTerminals, [path]: tool } : model.lastTerminals,
});

/**
 * What changes to have the worktree show the tool's tab, opened if it isn't yet, beside what the user is in
 * (`showTool`). With `focus` they are in it then.
 */
const showToolIn = (
  model: AppModel,
  workspace: WorkspaceState | null,
  path: string,
  tool: ToolTab,
  focus = true,
): Partial<AppModel> => ({
  panes: setPanes(
    model.panes,
    path,
    showTool(panesIn(model, workspace, path), tool, `pane-${model.nextPaneId}`, { focus }),
  ),
  nextPaneId: model.nextPaneId + 1,
  ...toolShown(model, path, tool),
});

/** What changes to show the file in its tab, at `lines` of it if any are meant. */
const showFile = (
  model: AppModel,
  workspace: WorkspaceState | null,
  { path, file, lines }: { readonly path: string; readonly file: string; readonly lines: LineRange | null },
): Partial<AppModel> => {
  const targets = model.fileTargets[path] ?? {};
  return {
    ...showToolIn(model, workspace, path, `file:${file}`),
    ...(lines === null
      ? {}
      : {
          fileTargets: {
            ...model.fileTargets,
            [path]: { ...targets, [file]: { ...lines, count: (targets[file]?.count ?? 0) + 1 } },
          },
        }),
  };
};

/** What changes to have the list of the worktree's files show `folder`, with the user at `at` in it. */
const enterFolder = (model: AppModel, path: string, folder: string, at: string | null): Partial<AppModel> => {
  const { count } = model.filesLocations[path] ?? filesTop;
  return { filesLocations: { ...model.filesLocations, [path]: { folder, at, count: count + 1 } } };
};

/** `showToolIn` for a terminal that is new. Its shell starts once the tab is there (`TerminalPanel`). */
const showNewTerminal = (model: AppModel, workspace: WorkspaceState | null, path: string): Partial<AppModel> => ({
  ...showToolIn(model, workspace, path, `terminal-${model.nextTerminal}`),
  nextTerminal: model.nextTerminal + 1,
});

/** The tool's tab that a pick of `kind` opens or shows, and what changes for a terminal, which is a new one. */
const toolOfKind = (
  model: AppModel,
  kind: ToolKind,
): { readonly tool: ToolTab; readonly changes: Partial<AppModel> } =>
  kind === "terminal"
    ? { tool: `terminal-${model.nextTerminal}`, changes: { nextTerminal: model.nextTerminal + 1 } }
    : { tool: kind, changes: {} };

/**
 * What closing the worktree's tab at `key` changes, and what is to be done with it. Its pane goes with its last tab.
 * Null if it can't be closed now, as a project's lead never can.
 */
const closingTab = (model: AppModel, workspace: WorkspaceResult, path: string, key: string) => {
  const lead = leadAt(loaded(workspace), path);
  const layout = panesIn(model, loaded(workspace), path);
  const pane = paneOfTab(layout, key);
  if (pane === undefined || key === lead) return null;
  const terminal = isTerminalTab(key) ? key : null;
  // Its shell would go on without a tab.
  if (terminal !== null && !isConnected(workspace)) return null;
  const after = closeTab(layout, key);
  const gitOperations = withoutComposer(model.gitOperations, key);
  // A file or changes tab that is opened again after being closed begins fresh instead of jumping to an old target.
  const fileTargets = {
    ...model.fileTargets,
    [path]: withoutPath(model.fileTargets[path] ?? {}, key.replace(/^file:/, "")),
  };
  const changesTargets = key === "changes" ? withoutPath(model.changesTargets, path) : model.changesTargets;
  if (after !== null) {
    return {
      changes: { panes: setPanes(model.panes, path, after), gitOperations, fileTargets, changesTargets },
      discards: false,
      terminal,
    };
  }
  // Closing the worktree's last tab leaves a fresh composer, not the closed one's draft. A worktree that no message
  // was sent in goes with it.
  return {
    changes: {
      panes: setPanes(model.panes, path, freshPanes(`new-${model.nextTabId}`, pane.id)),
      nextTabId: model.nextTabId + 1,
      gitOperations,
      fileTargets,
      changesTargets,
    },
    discards: isUnusedWorktree(workspace, path) && !model.removingWorktrees.includes(path),
    terminal,
  };
};

const closeTerminal = (path: string, tab: TerminalTab) =>
  CloseTerminal.make({ terminalId: tab, cwd: path }).pipe(
    Command.match({
      onSuccess: () => AppMessage.SucceededCloseTerminal(),
      onFailure: (err) => AppMessage.FailedCloseTerminal({ path, tab, message: err.message }),
    }),
  );

/** Keeps the Model's tabs and panes for the next start. Run it wherever the user opens, closes, picks or moves one. */
const saveOpenTabs = (model: AppModel) =>
  SaveOpenTabs.make({ openTabs: Struct.pick(model, Struct.keys(OpenTabs.fields)) });

/** Keeps the Model's layout for the next start. Run it wherever the user changes a field of `Layout`. */
const saveLayout = (model: AppModel) => SaveLayout.make({ layout: Struct.pick(model, Struct.keys(Layout.fields)) });

export const AppNoDeps = AppDef.make({
  init: ($) => initialModel($.props.openTabs, $.props.layout),
  subscriptions: ({ model, queries }) => {
    const connected = isConnected(queries.workspace);
    const shown = AsyncResult.isSuccess(queries.workspace) ? shownPlace(model, queries.workspace.value) : null;
    const shownPath = shown === null || isProjectPlace(shown) ? null : shown.path;
    const { workspace } = queries;
    const unread = AsyncResult.isSuccess(workspace)
      ? watchedThreadsOf(model, workspace.value).filter((id) => workspace.value.threads.get(id)?.unread === true)
      : [];
    return [
      Subscription.make(
        "window-in-front",
        Stream.unwrap(WindowInFront).pipe(Stream.map((inFront) => AppMessage.ChangedWindowInFront({ inFront }))),
      ),
      Subscription.make(
        "window-visible",
        Stream.unwrap(WindowVisible).pipe(Stream.map((visible) => AppMessage.ChangedWindowVisible({ visible }))),
      ),
      !model.windowVisible &&
        !model.suspended &&
        Subscription.make(
          "suspend-hidden",
          Stream.fromEffect(
            Effect.sync(trimHighlightCache).pipe(
              Effect.andThen(Effect.sleep("5 minutes")),
              Effect.as(AppMessage.SuspendedHiddenWindow()),
            ),
          ),
        ),
      ...(connected ? unread : []).map((id) =>
        Subscription.make("unread-thread-watched", id, (threadId) =>
          Stream.succeed(AppMessage.SawUnreadThread({ threadId })),
        ),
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
          Stream.unwrap(PullRequestsToOpen).pipe(Stream.map((path) => AppMessage.PickedNotifiedPullRequest({ path }))),
        ),
      Subscription.make("shown-worktree", shownPath ?? "", () =>
        Stream.fromEffect(ShownWorktree.use((shown) => Ref.set(shown, shownPath))).pipe(Stream.drain),
      ),
      connected &&
        Subscription.make("report-shown-worktree", shownPath ?? "", () =>
          Stream.fromEffect(ReportShownWorktree.use((report) => report(shownPath))).pipe(Stream.drain),
        ),
    ];
  },
  update: {
    ClickedCreateRepository: ($) => {
      if (!isConnected($.queries.workspace)) return $.model;
      return $.evolve({ error: null }).run(
        PickNewFolder.make().pipe(
          Command.match({
            onSuccess: (path) => AppMessage.CompletedPickNewFolder({ path }),
            onFailure: (err) => AppMessage.FailedAddRepository({ message: err.message }),
          }),
        ),
      );
    },
    CompletedPickNewFolder: ($, { path }) => {
      if (path === null) return $.model;
      return $.run(
        CreateRepository.make({ cwd: path }).pipe(
          Command.match({
            onSuccess: ({ cwd, seq }) => AppMessage.SucceededAddRepository({ cwd, seq }),
            onFailure: (err) => AppMessage.FailedAddRepository({ message: err.message }),
          }),
        ),
      );
    },
    ClickedAddExistingRepository: ($) => {
      if (!isConnected($.queries.workspace)) return $.model;
      return $.evolve({ error: null, addedForProject: null }).run(pickRepository());
    },
    CompletedPickDirectory: ($, { path }) =>
      path === null
        ? $.evolve({ addingRepositoryForNewThread: false })
        : $.run(addRepository(path, { initGit: false })),
    FoundFolderWithoutGit: ($, { cwd, outerRepository }) =>
      $.run(
        Command.map(ConfirmInitGit.make({ name: basenameOf(cwd), outerRepository }), (confirmed) =>
          AppMessage.CompletedConfirmInitGit({ cwd, confirmed }),
        ),
      ),
    CompletedConfirmInitGit: ($, { cwd, confirmed }) =>
      confirmed ? $.run(addRepository(cwd, { initGit: true })) : $.model,
    SucceededAddRepository: ($, { cwd, seq }) => {
      const next = $.evolve({
        // One that was added for a project or the standalone New Thread screen is picked there, and the user stays.
        ...($.model.creatingProject
          ? { addedForProject: cwd }
          : $.model.addingRepositoryForNewThread && $.model.newThread !== null
            ? {
                newThread: { ...$.model.newThread, repositoryCwd: cwd, worktreePath: null },
                lastRepositoryCwd: cwd,
                addingRepositoryForNewThread: false,
              }
            : { panes: keepPanes($.model, $.queries.workspace), lastRepositoryCwd: cwd, ...selectPlace(cwd, seq) }),
        collapsedRepositories: (list) => list.filter((item) => item !== cwd),
        error: null,
      });
      return next.run(saveLayout(next.model));
    },
    FailedAddRepository: ($, { message }) => $.evolve({ addingRepositoryForNewThread: false, error: message }),
    ClickedRemoveRepository: ($, { cwd }) => {
      const workspaceResult = $.queries.workspace;
      if (!isConnected(workspaceResult)) return $.model;
      const repository = AsyncResult.isSuccess(workspaceResult)
        ? placeAt(workspaceResult.value, cwd)?.repository
        : undefined;
      if (repository === undefined) return $.model;
      return $.evolve({ error: null }).run(
        Command.map(ConfirmRemoveRepository.make({ name: repositoryName(repository) }), (confirmed) =>
          AppMessage.CompletedConfirmRemoveRepository({ cwd, confirmed }),
        ),
      );
    },
    CompletedConfirmRemoveRepository: ($, { cwd, confirmed }) => {
      if (!confirmed) return $.model;
      return $.run(
        RemoveRepository.make({ cwd }).pipe(
          Command.match({
            onSuccess: () => AppMessage.SucceededRemoveRepository({ cwd }),
            onFailure: (err) => AppMessage.FailedRemoveRepository({ message: err.message }),
          }),
        ),
      );
    },
    SucceededRemoveRepository: ($, { cwd }) => {
      const workspaceResult = $.queries.workspace;
      const belongsToRepository = (path: string) =>
        path === cwd ||
        (AsyncResult.isSuccess(workspaceResult) && repositoryCwdOf(workspaceResult.value, path) === cwd);
      const ofOthers = <A>(map: Readonly<Record<string, A>>) =>
        Object.fromEntries(Object.entries(map).filter(([path]) => !belongsToRepository(path)));
      const selected = $.model.selectedPath;
      const next = $.evolve({
        collapsedRepositories: (list) => list.filter((item) => item !== cwd),
        panes: ofOthers,
        lastTerminals: ofOthers,
        pickedRuns: ofOthers,
        filesLocations: ofOthers,
        fileTargets: ofOthers,
        changesTargets: ofOthers,
        gitOperations: ofOthers,
        ...(selected !== null && belongsToRepository(selected) ? replacePlace($.model, null) : {}),
        ...($.model.newThread?.repositoryCwd === cwd
          ? { newThread: { ...$.model.newThread, repositoryCwd: null, worktreePath: null } }
          : {}),
        ...($.model.lastRepositoryCwd === cwd ? { lastRepositoryCwd: null } : {}),
        error: null,
      });
      return next.run(saveOpenTabs(next.model), saveLayout(next.model));
    },
    FailedRemoveRepository: ($, { message }) => $.evolve({ error: message }),
    RenamedRepository: ($, { cwd, name }) =>
      $.evolve({ error: null }).run(
        RenameRepository.make({ cwd, name }).pipe(
          Command.match({
            onSuccess: () => AppMessage.SucceededRenameRepository(),
            onFailure: (err) => AppMessage.FailedRenameRepository({ message: err.message }),
          }),
        ),
      ),
    SucceededRenameRepository: ($) => $.model,
    FailedRenameRepository: ($, { message }) => $.evolve({ error: message }),
    ToggledRepository: ($, { cwd, open }) => {
      const next = $.evolve({
        collapsedRepositories: (list) => {
          const others = list.filter((item) => item !== cwd);
          return open ? others : [...others, cwd];
        },
      });
      return next.run(saveLayout(next.model));
    },
    PickedRepositoryIcon: ($, { cwd, icon }) =>
      $.evolve({ error: null }).run(
        ChangeRepositoryIcon.make({ cwd, icon }).pipe(
          Command.match({
            onSuccess: () => AppMessage.SucceededChangeRepositoryIcon(),
            onFailure: (err) => AppMessage.FailedChangeRepositoryIcon({ message: err.message }),
          }),
        ),
      ),
    SucceededChangeRepositoryIcon: ($) => $.model,
    FailedChangeRepositoryIcon: ($, { message }) => $.evolve({ error: message }),
    ClickedCreateWorktree: ($, { repositoryCwd }) => {
      if (!isConnected($.queries.workspace) || $.model.creatingWorktrees.includes(repositoryCwd)) return $.model;
      return $.evolve({
        creatingWorktrees: (list) => [...list, repositoryCwd],
        error: null,
      }).run(
        CreateWorktree.make({ repositoryCwd }).pipe(
          Command.match({
            onSuccess: ({ path, seq }) => AppMessage.SucceededCreateWorktree({ repositoryCwd, path, seq }),
            onFailure: (err) => AppMessage.FailedCreateWorktree({ repositoryCwd, message: err.message }),
          }),
        ),
      );
    },
    SucceededCreateWorktree: ($, { repositoryCwd, path, seq }) => {
      const next = $.evolve({
        creatingWorktrees: (list) => list.filter((item) => item !== repositoryCwd),
        ...($.model.showingNewThread
          ? {}
          : { panes: keepPanes($.model, $.queries.workspace), ...selectPlace(path, seq) }),
        collapsedRepositories: (list) => list.filter((item) => item !== repositoryCwd),
      });
      return next.run(saveLayout(next.model));
    },
    FailedCreateWorktree: ($, { repositoryCwd, message }) =>
      $.evolve({
        creatingWorktrees: (list) => list.filter((item) => item !== repositoryCwd),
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
      const workspace = loaded(workspaceResult);
      const home = workspace === null ? null : (projectFolderOf(workspace, path) ?? repositoryCwdOf(workspace, path));
      const current = currentPath($.model, $.queries.workspace);
      const next = $.evolve({
        removingWorktrees: (list) => list.filter((item) => item !== path),
        runningSetups: (list) => list.filter((item) => item !== path),
        dismissedSetupErrors: (list) => list.filter((item) => item !== path),
        // Its tabs go with it; if it was shown, its project or its repository's folder is shown instead.
        panes: (panes) => withoutPath(panes, path),
        lastTerminals: (map) => withoutPath(map, path),
        pickedRuns: (map) => withoutPath(map, path),
        filesLocations: (map) => withoutPath(map, path),
        fileTargets: (map) => withoutPath(map, path),
        changesTargets: (map) => withoutPath(map, path),
        gitOperations: (operations) => withoutPath(operations, path),
        ...(current === path || $.model.selectedPath === path ? replacePlace($.model, home) : {}),
        ...($.model.newThread?.worktreePath === path
          ? { newThread: { ...$.model.newThread, worktreePath: null } }
          : {}),
        error: branchError === null ? null : t()("app.branchDeleteFailed", { error: branchError }),
      });
      return next.run(saveOpenTabs(next.model));
    },
    KeptWorktree: ($, { path, use }) => {
      const next = $.evolve({ removingWorktrees: (list) => list.filter((item) => item !== path) });
      const workspaceResult = $.queries.workspace;
      // A thread started meanwhile means the worktree is wanted. Changes may be left from work in a terminal.
      if (use !== "changes" || !AsyncResult.isSuccess(workspaceResult)) return next;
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
    ClickedCreateProject: ($) =>
      isConnected($.queries.workspace) ? $.evolve({ creatingProject: true, error: null }) : $.model,
    ClosedProjectForm: ($) => $.evolve({ creatingProject: false }),
    CreatedProject: ($, { folder, seq }) =>
      $.evolve({
        panes: keepPanes($.model, $.queries.workspace),
        ...selectPlace(folder, seq),
        creatingProject: false,
        projectForm: $.model.projectForm + 1,
      }),
    RenamedProject: ($, { projectId, name }) =>
      name.trim() === ""
        ? $.model
        : $.evolve({ error: null }).run(
            UpdateProject.make({ projectId, patch: { name: name.trim() } }).pipe(toldProject),
          ),
    ClickedPauseProject: ($, { projectId }) =>
      $.evolve({ error: null }).run(PauseProject.make({ projectId }).pipe(toldProject)),
    ClickedResumeProject: ($, { projectId }) =>
      $.evolve({ error: null }).run(ResumeProject.make({ projectId }).pipe(toldProject)),
    SucceededProjectCommand: ($) => $.model,
    FailedProjectCommand: ($, { message }) => $.evolve({ error: message }),
    ClickedDeleteProject: ($, { projectId }) => {
      const project = loaded($.queries.workspace)?.projects.get(projectId);
      if (project === undefined || !isConnected($.queries.workspace)) return $.model;
      return $.evolve({ error: null }).run(
        Command.map(ConfirmDeleteProject.make({ name: project.name }), (confirmed) =>
          AppMessage.CompletedConfirmDeleteProject({ projectId, confirmed }),
        ),
      );
    },
    CompletedConfirmDeleteProject: ($, { projectId, confirmed }) => {
      const project = loaded($.queries.workspace)?.projects.get(projectId);
      if (!confirmed || project === undefined || $.model.deletingProjects.includes(projectId)) return $.model;
      const { folder } = project;
      return $.evolve({ deletingProjects: (list) => [...list, projectId] }).run(
        DeleteProject.make({ projectId }).pipe(
          Command.match({
            onSuccess: () => AppMessage.SucceededDeleteProject({ projectId, folder }),
            onFailure: (err) => AppMessage.FailedDeleteProject({ projectId, message: err.message }),
          }),
        ),
      );
    },
    SucceededDeleteProject: ($, { projectId, folder }) => {
      const next = $.evolve({
        deletingProjects: (list) => list.filter((item) => item !== projectId),
        panes: (panes) => withoutPath(panes, folder),
        ...($.model.selectedPath === folder ? replacePlace($.model, null) : {}),
      });
      return next.run(saveOpenTabs(next.model));
    },
    FailedDeleteProject: ($, { projectId, message }) =>
      $.evolve({ deletingProjects: (list) => list.filter((item) => item !== projectId), error: message }),
    SelectedWorktree: ($, { path }) => {
      const workspaceResult = $.queries.workspace;
      const before = keepPanes($.model, workspaceResult);
      const panes = AsyncResult.isSuccess(workspaceResult) ? panesToSee(before, workspaceResult.value, path) : before;
      const next = $.evolve({
        panes: () => panes,
        lastRepositoryCwd: lastRepositoryAt($.model, loaded(workspaceResult), path),
        ...selectPlace(path),
      });
      return panes === before ? next : next.run(saveOpenTabs(next.model));
    },
    ClickedSidebarNewThread: ($) => {
      const workspaceResult = $.queries.workspace;
      if (!AsyncResult.isSuccess(workspaceResult)) return $.model;
      const next = $.evolve({
        panes: () => keepPanes($.model, workspaceResult),
        showingNewThread: true,
        addingRepositoryForNewThread: false,
        creatingProject: false,
        error: null,
      });
      if ($.model.newThread !== null) return next;
      const workspace = workspaceResult.value;
      const repositoryCwd =
        lastRepositoryAt($.model, workspace, currentPath($.model, workspaceResult)) ??
        orderedRepositories(workspace)[0]?.cwd ??
        null;
      return next.evolve({
        newThread: { tabId: `new-${$.model.nextTabId}`, repositoryCwd, worktreePath: null },
        lastRepositoryCwd: repositoryCwd,
        nextTabId: $.model.nextTabId + 1,
      });
    },
    SelectedSidebarThread: ($, { threadId }) => {
      const workspaceResult = $.queries.workspace;
      const changes = showThread($.model, workspaceResult, threadId);
      if (changes === null) return $.model;
      const next = $.evolve({
        ...changes,
        lastRepositoryCwd: lastRepositoryAt($.model, loaded(workspaceResult), changes.selectedPath),
        creatingProject: false,
      });
      return next.run(saveOpenTabs(next.model));
    },
    PickedNewThreadRepository: ($, { cwd }) =>
      $.model.newThread === null
        ? $.model
        : $.evolve({
            newThread: { ...$.model.newThread, repositoryCwd: cwd, worktreePath: null },
            lastRepositoryCwd: cwd,
          }),
    PickedNewThreadWorktree: ($, { path }) =>
      $.model.newThread === null ? $.model : $.evolve({ newThread: { ...$.model.newThread, worktreePath: path } }),
    ClickedAddRepositoryFromNewThread: ($) => {
      if (!isConnected($.queries.workspace)) return $.model;
      return $.evolve({ error: null, addedForProject: null, addingRepositoryForNewThread: true }).run(pickRepository());
    },
    ActedInPane: ($, { pane, action }) => {
      const workspace = loaded($.queries.workspace);
      const path = currentPath($.model, $.queries.workspace);
      if (path === null) return $.model;
      const layout = panesIn($.model, workspace, path);
      const shows = (changes: Partial<AppModel>) => {
        const next = $.evolve(changes);
        return next.run(saveOpenTabs(next.model));
      };
      const showsTool = (tool: ToolTab, changes: Partial<AppModel>) => {
        const shown = shows({ ...changes, ...toolShown($.model, path, tool) });
        return tool === "pullRequest" && isConnected($.queries.workspace)
          ? shown.run(RefreshPullRequest.make({ path }))
          : shown;
      };
      switch (action._tag) {
        case "Focused":
          return layout.focused === pane
            ? $.model
            : shows({ panes: setPanes($.model.panes, path, focusPane(layout, pane)) });
        case "SelectedTab": {
          const tab = panesOf(layout.root)
            .flatMap(({ tabs }) => tabs)
            .find((tab) => tabKey(tab) === action.key);
          if (tab === undefined) return $.model;
          const changes = { panes: setPanes($.model.panes, path, selectTab(layout, action.key)) };
          return tab._tag === "Tool" ? showsTool(tab.tool, changes) : shows(changes);
        }
        case "MovedTab":
          return shows({ panes: setPanes($.model.panes, path, moveTab(layout, action.key, action.to)) });
        case "DroppedTab": {
          const dropped = dropTab(layout, action.key, pane, action.side, `pane-${$.model.nextPaneId}`);
          return dropped === layout
            ? $.model
            : shows({ panes: setPanes($.model.panes, path, dropped), nextPaneId: $.model.nextPaneId + 1 });
        }
        case "ClosedTab": {
          const closing = closingTab($.model, $.queries.workspace, path, action.key);
          if (closing === null) return $.model;
          const next = $.evolve({
            ...closing.changes,
            ...(closing.discards ? { removingWorktrees: [...$.model.removingWorktrees, path], error: null } : {}),
          });
          return next.run(
            saveOpenTabs(next.model),
            ...(closing.discards ? [discardWorktree(path)] : []),
            ...(closing.terminal === null ? [] : [closeTerminal(path, closing.terminal)]),
          );
        }
        // A project's threads are for its lead to start.
        case "ClickedNewThread":
          return leadAt(workspace, path) === null ? shows(showNewTab($.model, workspace, path, pane).changes) : $.model;
        case "ClickedReplaceThread": {
          if (leadAt(workspace, path) !== null) return $.model;
          const active = panesOf(layout.root)
            .filter(({ id }) => id === pane)
            .flatMap((pane) => activeTabOf(pane) ?? [])[0];
          // A composer is already what this is for, and may have a draft.
          if (active?._tag !== "Thread") return $.model;
          const id = `new-${$.model.nextTabId}`;
          return shows({
            panes: setPanes(
              $.model.panes,
              path,
              focusPane(replaceTab(layout, active.threadId, [{ _tag: "NewThread", id }], id), pane),
            ),
            nextTabId: $.model.nextTabId + 1,
          });
        }
        case "PickedTool": {
          const { tool, changes } = toolOfKind($.model, action.kind);
          // There is one of each but for the terminals: it is shown where it is.
          const shown =
            paneOfTab(layout, tool) === undefined
              ? addTab(layout, pane, { _tag: "Tool", tool })
              : selectTab(layout, tool);
          return showsTool(tool, { ...changes, panes: setPanes($.model.panes, path, shown) });
        }
      }
    },
    ResizedPanes: ($, { path, index, share }) => {
      const current = currentPath($.model, $.queries.workspace);
      if (current === null) return $.model;
      return $.evolve({
        panes: (panes) => {
          const layout = panesIn($.model, loaded($.queries.workspace), current);
          return setPanes(panes, current, resizeAt(layout, { path, index }, share));
        },
      });
    },
    // Saved once, not at each step of the drag.
    FinishedResizing: ($) => $.run(saveOpenTabs($.model)),
    SucceededCloseTerminal: ($) => $.model,
    // It still runs, so its tab is back.
    FailedCloseTerminal: ($, { path, tab, message }) => {
      const next = $.evolve({ error: message, ...showToolIn($.model, loaded($.queries.workspace), path, tab, false) });
      return next.run(saveOpenTabs(next.model));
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
      $.run(ShowToast.make({ id: "copied-path", title: t()("app.copiedPath"), description: path })),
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
        const next = $.evolve({ error: null, ...showToolIn($.model, workspaceResult.value, path, "pullRequest") });
        return next.run(saveOpenTabs(next.model));
      }
      // It comes with the pull request that is meant (`PickedMergePullRequest`).
      if (operation === "mergePullRequest") return $.model;
      const start = (tabId: string | null) =>
        $.evolve({
          gitOperations: (operations) => ({ ...operations, [path]: { operation, tabId } }),
          error: null,
        });
      if (!isGitAction(operation)) return start(null).run(runGitOperation(path, operation));
      // The thread comes to the front: the agent may ask for approval there, and says in it how it went. Without one,
      // a composer has what to start it with (`gitActionFor`), which is opened where only tools are.
      const layout = panesIn($.model, workspaceResult.value, path);
      const tab = threadTabOf(layout);
      if (tab === null) {
        const { id, changes } = showNewTab($.model, workspaceResult.value, path);
        const next = start(id).evolve(changes);
        return next.run(saveOpenTabs(next.model));
      }
      const key = tabKey(tab);
      const send = tab._tag === "Thread" ? [sendGitAction(path, tab.threadId, operation)] : [];
      const started = start(tab._tag === "Thread" ? null : key);
      if (shownTabs(layout).some((shown) => tabKey(shown) === key)) return started.run(...send);
      const next = started.evolve({ panes: (panes) => setPanes(panes, path, selectTab(layout, key)) });
      return next.run(saveOpenTabs(next.model), ...send);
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
            ? t()("app.prMerged", { number })
            : auto
              ? t()("app.prAutoMergeEnabled", { number })
              : t()("app.prMergeRequested", { number }),
          description: title,
        }),
      ),
    SucceededPush: ($, { path, remote, branch }) =>
      $.evolve({ gitOperations: (operations) => withoutPath(operations, path) }).run(
        ShowToast.make({ id: `pushed:${path}`, title: t()("app.pushed"), description: `${remote}/${branch}` }),
      ),
    SucceededMerge: ($, { path, branch, baseBranch }) =>
      $.evolve({ gitOperations: (operations) => withoutPath(operations, path) }).run(
        ShowToast.make({ id: `merged:${path}`, title: t()("app.mergedInto", { baseBranch }), description: branch }),
      ),
    SucceededMergeFromBase: ($, { path, branch, baseBranch }) =>
      $.evolve({ gitOperations: (operations) => withoutPath(operations, path) }).run(
        ShowToast.make({
          id: `merged-from-base:${path}`,
          title: t()("app.mergedFrom", { baseBranch }),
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
      const current = currentPath($.model, $.queries.workspace);
      if (current === null) return $.model;
      const next = $.evolve({ panes: (panes) => openThreadIn(panes, current, null, threadId) });
      return next.run(saveOpenTabs(next.model));
    },
    PickedNotifiedThread: ($, { threadId }) => {
      const changes = showThread($.model, $.queries.workspace, threadId);
      if (changes === null) return $.model;
      const next = $.evolve({ ...changes, creatingProject: false });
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
    OpenedFile: ($, { path, file, lines }) => {
      const next = $.evolve(showFile($.model, loaded($.queries.workspace), { path, file, lines }));
      return next.run(saveOpenTabs(next.model));
    },
    OpenedChanges: ($, { path, ...place }) => {
      const workspaceResult = $.queries.workspace;
      const isCurrent = currentPath($.model, workspaceResult) === path;
      const kept = isCurrent ? $.model : { ...$.model, panes: keepPanes($.model, workspaceResult) };
      const { changesTargets } = $.model;
      const next = $.evolve({
        ...showToolIn(kept, loaded(workspaceResult), path, "changes"),
        // After the tool, as with a notified pull request.
        ...(isCurrent ? {} : selectPlace(path)),
        changesTargets: {
          ...changesTargets,
          [path]: { ...place, count: (changesTargets[path]?.count ?? 0) + 1 },
        },
      });
      return next.run(saveOpenTabs(next.model));
    },
    EnteredFolder: ($, { path, folder }) => {
      const before = ($.model.filesLocations[path] ?? filesTop).folder;
      // Out of a folder, the user is at it again.
      const isAbove = before !== folder && (folder === "" || before.startsWith(`${folder}/`));
      return $.evolve(enterFolder($.model, path, folder, isAbove ? before : null));
    },
    ShownFileInList: ($, { path, file }) => {
      const next = $.evolve({
        ...showToolIn($.model, loaded($.queries.workspace), path, "files"),
        ...enterFolder($.model, path, splitPath(file).directory, file),
      });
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
        const current = currentPath($.model, $.queries.workspace);
        if (current === null || leadAt(loaded($.queries.workspace), current) !== null) return $.model;
        const { id, changes } = showNewTab($.model, loaded($.queries.workspace), current);
        return quoteIn(id, changes);
      }
      const changes = showThread($.model, $.queries.workspace, to);
      return changes === null ? $.evolve({ error: t()("app.forwardTargetMissing") }) : quoteIn(to, changes);
    },
    PickedNotifiedPullRequest: ($, { path }) => {
      const workspaceResult = $.queries.workspace;
      // The worktree may have been removed since.
      if (!AsyncResult.isSuccess(workspaceResult) || findWorktree(workspaceResult.value, path) === undefined) {
        return $.model;
      }
      const current = currentPath($.model, workspaceResult);
      const kept = $.evolve({ panes: (panes) => (current === path ? panes : keepPanes($.model, workspaceResult)) });
      const next = kept.evolve({
        ...showToolIn(kept.model, workspaceResult.value, path, "pullRequest"),
        // After the tool, as a terminal that comes with the other worktree is not to take the keyboard.
        ...selectPlace(path),
        creatingProject: false,
      });
      return next.run(saveOpenTabs(next.model));
    },
    ClickedDeleteThread: ($, { threadId }) => {
      const workspaceResult = $.queries.workspace;
      if (!AsyncResult.isSuccess(workspaceResult) || workspaceResult.waiting) return $.model;
      const thread = workspaceResult.value.threads.get(threadId);
      if (thread === undefined) return $.model;
      return $.evolve({ error: null }).run(
        Command.map(ConfirmDeleteThread.make({ title: threadTitle(thread), running: isAtWork(thread) }), (confirmed) =>
          AppMessage.CompletedConfirmDeleteThread({ threadId, confirmed }),
        ),
      );
    },
    CompletedConfirmDeleteThread: ($, { threadId, confirmed }) => {
      if (!confirmed) return $.model;
      // Its tabs close first, so none is left showing a thread that is gone.
      const next = $.evolve({ panes: (panes) => closeEverywhere(panes, threadId) });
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
    FailedDeleteThread: ($, { message }) => $.evolve({ error: t()("app.deleteThreadFailed", { message }) }),
    CommentedInTool: ($, { path, comment }) => {
      if (!AsyncResult.isSuccess($.queries.workspace)) return $.model;
      const tab = tabToWriteIn($.model, $.queries.workspace.value, path);
      if (tab === null) return $.model;
      const key = tabKey(tab);
      const add = AddPassageComment.make({ tabId: key, comment });
      const layout = panesIn($.model, $.queries.workspace.value, path);
      if (shownTabs(layout).some((shown) => tabKey(shown) === key)) return $.run(add);
      // The app sends what is in a composer it shows. A comment that is only added leaves the user where they are.
      if (!comment.send) return $.run(add, ShowToast.make({ id: "commented", title: t()("app.commentAdded") }));
      const next = $.evolve({ panes: (panes) => setPanes(panes, path, selectTab(layout, key)) });
      return next.run(saveOpenTabs(next.model), add);
    },
    StartedNewThread: ($, { tabId, threadId, path: startedPath, draftLeft }) => {
      const composerGone = $.evolve({ gitOperations: (operations) => withoutComposer(operations, tabId) });
      const all = keepPanes($.model, $.queries.workspace);
      if ($.model.newThread?.tabId === tabId) {
        const workspace = loaded($.queries.workspace);
        const next = composerGone.evolve({
          panes: () => openThreadIn(all, startedPath, leadAt(workspace, startedPath), threadId),
          newThread: draftLeft ? $.model.newThread : null,
          lastRepositoryCwd: lastRepositoryAt($.model, workspace, startedPath),
          ...($.model.showingNewThread ? selectPlace(startedPath) : {}),
        });
        return next.run(saveOpenTabs(next.model));
      }
      const path = worktreeOfTab(all, tabId);
      if (path === undefined) return composerGone.run(saveOpenTabs(composerGone.model));
      const thread: Tab = { _tag: "Thread", threadId };
      // The thread takes the composer's place, or the one after it while something is written there.
      const tabs: ReadonlyArray<Tab> = draftLeft ? [{ _tag: "NewThread", id: tabId }, thread] : [thread];
      const next = composerGone.evolve({
        panes: () => setPanes(all, path, replaceTab(all[path]!, tabId, tabs, threadId)),
      });
      return next.run(saveOpenTabs(next.model));
    },
    ToggledTerminal: ($) => {
      const current = currentPath($.model, $.queries.workspace);
      if (current === null) return $.model;
      const workspace = loaded($.queries.workspace);
      const layout = panesIn($.model, workspace, current);
      const here = activeTabOf(focusedPane(layout));
      const open = openTools(layout).filter(isTerminalTab);
      const last = open.find((tab) => tab === $.model.lastTerminals[current]) ?? open.at(-1);
      // From a terminal the user goes back to the thread they were in, which may be behind it.
      const back = here?._tag === "Tool" && isTerminalTab(here.tool);
      if (back && layout.lastThread === null) return $.model;
      const next = back
        ? $.evolve({ panes: (panes) => setPanes(panes, current, selectTab(layout, layout.lastThread!)) })
        : $.evolve(
            last === undefined
              ? showNewTerminal($.model, workspace, current)
              : showToolIn($.model, workspace, current, last),
          );
      return next.run(saveOpenTabs(next.model));
    },
    PickedRun: ($, { path, runId }) => $.evolve({ pickedRuns: (map) => ({ ...map, [path]: runId }) }),
    // The keyboard stays where it is: the output is to be watched.
    ClickedStartRun: ($, { path, runId }) => {
      if (!isConnected($.queries.workspace)) return $.model;
      const next = $.evolve({
        ...showToolIn($.model, loaded($.queries.workspace), path, "run", false),
        pickedRuns: (map) => ({ ...map, [path]: runId }),
        terminalTakesKeyboard: false,
        error: null,
      });
      return next.run(
        saveOpenTabs(next.model),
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
      const panes = withoutLostThreads($.model.panes, (threadId) => threads.has(threadId));
      if (panes === $.model.panes) return $.model;
      const next = $.evolve({ panes });
      return next.run(saveOpenTabs(next.model));
    },
    FocusedWindow: ($) => {
      if (!isConnected($.queries.workspace)) return $.model;
      const next = $.run(
        RefreshAllWorktreeGit.make(),
        RefreshAllPullRequests.make(),
        PullMainWorktrees.make(),
        LookAtProjects.make(),
        RefreshProviderModels.make(),
      );
      const shown = AsyncResult.isSuccess($.queries.workspace) ? shownPlace($.model, $.queries.workspace.value) : null;
      // The user may just have been to its page, so also if it was read a moment ago.
      return shown === null || isProjectPlace(shown) ? next : next.run(RefreshPullRequest.make({ path: shown.path }));
    },
    ChangedWindowInFront: ($, { inFront }) => $.evolve({ windowInFront: inFront }),
    ChangedWindowVisible: ($, { visible }) =>
      $.evolve({ windowVisible: visible, ...(visible ? { suspended: false } : {}) }),
    SuspendedHiddenWindow: ($) => ($.model.windowVisible ? $.model : $.evolve({ suspended: true })),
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
              "relative flex h-full pl-(--sidebar-width) overflow-clip bg-bg transition-[padding] duration-(--sidebar-duration) ease-smooth-out",
            )
            .children(sidebar(h, model), projectForm(h, model), panes(h, model)),
      }),
      h.reads.lang,
    ),
}).pipe(
  // The toast stack and what goes between the panels are the app's own UI, not a domain service: every mount of the app
  // gets them.
  Component.provide([
    AppLocale,
    Layer.mergeAll(Layer.provideMerge(ShowToast.layer, Toaster.layer), AddPassageComment.layer),
  ]),
);

const AppDomainLive = Layer.mergeAll(
  // One feed for both, so every thread on screen follows the workspace's connection.
  Layer.mergeAll(
    LiveWorkspace.layer.pipe(Layer.provide(HiramakeEvents.layer)),
    LiveThread.layer.pipe(Layer.provide(HiramakeClient.layer)),
  ).pipe(Layer.provide(EventFeed.layer)),
  Layer.mergeAll(
    WorktreeGitStatus.layer,
    WorktreeGitBranchChanges.layer,
    WorktreeGitChanges.layer,
    WorktreeGitTurns.layer,
    WorktreeGitCommits.layer,
    WorktreeGitComparison.layer,
    WorktreePastFile.layer,
    WorktreeGitDiff.layer,
  ).pipe(Layer.provide([HiramakeClient.layer, ShownWorktree.layer, GitReads.layer])),
  Layer.mergeAll(
    ProviderModels.layer,
    ReviewFile.layer,
    PutBackFiles.layer,
    LivePullRequest.layer,
    RefreshPullRequest.layer,
    MergePullRequest.layer,
    CancelAutoMerge.layer,
    MarkPullRequestReady.layer,
    RerunFailedChecks.layer,
    WorktreeFileList.layer,
    WorktreeFolder.layer,
    WorktreeFileContent.layer,
    SendGitAction.layer,
    PushBranch.layer,
    MergeFromBase.layer,
    MergeIntoBase.layer,
    PullMainWorktrees.layer,
    WorktreeTerminals.layer,
    OpenTerminal.layer,
    CloseTerminal.layer,
    StartRun.layer,
    StopRun.layer,
    AddRepository.layer,
    CreateRepository.layer,
    RemoveRepository.layer,
    RenameRepository.layer,
    CreateWorktree.layer,
    ChangeRepositoryIcon.layer,
    RemoveWorktree.layer,
    DiscardWorktree.layer,
    RunWorktreeSetup.layer,
    DeleteThread.layer,
    MarkThreadRead.layer,
    PickDirectory.layer,
    PickNewFolder.layer,
    OpenInEditor.layer,
    OpenInTerminal.layer,
    ReportShownWorktreeLive,
  ).pipe(Layer.provide(HiramakeClient.layer)),
  Layer.mergeAll(
    CreateProject.layer,
    UpdateProject.layer,
    LookAtProjects.layer,
    DeleteProject.layer,
    PauseProject.layer,
    ResumeProject.layer,
    StartProjectThreads.layer,
    DeclineProjectThread.layer,
    CompleteProjectThread.layer,
    ClearProjectWaits.layer,
    SettleProjectActions.layer,
    SaveProjectMemo.layer,
    DeleteProjectMemo.layer,
    ProjectMemoVersions.layer,
    ProjectUsage.layer,
    SetModel.layer,
    SetEffort.layer,
  ).pipe(Layer.provide(HiramakeClient.layer)),
  WorktreeFileImageUrl.layer,
  RefreshProjectMemos.layer,
  ConfirmDeleteProject.layer,
  ConfirmDeleteMemo.layer,
  RefreshWorktreeGit.layer,
  RetryComparisons.layer,
  RefreshAllWorktreeGit.layer,
  RefreshAllPullRequests.layer,
  RefreshProviderModels.layer,
  ConfirmInitGit.layer,
  ConfirmRemoveRepository.layer,
  ConfirmRemoveWorktree.layer,
  ConfirmSkipTeardown.layer,
  ConfirmDeleteThread.layer,
  ConfirmDiscardChanges.layer,
  ConfirmMergePullRequest.layer,
  CopyText.layer,
  ThreadsToOpen.layer,
  PullRequestsToOpen.layer,
  WindowInFront.layer,
  WindowVisible.layer,
  ShownWorktree.layer,
  SaveOpenTabs.layer,
  SaveLayout.layer,
);

export const App = AppNoDeps.pipe(Component.provide(AppDomainLive));
