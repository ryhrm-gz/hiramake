import { Schema } from "effect";
import { AsyncResult } from "effect/reactivity";
import { Mount, UiSchema } from "effect/ui";
import { Html } from "effect/ui/html";
import { type Language } from "@hiramake/i18n";
import { orderedRepositories, repositoryName } from "@hiramake/protocol";
import { SidebarAction, type SidebarRepositoryItem, SidebarState } from "@hiramake/protocol/window";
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
  worktreeLabel,
  worktreesForRepository,
} from "../../state/WorkspaceState";
import { type AppModel } from "./lib/AppModel";
import { isConnected, type WorkspaceResult } from "./lib/selection";
import { ShowSidebar } from "./lib/windowParts";
import { WorktreeGitNoDeps } from "./WorktreeGit";
import { WorktreeRunsNoDeps } from "./WorktreeRuns";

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
  const repositories: Array<SidebarRepositoryItem> =
    workspace === null
      ? []
      : orderedRepositories(workspace).map((repository, _index, ordered) => {
          const repositoryThreads = threadsForRepository(workspace, repository);
          return {
            cwd: repository.cwd,
            name: repositoryName(repository),
            disambiguator: repositoryDisambiguator(repository, ordered),
            icon: repository.icon,
            collapsed: model.collapsedRepositories.includes(repository.cwd),
            creating: model.creatingWorktrees.includes(repository.cwd),
            runningCount: runningThreadCount(repositoryThreads),
            approvalCount: repositoryPendingApprovalCount(repositoryThreads),
            unreadCount: unreadThreadCount(repositoryThreads, watchedThreads),
            failedCount: failedThreadCount(repositoryThreads, watchedThreads),
            worktrees: worktreesForRepository(workspace, repository).map((entry) => {
              const threads = threadsForWorktree(workspace, entry);
              return {
                path: entry.path,
                label: worktreeLabel(entry, options.language),
                unnamed: isUnnamedWorktree(entry),
                naming: isWorktreeBeingNamed(workspace, entry),
                isRoot: entry.worktreeId === null,
                runningCount: runningThreadCount(threads),
                approvalCount: repositoryPendingApprovalCount(threads),
                unreadCount: unreadThreadCount(threads, watchedThreads),
                failedCount: failedThreadCount(threads, watchedThreads),
                stopped: usageStopIn(threads),
                hasSetup: entry.worktreeId !== null && repository.commands.setup !== "",
                setupStatus: entry.setup?.status ?? null,
                deleting: model.removingWorktrees.includes(entry.path),
              };
            }),
          };
        });

  return {
    connected,
    repositories,
    activePath: options.activePath,
    error: model.error,
    addingRepository: options.addingRepository,
    removingRepository: options.removingRepository,
    confirmingRemoval: options.confirmingRemoval,
  };
}

const SidebarMessage = UiSchema.TaggedEnum({ Acted: { action: SidebarAction } });

/**
 * The window's sidebar with the repositories and their worktrees, which the app draws (`SidebarView.swift`). What git says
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
        h.props.repositories.flatMap((repository) =>
          repository.worktrees.flatMap(({ path }) => {
            const props = { path, connected: h.props.connected };
            return [WorktreeGitNoDeps(h, { key: path, props }), WorktreeRunsNoDeps(h, { key: path, props })];
          }),
        ),
      ),
});
