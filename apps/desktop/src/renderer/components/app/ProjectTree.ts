import type { Html } from "effect/ui/html"
import { Button, Collapsible } from "effect/ui/kit"
import { WorktreeGitBadgeNoDeps } from "../git/WorktreeGitBadge"
import { withTip } from "../kit/Tip"
import { approvalsLabel, badgeToneClass } from "./lib/labels"
import {
  SidebarMessage,
  type SidebarProjectItem,
  type SidebarProps,
  type SidebarWorktreeItem,
} from "./lib/SidebarModel"
import "./ProjectTree.css"

type H = Html.H<SidebarMessage>

/**
 * ```
 * nav.app-project-tree
 * ├─ ProjectGroup (one per project)
 * └─ p.app-tree-empty (no projects)
 * ```
 */
export const ProjectTree = (h: H, state: SidebarProps) =>
  h.nav.attr("aria-label", "Projects").class("app-project-tree").children(
    state.projects.length === 0
      ? h.p.class("app-tree-empty").children(
        state.connected ? "No projects yet. Select a git repository folder to add one." : "Waiting for server…",
      )
      : state.projects.map((project) => ProjectGroup(h, state, project)),
  )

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
  state: SidebarProps,
  project: SidebarProjectItem,
) =>
  Collapsible(h, {
    key: project.cwd,
    props: { open: !project.collapsed },
    onEmit: {
      Toggled: ({ open }) => SidebarMessage.ToggledProject({ cwd: project.cwd, open }),
      Settled: () => undefined,
    },
    view: (collapsible) =>
      collapsible.root(h.section.class("app-project-group")).children(
        h.div.class("app-project-row").children(
          withTip(h, {
            key: "toggle",
            label: project.cwd,
            trigger: collapsible.trigger(h.button.class("app-project-toggle-btn")).children(
              ProjectToggleLabel(h, project),
            ),
          }),
          ProjectActions(h, state, project),
        ),
        collapsible.panel(h.div.class("app-worktree-list"))?.children(
          project.worktrees.map((entry) => WorktreeRow(h, state, entry)),
        ),
      ),
  })

/** Chevron, project name with its path hint, and (while collapsed) its pending approvals. */
const ProjectToggleLabel = (h: H, project: SidebarProjectItem) => [
  h.span
    .attr("aria-hidden", "true")
    .class("app-project-chevron")
    .children(project.collapsed ? "▸" : "▾"),
  h.span.class("app-project-label-group").children(
    h.span.class("app-project-name").children(project.name),
    project.disambiguator !== null &&
      h.span.class("app-project-path-hint").children(project.disambiguator),
  ),
  project.collapsed &&
    project.approvalCount > 0 &&
    h.span
      .class("badge", "badge-approval")
      .children(approvalsLabel(project.approvalCount)),
]

/** `div.app-project-actions`: new worktree, remove project. */
const ProjectActions = (h: H, state: SidebarProps, project: SidebarProjectItem) =>
  h.div.class("app-project-actions").children(
    withTip(h, {
      key: "new-worktree",
      label: project.creating ? "Creating worktree…" : "New worktree",
      trigger: Button(h, {
        props: { disabled: !state.connected || project.creating },
        onPress: SidebarMessage.ClickedCreateWorktree({ projectCwd: project.cwd }),
      })
        .attr("aria-label", `New worktree in ${project.name}`)
        .attr("aria-busy", project.creating ? "true" : undefined)
        .class("app-icon-btn")
        .children(project.creating ? "…" : "+"),
    }),
    withTip(h, {
      key: "remove-project",
      label: "Remove project",
      trigger: Button(h, {
        props: { disabled: !state.connected || state.removingProject },
        onPress: SidebarMessage.ClickedRemoveProject({ cwd: project.cwd }),
      })
        .attr("aria-label", `Remove project ${project.name}`)
        .class("app-icon-btn")
        .children("×"),
    }),
  )

/**
 * ```
 * div.app-worktree-row
 * ├─ button.app-worktree-item  WorktreeRowLabel
 * └─ button.app-worktree-delete-btn (not on the project folder)
 * ```
 */
const WorktreeRow = (h: H, state: SidebarProps, entry: SidebarWorktreeItem) => {
  const isActive = state.activePath === entry.path
  return h.div
    .key(entry.path)
    .class("app-worktree-row")
    .children(
      withTip(h, {
        key: `select:${entry.path}`,
        label: entry.path,
        side: "right",
        trigger: Button(h, { onPress: SidebarMessage.SelectedWorktree({ path: entry.path }) })
          .attr("aria-current", isActive ? "true" : undefined)
          .attr("aria-busy", entry.deleting ? "true" : undefined)
          .class("app-worktree-item", isActive && "app-worktree-item-active")
          .children(WorktreeRowLabel(h, state.connected, entry)),
      }),
      !entry.isRoot &&
        withTip(h, {
          key: `delete:${entry.path}`,
          label: "Delete worktree",
          trigger: Button(h, {
            props: { disabled: !state.connected || entry.deleting || state.confirmingRemoval },
            onPress: SidebarMessage.ClickedRemoveWorktree({ path: entry.path }),
          })
            .attr("aria-label", `Delete worktree ${entry.label}`)
            .class("app-icon-btn", "app-worktree-delete-btn")
            .children("×"),
        }),
    )
}

/** Branch name, project-folder star, and the git / approval / running / deleting badges. */
const WorktreeRowLabel = (h: H, connected: boolean, entry: SidebarWorktreeItem) => [
  h.span.class("app-worktree-name").children(entry.label),
  entry.isRoot &&
    h.span
      .attr("aria-label", "project folder")
      .class("app-worktree-star")
      .children("★"),
  h.span.class("app-worktree-meta").children(
    WorktreeGitBadgeNoDeps(h, {
      key: `sidebar-git:${entry.path}`,
      props: { path: entry.path, connected, variant: "sidebar" },
    }),
    entry.approvalCount > 0 &&
      h.span
        .class("badge", "badge-approval")
        .children(approvalsLabel(entry.approvalCount)),
    entry.runningCount > 0 &&
      h.span
        .class("badge", badgeToneClass("running"))
        .children("running"),
    entry.deleting &&
      h.span
        .class("badge", badgeToneClass("idle"))
        .children("deleting…"),
  ),
]
