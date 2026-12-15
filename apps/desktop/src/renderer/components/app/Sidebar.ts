import { AsyncResult } from "effect/reactivity"
import type { Html } from "effect/ui/html"
import { Button } from "effect/ui/kit"
import { AppMessage, type AppModel } from "./lib/AppModel"
import { ProjectTree } from "./ProjectTree"
import { isConnected, type WorkspaceResult } from "./lib/selection"
import "./Sidebar.css"

type H = Html.H<AppMessage>

/**
 * ```
 * aside.app-sidebar
 * ├─ SidebarHeader
 * ├─ ProjectsBar
 * ├─ SidebarAlert (while there is an error)
 * ├─ ProjectTree
 * └─ SidebarFooter
 * ```
 */
export const Sidebar = (h: H, options: {
  readonly model: AppModel
  readonly workspaceResult: WorkspaceResult
  readonly activePath: string | null
  /** The folder picker or the add-project request is running. */
  readonly addingProject: boolean
  readonly removingProject: boolean
  readonly confirmingRemoval: boolean
}) => {
  const { model, workspaceResult } = options
  const connected = isConnected(workspaceResult)
  return h.aside.class("app-sidebar").children(
    SidebarHeader(h, workspaceResult),
    ProjectsBar(h, { connected, adding: options.addingProject }),
    model.error !== null && SidebarAlert(h, model.error),
    ProjectTree(h, {
      workspace: AsyncResult.isSuccess(workspaceResult) ? workspaceResult.value : null,
      model,
      connected,
      activePath: options.activePath,
      removingProject: options.removingProject,
      confirmingRemoval: options.confirmingRemoval,
    }),
    SidebarFooter(h, model.showSettings),
  )
}

const connectionStatus = (result: WorkspaceResult) =>
  AsyncResult.isInitial(result)
    ? { label: "Connecting…", className: "app-conn-connecting" }
    : AsyncResult.isFailure(result)
    ? { label: "Offline", className: "app-conn-offline" }
    : result.waiting
    ? { label: "Reconnecting…", className: "app-conn-connecting" }
    : { label: "Connected", className: "app-conn-connected" }

/** `header.app-sidebar-header`: the brand and the server connection badge. */
const SidebarHeader = (h: H, workspaceResult: WorkspaceResult) => {
  const status = connectionStatus(workspaceResult)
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
      onPress: AppMessage.ClickedAddProject(),
    })
      .class("btn", "btn-secondary", "app-add-project-btn")
      .children(options.adding ? "Adding…" : "Add project"),
  )

/** `div.app-sidebar-alert`: the last sidebar action's error, dismissable. */
const SidebarAlert = (h: H, error: string) =>
  h.div.attr("role", "alert").class("app-sidebar-alert").children(
    h.span(error),
    Button(h, { onPress: AppMessage.DismissedSidebarError() })
      .class("app-btn-close")
      .attr("aria-label", "Dismiss sidebar error")
      .children("×"),
  )

/** `div.app-sidebar-footer`: the settings button. */
const SidebarFooter = (h: H, showSettings: boolean) =>
  h.div.class("app-sidebar-footer").children(
    Button(h, { onPress: AppMessage.ClickedSettings() })
      .attr("aria-current", showSettings ? "page" : undefined)
      .class("app-footer-btn", showSettings && "app-footer-btn-active")
      .children("⚙︎ Settings"),
  )
