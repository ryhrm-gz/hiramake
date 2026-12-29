import { Schema } from "effect";
import { AsyncResult } from "effect/reactivity";
import { Mount, UiSchema } from "effect/ui";
import { Html } from "effect/ui/html";
import { type Language } from "@hiramake/i18n";
import { orderedProjects, projectName } from "@hiramake/protocol";
import { SidebarAction, type SidebarProjectItem, SidebarState } from "@hiramake/protocol/window";
import {
  failedThreadCount,
  isUnnamedWorktree,
  isWorktreeBeingNamed,
  projectDisambiguator,
  projectPendingApprovalCount,
  threadsForProject,
  threadsForWorktree,
  unreadThreadCount,
  worktreeLabel,
  worktreesForProject,
} from "../../state/WorkspaceState";
import { type AppModel } from "./lib/AppModel";
import { isConnected, type WorkspaceResult } from "./lib/selection";
import { ShowSidebar } from "./lib/windowParts";
import { WorktreeGitNoDeps } from "./WorktreeGit";

/** Derives compact summary props so text streaming or tab edits do not send the sidebar again. */
export function buildSidebarState(options: {
  readonly model: AppModel;
  readonly workspaceResult: WorkspaceResult;
  readonly activePath: string | null;
  /** The thread the user has before them. */
  readonly watchedThreads: ReadonlyArray<string>;
  readonly addingProject: boolean;
  readonly removingProject: boolean;
  readonly confirmingRemoval: boolean;
  readonly language?: Language | undefined;
}): SidebarState {
  const { model, workspaceResult, watchedThreads } = options;
  const connected = isConnected(workspaceResult);
  const workspace = AsyncResult.isSuccess(workspaceResult) ? workspaceResult.value : null;
  const projects: Array<SidebarProjectItem> =
    workspace === null
      ? []
      : orderedProjects(workspace).map((project, _index, ordered) => {
          const projectThreads = threadsForProject(workspace, project);
          return {
            cwd: project.cwd,
            name: projectName(project),
            disambiguator: projectDisambiguator(project, ordered),
            icon: project.icon,
            collapsed: model.collapsedProjects.includes(project.cwd),
            creating: model.creatingWorktrees.includes(project.cwd),
            approvalCount: projectPendingApprovalCount(projectThreads),
            unreadCount: unreadThreadCount(projectThreads, watchedThreads),
            failedCount: failedThreadCount(projectThreads, watchedThreads),
            worktrees: worktreesForProject(workspace, project).map((entry) => {
              const threads = threadsForWorktree(workspace, entry);
              return {
                path: entry.path,
                label: worktreeLabel(entry, options.language),
                unnamed: isUnnamedWorktree(entry),
                naming: isWorktreeBeingNamed(workspace, entry),
                isRoot: entry.worktreeId === null,
                runningCount: threads.filter((thread) => thread.status === "running").length,
                approvalCount: projectPendingApprovalCount(threads),
                unreadCount: unreadThreadCount(threads, watchedThreads),
                failedCount: failedThreadCount(threads, watchedThreads),
                hasSetup: entry.worktreeId !== null && project.commands.setup !== "",
                setupStatus: entry.setup?.status ?? null,
                deleting: model.removingWorktrees.includes(entry.path),
              };
            }),
          };
        });

  return {
    connected,
    projects,
    activePath: options.activePath,
    error: model.error,
    addingProject: options.addingProject,
    removingProject: options.removingProject,
    confirmingRemoval: options.confirmingRemoval,
  };
}

const SidebarMessage = UiSchema.TaggedEnum({ Acted: { action: SidebarAction } });

/**
 * The window's sidebar with the projects and their worktrees, which the app draws (`SidebarView.swift`). What git says
 * of each worktree goes there on its own.
 *
 * ```
 * div (shows nothing)  ShowSidebar
 * └─ WorktreeGit (one per worktree)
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
        h.props.projects.flatMap((project) =>
          project.worktrees.map(({ path }) =>
            WorktreeGitNoDeps(h, { key: path, props: { path, connected: h.props.connected } }),
          ),
        ),
      ),
});
