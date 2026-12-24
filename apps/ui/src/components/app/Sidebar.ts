import { Schema } from "effect";
import { AsyncResult } from "effect/reactivity";
import { Mount, UiSchema } from "effect/ui";
import { Html } from "effect/ui/html";
import { hasWorktreeSetup, orderedProjects } from "@hiramake/protocol";
import { SidebarAction, type SidebarProjectItem, SidebarState } from "@hiramake/protocol/window";
import {
  basenameOf,
  isUnnamedWorktree,
  projectDisambiguator,
  projectPendingApprovalCount,
  threadsForProject,
  threadsForWorktree,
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
  readonly addingProject: boolean;
  readonly removingProject: boolean;
  readonly confirmingRemoval: boolean;
}): SidebarState {
  const { model, workspaceResult } = options;
  const connected = isConnected(workspaceResult);
  const workspace = AsyncResult.isSuccess(workspaceResult) ? workspaceResult.value : null;
  const ordered = workspace !== null ? orderedProjects(workspace) : [];
  const projects: Array<SidebarProjectItem> =
    workspace === null
      ? []
      : ordered.map((project) => ({
          cwd: project.cwd,
          name: basenameOf(project.cwd),
          disambiguator: projectDisambiguator(project, ordered),
          collapsed: model.collapsedProjects.includes(project.cwd),
          creating: model.creatingWorktrees.includes(project.cwd),
          approvalCount: projectPendingApprovalCount(threadsForProject(workspace, project)),
          worktrees: worktreesForProject(workspace, project).map((entry) => {
            const threads = threadsForWorktree(workspace, entry);
            return {
              path: entry.path,
              label: worktreeLabel(entry),
              branch: entry.branch,
              unnamed: isUnnamedWorktree(entry),
              isRoot: entry.worktreeId === null,
              runningCount: threads.filter((thread) => thread.status === "running").length,
              approvalCount: projectPendingApprovalCount(threads),
              hasSetup: entry.worktreeId !== null && hasWorktreeSetup(project.worktreeSetup),
              setupStatus: entry.setup?.status ?? null,
              deleting: model.removingWorktrees.includes(entry.path),
            };
          }),
        }));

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
          project.worktrees.map(({ path, branch }) =>
            WorktreeGitNoDeps(h, { key: path, props: { path, branch, connected: h.props.connected } }),
          ),
        ),
      ),
});
