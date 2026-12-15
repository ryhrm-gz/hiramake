import type { Html } from "effect/ui/html"
import { Button, Collapsible } from "effect/ui/kit"
import { WorktreeGitBadgeNoDeps } from "../git/WorktreeGitBadge"
import { withTip } from "../kit/Tip"
import {
  basenameOf,
  orderedProjects,
  type ProjectState,
  projectDisambiguator,
  projectPendingApprovalCount,
  threadsForProject,
  threadsForWorktree,
  type WorkspaceState,
  type WorktreeEntry,
  worktreeLabel,
  worktreesForProject,
} from "../../state/WorkspaceState"
import { AppMessage, type AppModel } from "./lib/AppModel"
import { approvalsLabel, badgeToneClass } from "./lib/labels"
import "./ProjectTree.css"

type H = Html.H<AppMessage>

/** What every row of the tree reads. */
export interface ProjectTreeState {
  readonly workspace: WorkspaceState
  readonly model: AppModel
  readonly connected: boolean
  /** The worktree the main pane shows, highlighted in the tree. */
  readonly activePath: string | null
  /** A project removal is in flight, so every remove button waits. */
  readonly removingProject: boolean
  /** A worktree deletion is waiting for the user to confirm it. */
  readonly confirmingRemoval: boolean
}

/**
 * ```
 * nav.app-project-tree
 * ├─ ProjectGroup (one per project)
 * └─ p.app-tree-empty (no projects)
 * ```
 */
export const ProjectTree = (h: H, state: Omit<ProjectTreeState, "workspace"> & { readonly workspace: WorkspaceState | null }) => {
  const workspace = state.workspace
  const projects = workspace !== null ? orderedProjects(workspace) : []
  return h.nav.attr("aria-label", "Projects").class("app-project-tree").children(
    projects.length === 0 || workspace === null
      ? h.p.class("app-tree-empty").children(
        state.connected ? "No projects yet. Select a git repository folder to add one." : "Waiting for server…",
      )
      : projects.map((project) => ProjectGroup(h, { ...state, workspace }, project, projects)),
  )
}

/**
 * ```
 * section.app-project-group (Collapsible)
 * ├─ div.app-project-row
 * │  ├─ button.app-project-toggle-btn  ProjectToggleLabel
 * │  └─ ProjectActions
 * └─ div.app-worktree-list
 *    └─ WorktreeRow (one per worktree)
 * ```
 */
const ProjectGroup = (
  h: H,
  state: ProjectTreeState,
  project: ProjectState,
  projects: ReadonlyArray<ProjectState>,
) => {
  const collapsed = state.model.collapsedProjects.includes(project.cwd)
  return Collapsible(h, {
    key: project.cwd,
    props: { open: !collapsed },
    onEmit: {
      Toggled: ({ open }) => AppMessage.ToggledProject({ cwd: project.cwd, open }),
      Settled: () => undefined,
    },
    view: (collapsible) =>
      collapsible.root(h.section.class("app-project-group")).children(
        h.div.class("app-project-row").children(
          withTip(h, {
            key: "toggle",
            label: project.cwd,
            trigger: collapsible.trigger(h.button.class("app-project-toggle-btn")).children(
              ProjectToggleLabel(h, state, project, projects, collapsed),
            ),
          }),
          ProjectActions(h, state, project),
        ),
        collapsible.panel(h.div.class("app-worktree-list"))?.children(
          worktreesForProject(state.workspace, project.cwd).map((entry) => WorktreeRow(h, state, entry)),
        ),
      ),
  })
}

/** Chevron, project name with its path hint, and (while collapsed) its pending approvals. */
const ProjectToggleLabel = (
  h: H,
  state: ProjectTreeState,
  project: ProjectState,
  projects: ReadonlyArray<ProjectState>,
  collapsed: boolean,
) => {
  const disambiguator = projectDisambiguator(project, projects)
  const approvalCount = projectPendingApprovalCount(threadsForProject(state.workspace, project.cwd))
  return [
    h.span
      .attr("aria-hidden", "true")
      .class("app-project-chevron")
      .children(collapsed ? "▸" : "▾"),
    h.span.class("app-project-label-group").children(
      h.span.class("app-project-name").children(basenameOf(project.cwd)),
      disambiguator !== null &&
        h.span.class("app-project-path-hint").children(disambiguator),
    ),
    collapsed &&
      approvalCount > 0 &&
      h.span
        .class("badge", "badge-approval")
        .children(approvalsLabel(approvalCount)),
  ]
}

/** `div.app-project-actions`: new worktree, remove project. */
const ProjectActions = (h: H, state: ProjectTreeState, project: ProjectState) => {
  const projectName = basenameOf(project.cwd)
  const creating = state.model.creatingWorktrees.includes(project.cwd)
  return h.div.class("app-project-actions").children(
    withTip(h, {
      key: "new-worktree",
      label: creating ? "Creating worktree…" : "New worktree",
      trigger: Button(h, {
        props: { disabled: !state.connected || creating },
        onPress: AppMessage.ClickedCreateWorktree({ projectCwd: project.cwd }),
      })
        .attr("aria-label", `New worktree in ${projectName}`)
        .attr("aria-busy", creating ? "true" : undefined)
        .class("app-icon-btn")
        .children(creating ? "…" : "+"),
    }),
    withTip(h, {
      key: "remove-project",
      label: "Remove project",
      trigger: Button(h, {
        props: { disabled: !state.connected || state.removingProject },
        onPress: AppMessage.ClickedRemoveProject({ cwd: project.cwd }),
      })
        .attr("aria-label", `Remove project ${projectName}`)
        .class("app-icon-btn")
        .children("×"),
    }),
  )
}

/**
 * ```
 * div.app-worktree-row
 * ├─ button.app-worktree-item  WorktreeRowLabel
 * └─ button.app-worktree-delete-btn (not on the project folder)
 * ```
 */
const WorktreeRow = (h: H, state: ProjectTreeState, entry: WorktreeEntry) => {
  const isActive = state.activePath === entry.path
  const deleting = state.model.removingWorktrees.includes(entry.path)
  return h.div
    .key(entry.path)
    .class("app-worktree-row")
    .children(
      withTip(h, {
        key: `select:${entry.path}`,
        label: entry.path,
        side: "right",
        trigger: Button(h, { onPress: AppMessage.SelectedWorktree({ path: entry.path }) })
          .attr("aria-current", isActive ? "true" : undefined)
          .attr("aria-busy", deleting ? "true" : undefined)
          .class("app-worktree-item", isActive && "app-worktree-item-active")
          .children(WorktreeRowLabel(h, state, entry, deleting)),
      }),
      !entry.isRoot &&
        withTip(h, {
          key: `delete:${entry.path}`,
          label: "Delete worktree",
          trigger: Button(h, {
            props: { disabled: !state.connected || deleting || state.confirmingRemoval },
            onPress: AppMessage.ClickedRemoveWorktree({ path: entry.path }),
          })
            .attr("aria-label", `Delete worktree ${worktreeLabel(entry)}`)
            .class("app-icon-btn", "app-worktree-delete-btn")
            .children("×"),
        }),
    )
}

/** Branch name, project-folder star, and the git / approval / running / deleting badges. */
const WorktreeRowLabel = (h: H, state: ProjectTreeState, entry: WorktreeEntry, deleting: boolean) => {
  const threads = threadsForWorktree(state.workspace, entry.path)
  const running = threads.filter((thread) => thread.status === "running").length
  const approvals = projectPendingApprovalCount(threads)
  return [
    h.span.class("app-worktree-name").children(worktreeLabel(entry)),
    entry.isRoot &&
      h.span
        .attr("aria-label", "project folder")
        .class("app-worktree-star")
        .children("★"),
    h.span.class("app-worktree-meta").children(
      WorktreeGitBadgeNoDeps(h, {
        key: `sidebar-git:${entry.path}`,
        props: { path: entry.path, connected: state.connected, variant: "sidebar" },
      }),
      approvals > 0 &&
        h.span
          .class("badge", "badge-approval")
          .children(approvalsLabel(approvals)),
      running > 0 &&
        h.span
          .class("badge", badgeToneClass("running"))
          .children("running"),
      deleting &&
        h.span
          .class("badge", badgeToneClass("idle"))
          .children("deleting…"),
    ),
  ]
}
