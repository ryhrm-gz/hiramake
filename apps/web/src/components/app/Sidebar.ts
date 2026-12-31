import { Schema } from "effect";
import { AsyncResult } from "effect/reactivity";
import { Mount, UiSchema } from "effect/ui";
import { Html } from "effect/ui/html";
import { type Language } from "@hiramake/i18n";
import {
  isAtWork,
  orderedProjects,
  orderedRepositories,
  type ProjectState,
  projectThreadStatus,
  type ProjectThreadStatus,
  repositoryName,
  type ThreadState,
  type WorkspaceState,
} from "@hiramake/protocol";
import {
  SidebarAction,
  type SidebarProjectItem,
  type SidebarRepositoryItem,
  SidebarState,
  type SidebarThreadItem,
} from "@hiramake/protocol/window";
import {
  archivedWorktreeOf,
  basenameOf,
  failedThreadCount,
  isThreadArchived,
  isThreadBeingNamed,
  isThreadUnread,
  isUnnamedWorktree,
  isWorktreeBeingNamed,
  orderedVisibleThreads,
  pendingApprovalCount,
  repositoryDisambiguator,
  repositoryPendingApprovalCount,
  runningThreadCount,
  threadsForRepository,
  threadsForWorktree,
  threadTitle,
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
    hasSetup: entry.worktreeId !== null && workspace.repositories.get(entry.repositoryId)?.commands.setup !== "",
    setupStatus: entry.setup?.status ?? null,
    deleting: model.removingWorktrees.includes(entry.path),
    projectStatus,
  };
};

/** How each worktree that works for a project stands in it, by the worktree's id. */
const projectStatuses = (workspace: WorkspaceState): ReadonlyMap<string, ProjectThreadStatus> => {
  const statuses = new Map<string, ProjectThreadStatus>();
  for (const project of workspace.projects.values()) {
    for (const item of project.threads) {
      const worktreeId = item.threadId === null ? null : workspace.threads.get(item.threadId)?.worktreeId;
      const status = projectThreadStatus(workspace, project, item);
      if (worktreeId != null && status !== null) statuses.set(worktreeId, status);
    }
  }
  return statuses;
};

/** How each project member thread stands in its project, by `threadId`. */
const projectThreadMeta = (
  workspace: WorkspaceState,
): ReadonlyMap<string, { readonly projectName: string; readonly projectStatus: ProjectThreadStatus | null }> => {
  const meta = new Map<string, { readonly projectName: string; readonly projectStatus: ProjectThreadStatus | null }>();
  for (const project of workspace.projects.values()) {
    for (const item of project.threads) {
      if (item.threadId === null) continue;
      meta.set(item.threadId, {
        projectName: project.name,
        projectStatus: projectThreadStatus(workspace, project, item),
      });
    }
  }
  return meta;
};

const threadItems = ({ workspace, watchedThreads, language }: SidebarContext): ReadonlyArray<SidebarThreadItem> => {
  const metaByThread = projectThreadMeta(workspace);
  const items: Array<SidebarThreadItem> = [];
  for (const thread of orderedVisibleThreads(workspace)) {
    if (thread.delegatedBy !== null || thread.project?.role === "lead" || thread.repositoryId === null) continue;
    const repository = workspace.repositories.get(thread.repositoryId);
    if (repository === undefined || repository.removed) continue;
    const activeWorktree = worktreeOf(workspace, thread);
    const archivedWorktree = activeWorktree === undefined ? archivedWorktreeOf(workspace, thread) : undefined;
    if (activeWorktree === undefined && archivedWorktree === undefined) continue;
    const meta = metaByThread.get(thread.threadId);
    const projectName =
      meta?.projectName ??
      (thread.project === null ? null : (workspace.projects.get(thread.project.projectId)?.name ?? null));
    const projectStatus = meta?.projectStatus ?? null;
    const unread = projectStatus === null && isThreadUnread(thread, watchedThreads);
    const worktreePath = activeWorktree?.path ?? repository.cwd;
    const label =
      activeWorktree !== undefined
        ? worktreeLabel(activeWorktree, language)
        : (archivedWorktree!.title ?? archivedWorktree!.branch ?? basenameOf(archivedWorktree!.path));
    items.push({
      threadId: thread.threadId,
      title: threadTitle(thread, language),
      naming: isThreadBeingNamed(workspace, thread),
      repositoryCwd: repository.cwd,
      repositoryName: repositoryName(repository),
      worktreePath,
      worktreeLabel: label,
      isRootWorktree: thread.worktreeId === null,
      projectName,
      projectStatus,
      provider: thread.provider,
      running: isAtWork(thread),
      approvalCount: pendingApprovalCount(workspace, thread),
      unread,
      failed: unread && thread.failed,
      stopped: usageStopIn([thread]),
      lastActiveAt: thread.lastActiveAt,
      archived: isThreadArchived(workspace, thread),
    });
  }
  return items;
};

const repositoryItems = (context: SidebarContext): ReadonlyArray<SidebarRepositoryItem> => {
  const { model, workspace, watchedThreads } = context;
  const statuses = projectStatuses(workspace);
  const statusOf = ({ worktreeId }: { readonly worktreeId: string | null }) =>
    worktreeId === null ? null : (statuses.get(worktreeId) ?? null);
  return orderedRepositories(workspace).map((repository, _index, ordered) => {
    const threads = threadsForRepository(workspace, repository);
    // As in the rows of the worktrees, nothing is unread in those of a project.
    const own = threads.filter((thread) => statusOf(thread) === null);
    return {
      cwd: repository.cwd,
      name: repositoryName(repository),
      disambiguator: repositoryDisambiguator(repository, ordered),
      icon: repository.icon,
      collapsed: model.collapsedRepositories.includes(repository.cwd),
      creating: model.creatingWorktrees.includes(repository.cwd),
      ...threadCounts(threads, watchedThreads),
      unreadCount: unreadThreadCount(own, watchedThreads),
      failedCount: failedThreadCount(own, watchedThreads),
      worktrees: worktreesForRepository(workspace, repository).map((entry) =>
        worktreeItem(context, entry, statusOf(entry)),
      ),
    };
  });
};

/** The project's row, which tells of its lead and of all its threads. */
const projectItem = (context: SidebarContext, project: ProjectState): SidebarProjectItem => {
  const { model, workspace, watchedThreads } = context;
  const statuses = project.threads.map((item) => projectThreadStatus(workspace, project, item));
  const lead = workspace.threads.get(project.leadId);
  const counts = threadCounts(lead === undefined ? [] : [lead], watchedThreads);
  return {
    projectId: project.projectId,
    path: project.folder,
    name: project.name,
    paused: project.paused !== null,
    deleting: model.deletingProjects.includes(project.projectId),
    ...counts,
    runningCount: counts.runningCount + statuses.filter((status) => status === "working").length,
    approvalCount: counts.approvalCount + statuses.filter((status) => status === "needsYou").length,
  };
};

/** Derives compact summary props so text streaming or tab edits do not send the sidebar again. */
export function buildSidebarState(options: {
  readonly model: AppModel;
  readonly workspaceResult: WorkspaceResult;
  readonly activePath: string | null;
  readonly activeThreadId?: string | null | undefined;
  readonly isNewThread?: boolean | undefined;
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
    threads: context === null ? [] : threadItems(context),
    activePath: options.activePath,
    activeThreadId: options.activeThreadId ?? null,
    isNewThread: options.isNewThread ?? false,
    error: model.error,
    addingRepository: options.addingRepository,
    removingRepository: options.removingRepository,
    confirmingRemoval: options.confirmingRemoval,
  };
}

const SidebarMessage = UiSchema.TaggedEnum({ Acted: { action: SidebarAction } });

/**
 * The window's sidebar with the projects, the repositories and their worktrees, which the app draws
 * (`SidebarView.swift`). What git says of each worktree goes there on its own, and so does what runs in it.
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
        h.props.repositories.flatMap(({ worktrees }) =>
          worktrees.flatMap(({ path }) => {
            const props = { path, connected: h.props.connected };
            return [WorktreeGitNoDeps(h, { key: path, props }), WorktreeRunsNoDeps(h, { key: path, props })];
          }),
        ),
      ),
});
