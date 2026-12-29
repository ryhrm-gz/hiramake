import { Schema } from "effect";
import { AsyncResult } from "effect/reactivity";
import { Mount, UiSchema } from "effect/ui";
import { Html } from "effect/ui/html";
import { type Language } from "@hiramake/i18n";
import {
  orderedProjects,
  orderedRepositories,
  type ProjectState,
  projectThreadStatus,
  type ProjectThreadStatus,
  projectWorktrees,
  repositoryName,
  type ThreadState,
  type WorkspaceState,
} from "@hiramake/protocol";
import {
  SidebarAction,
  type SidebarProjectItem,
  type SidebarRepositoryItem,
  SidebarState,
} from "@hiramake/protocol/window";
import {
  failedThreadCount,
  isUnnamedWorktree,
  isWorktreeBeingNamed,
  repositoryDisambiguator,
  repositoryPendingApprovalCount,
  runningThreadCount,
  threadsForRepository,
  threadsForWorktree,
  unreadThreadCount,
  usageStopIn,
  type WorktreeEntry,
  worktreeLabel,
  worktreeOf,
  worktreesForRepository,
} from "../../state/WorkspaceState";
import { type AppModel } from "./lib/AppModel";
import { isConnected, type WorkspaceResult } from "./lib/selection";
import { ShowSidebar } from "./lib/windowParts";
import { WorktreeGitNoDeps } from "./WorktreeGit";
import { WorktreeRunsNoDeps } from "./WorktreeRuns";

interface SidebarContext {
  readonly model: AppModel;
  readonly workspace: WorkspaceState;
  readonly watchedThreads: ReadonlyArray<string>;
  readonly language: Language | undefined;
}

const threadCounts = (threads: ReadonlyArray<ThreadState>, watchedThreads: ReadonlyArray<string>) => ({
  runningCount: runningThreadCount(threads),
  approvalCount: repositoryPendingApprovalCount(threads),
  unreadCount: unreadThreadCount(threads, watchedThreads),
  failedCount: failedThreadCount(threads, watchedThreads),
});

const worktreeItem = (
  { model, workspace, watchedThreads, language }: SidebarContext,
  entry: WorktreeEntry,
  projectStatus: ProjectThreadStatus | null,
): SidebarRepositoryItem["worktrees"][number] => {
  const threads = threadsForWorktree(workspace, entry);
  const counts = threadCounts(threads, watchedThreads);
  return {
    path: entry.path,
    label: worktreeLabel(entry, language),
    unnamed: isUnnamedWorktree(entry),
    naming: isWorktreeBeingNamed(workspace, entry),
    isRoot: entry.worktreeId === null,
    ...counts,
    // How it stands in its project says whether there is anything to look at.
    ...(projectStatus === null ? {} : { unreadCount: 0, failedCount: 0 }),
    stopped: usageStopIn(threads),
    hasSetup:
      entry.worktreeId !== null && workspace.repositories.get(entry.repositoryId)?.commands.setup !== "",
    setupStatus: entry.setup?.status ?? null,
    deleting: model.removingWorktrees.includes(entry.path),
    projectStatus,
  };
};

const repositoryItems = (context: SidebarContext): ReadonlyArray<SidebarRepositoryItem> => {
  const { model, workspace, watchedThreads } = context;
  const inProjects = projectWorktrees(workspace);
  const isOwn = ({ worktreeId }: { readonly worktreeId: string | null }) =>
    worktreeId === null || !inProjects.has(worktreeId);
  return orderedRepositories(workspace).map((repository, _index, ordered) => ({
    cwd: repository.cwd,
    name: repositoryName(repository),
    disambiguator: repositoryDisambiguator(repository, ordered),
    icon: repository.icon,
    collapsed: model.collapsedRepositories.includes(repository.cwd),
    creating: model.creatingWorktrees.includes(repository.cwd),
    ...threadCounts(threadsForRepository(workspace, repository).filter(isOwn), watchedThreads),
    worktrees: worktreesForRepository(workspace, repository)
      .filter(isOwn)
      .map((entry) => worktreeItem(context, entry, null)),
  }));
};

/** The project's row, with the worktrees of its threads below it, the newest first. */
const projectItem = (context: SidebarContext, project: ProjectState): SidebarProjectItem => {
  const { model, workspace, watchedThreads } = context;
  const collapsed = model.collapsedProjects.includes(project.projectId);
  const members = project.threads.toReversed().map((item) => {
    const thread = item.threadId === null ? undefined : workspace.threads.get(item.threadId);
    const entry = thread === undefined ? undefined : worktreeOf(workspace, thread);
    return { status: projectThreadStatus(workspace, project, item), thread, entry };
  });
  const worktrees = members.flatMap(({ status, entry }) =>
    entry === undefined || entry.worktreeId === null ? [] : [worktreeItem(context, entry, status)],
  );
  const lead = workspace.threads.get(project.leadId);
  const counts = threadCounts(lead === undefined ? [] : [lead], watchedThreads);
  // One that could not be started has no row of its own, so the project's always counts it.
  const hidden = members.filter(({ entry }) => collapsed || entry === undefined);
  return {
    projectId: project.projectId,
    path: project.folder,
    name: project.name,
    collapsed,
    paused: project.paused !== null,
    deleting: model.deletingProjects.includes(project.projectId),
    ...counts,
    runningCount: counts.runningCount + hidden.filter(({ status }) => status === "working").length,
    approvalCount: counts.approvalCount + hidden.filter(({ status }) => status === "needsYou").length,
    worktrees,
  };
};

/** Derives compact summary props so text streaming or tab edits do not send the sidebar again. */
export function buildSidebarState(options: {
  readonly model: AppModel;
  readonly workspaceResult: WorkspaceResult;
  readonly activePath: string | null;
  /** The thread the user has before them. */
  readonly watchedThreads: ReadonlyArray<string>;
  readonly addingRepository: boolean;
  readonly removingRepository: boolean;
  readonly confirmingRemoval: boolean;
  readonly language?: Language | undefined;
}): SidebarState {
  const { model, workspaceResult, watchedThreads } = options;
  const connected = isConnected(workspaceResult);
  const workspace = AsyncResult.isSuccess(workspaceResult) ? workspaceResult.value : null;
  const context = workspace === null ? null : { model, workspace, watchedThreads, language: options.language };

  return {
    connected,
    projects:
      context === null ? [] : orderedProjects(context.workspace).map((project) => projectItem(context, project)),
    repositories: context === null ? [] : repositoryItems(context),
    activePath: options.activePath,
    error: model.error,
    addingRepository: options.addingRepository,
    removingRepository: options.removingRepository,
    confirmingRemoval: options.confirmingRemoval,
    creatingProject: model.creatingProject,
  };
}

const SidebarMessage = UiSchema.TaggedEnum({ Acted: { action: SidebarAction } });

/**
 * The window's sidebar with the projects, the repositories and the worktrees of both, which the app draws (`SidebarView.swift`). What git says
 * of each worktree goes there on its own, and so does what runs in it.
 *
 * ```
 * div (shows nothing)  ShowSidebar
 * ├─ WorktreeGit  (one per worktree)
 * └─ WorktreeRuns (one per worktree)
 * ```
 */
export const SidebarNoDeps = Html.component({
  name: "Sidebar",
  props: SidebarState,
  model: Schema.Null,
  message: SidebarMessage,
  events: SidebarAction,
}).make({
  init: () => null,
  update: { Acted: ($, { action }) => $.emit(action) },
  view: (h) =>
    h.div
      .class("hidden")
      .onMount(ShowSidebar({ state: h.props }).pipe(Mount.map((action) => SidebarMessage.Acted({ action }))))
      .children(
        [...h.props.projects, ...h.props.repositories].flatMap(({ worktrees }) =>
          worktrees.flatMap(({ path }) => {
            const props = { path, connected: h.props.connected };
            return [WorktreeGitNoDeps(h, { key: path, props }), WorktreeRunsNoDeps(h, { key: path, props })];
          }),
        ),
      ),
});
