import { Schema } from "effect"
import { AsyncResult } from "effect/reactivity"
import type { Html as HtmlNS } from "effect/ui/html"
import { Html } from "effect/ui/html"
import { Button } from "effect/ui/kit"
import {
  basenameOf,
  orderedProjects,
  projectDisambiguator,
  projectPendingApprovalCount,
  threadsForProject,
  threadsForWorktree,
  worktreeLabel,
  worktreesForProject,
} from "../../state/WorkspaceState"
import { type AppModel } from "./lib/AppModel"
import { isConnected, type WorkspaceResult } from "./lib/selection"
import {
  type ConnectionStatus,
  SidebarEvents,
  SidebarMessage,
  type SidebarProjectItem,
  SidebarProps,
} from "./lib/SidebarModel"
import { ProjectTree } from "./ProjectTree"
import "./Sidebar.css"

export { SidebarEvents, SidebarMessage, SidebarProps }

type H = HtmlNS.H<SidebarMessage>

const resolveConnectionStatus = (result: WorkspaceResult): ConnectionStatus =>
  AsyncResult.isInitial(result)
    ? "connecting"
    : AsyncResult.isFailure(result)
    ? "offline"
    : result.waiting
    ? "reconnecting"
    : "connected"

const connectionBadge = (status: ConnectionStatus) => {
  switch (status) {
    case "connecting":
      return { label: "Connecting…", className: "app-conn-connecting" }
    case "offline":
      return { label: "Offline", className: "app-conn-offline" }
    case "reconnecting":
      return { label: "Reconnecting…", className: "app-conn-connecting" }
    case "connected":
      return { label: "Connected", className: "app-conn-connected" }
  }
}

/** Derives compact summary props so text streaming or tab edits do not re-render Sidebar. */
export function buildSidebarProps(options: {
  readonly model: AppModel
  readonly workspaceResult: WorkspaceResult
  readonly activePath: string | null
  readonly addingProject: boolean
  readonly removingProject: boolean
  readonly confirmingRemoval: boolean
}): SidebarProps {
  const { model, workspaceResult } = options
  const connected = isConnected(workspaceResult)
  const workspace = AsyncResult.isSuccess(workspaceResult) ? workspaceResult.value : null
  const ordered = workspace !== null ? orderedProjects(workspace) : []
  const projects: Array<SidebarProjectItem> = workspace === null
    ? []
    : ordered.map((project) => ({
      cwd: project.cwd,
      name: basenameOf(project.cwd),
      disambiguator: projectDisambiguator(project, ordered),
      collapsed: model.collapsedProjects.includes(project.cwd),
      creating: model.creatingWorktrees.includes(project.cwd),
      approvalCount: projectPendingApprovalCount(threadsForProject(workspace, project.cwd)),
      worktrees: worktreesForProject(workspace, project.cwd).map((entry) => {
        const threads = threadsForWorktree(workspace, entry.path)
        return {
          path: entry.path,
          label: worktreeLabel(entry),
          isRoot: entry.isRoot,
          runningCount: threads.filter((thread) => thread.status === "running").length,
          approvalCount: projectPendingApprovalCount(threads),
          deleting: model.removingWorktrees.includes(entry.path),
        }
      }),
    }))

  return {
    connectionStatus: resolveConnectionStatus(workspaceResult),
    connected,
    projects,
    activePath: options.activePath,
    showSettings: model.showSettings,
    error: model.error,
    addingProject: options.addingProject,
    removingProject: options.removingProject,
    confirmingRemoval: options.confirmingRemoval,
  }
}

/**
 * Isolated sidebar component so streaming deltas, tab switches, or terminal resizes do not re-render it.
 *
 * ```
 * aside.app-sidebar
 * ├─ SidebarHeader
 * ├─ ProjectsBar
 * ├─ SidebarAlert (while there is an error)
 * ├─ ProjectTree
 * └─ SidebarFooter
 * ```
 */
export const SidebarNoDeps = Html.component({
  name: "Sidebar",
  props: SidebarProps,
  model: Schema.Null,
  message: SidebarMessage,
  events: SidebarEvents,
}).make({
  init: () => null,
  update: {
    ClickedAddProject: ($) => $.emit(SidebarEvents.ClickedAddProject()),
    DismissedError: ($) => $.emit(SidebarEvents.DismissedError()),
    ClickedSettings: ($) => $.emit(SidebarEvents.ClickedSettings()),
    ToggledProject: ($, { cwd, open }) => $.emit(SidebarEvents.ToggledProject({ cwd, open })),
    ClickedCreateWorktree: ($, { projectCwd }) => $.emit(SidebarEvents.ClickedCreateWorktree({ projectCwd })),
    ClickedRemoveProject: ($, { cwd }) => $.emit(SidebarEvents.ClickedRemoveProject({ cwd })),
    SelectedWorktree: ($, { path }) => $.emit(SidebarEvents.SelectedWorktree({ path })),
    ClickedRemoveWorktree: ($, { path }) => $.emit(SidebarEvents.ClickedRemoveWorktree({ path })),
  },
  view: (h) => {
    const props = h.props
    return h.aside.class("app-sidebar").children(
      SidebarHeader(h, props.connectionStatus),
      ProjectsBar(h, { connected: props.connected, adding: props.addingProject }),
      props.error !== null && SidebarAlert(h, props.error),
      ProjectTree(h, props),
      SidebarFooter(h, props.showSettings),
    )
  },
})

/** `header.app-sidebar-header`: the brand and the server connection badge. */
const SidebarHeader = (h: H, connectionStatus: ConnectionStatus) => {
  const status = connectionBadge(connectionStatus)
  return h.header.class("app-titlebar", "app-sidebar-header").children(
    h.h1.class("app-brand").children("ade"),
    h.span
      .attr("role", "status")
      .class("app-conn-badge", status.className)
      .children(status.label),
  )
}

/** `div.app-projects-bar`: the "Projects" title and the add-project button. */
const ProjectsBar = (h: H, options: { readonly connected: boolean; readonly adding: boolean }) =>
  h.div.class("app-projects-bar").children(
    h.span.class("app-projects-title").children("Projects"),
    Button(h, {
      props: { disabled: !options.connected || options.adding },
      onPress: SidebarMessage.ClickedAddProject(),
    })
      .class("btn", "btn-secondary", "app-add-project-btn")
      .children(options.adding ? "Adding…" : "Add project"),
  )

/** `div.app-sidebar-alert`: the last sidebar action's error, dismissable. */
const SidebarAlert = (h: H, error: string) =>
  h.div.attr("role", "alert").class("app-sidebar-alert").children(
    h.span(error),
    Button(h, { onPress: SidebarMessage.DismissedError() })
      .class("app-btn-close")
      .attr("aria-label", "Dismiss sidebar error")
      .children("×"),
  )

/** `div.app-sidebar-footer`: the settings button. */
const SidebarFooter = (h: H, showSettings: boolean) =>
  h.div.class("app-sidebar-footer").children(
    Button(h, { onPress: SidebarMessage.ClickedSettings() })
      .attr("aria-current", showSettings ? "page" : undefined)
      .class("app-footer-btn", showSettings && "app-footer-btn-active")
      .children("⚙︎ Settings"),
  )
