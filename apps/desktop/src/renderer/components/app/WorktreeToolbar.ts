import type { Html } from "effect/ui/html"
import { Button, Menu, Toolbar } from "effect/ui/kit"
import { WorktreeGitBadgeNoDeps } from "../git/WorktreeGitBadge"
import { withTip } from "../kit/Tip"
import {
  archivedWorktreeOf,
  historyForWorktree,
  providerLabel,
  type ThreadState,
  threadTitle,
  type WorkspaceState,
  type WorktreeEntry,
  worktreeLabel,
} from "../../state/WorkspaceState"
import { AppMessage, type AppModel } from "./lib/AppModel"
import { approvalsLabel, badgeToneClass } from "./lib/labels"
import "./WorktreeToolbar.css"

type H = Html.H<AppMessage>

const toolbarItems = ["new-tab", "history", "changes", "terminal", "editor", "external-terminal", "copy-path"]
  .map((value) => ({ value }))

/**
 * ```
 * div.app-tab-bar-actions (Toolbar)
 * ├─ button "+"            new tab
 * ├─ span.app-menu-anchor  thread history (Menu)
 * │  ├─ button "◷"
 * │  └─ div.app-history-menu
 * │     ├─ p.app-history-heading
 * │     └─ div.app-history-item  HistoryItemLabel (one per thread)
 * ├─ button "Changes"      WorktreeGitBadge
 * ├─ button "Terminal"     terminal drawer
 * ├─ div.app-tab-action-divider
 * ├─ button "Editor"
 * ├─ button "Terminal ↗"
 * └─ button "Copy path"
 * ```
 */
export const WorktreeToolbar = (h: H, options: {
  readonly entry: WorktreeEntry
  readonly workspace: WorkspaceState
  readonly model: AppModel
  readonly connected: boolean
  readonly diffActive: boolean
}) => {
  const { entry, workspace, model } = options
  const history = historyForWorktree(workspace, entry)
  const historyItems = history.map((thread) => ({ value: thread.threadId, label: threadTitle(thread) }))
  return Toolbar(h, {
    key: `actions:${entry.path}`,
    props: { items: toolbarItems },
    view: (toolbar) =>
      toolbar.root(h.div.attr("aria-label", "Worktree actions").class("app-tab-bar-actions")).children(
        withTip(h, {
          key: "new-tab",
          label: "New tab",
          trigger: Button(h, {
            element: toolbar.button({ element: h.button, value: "new-tab" }),
            onPress: AppMessage.ClickedNewTab(),
          })
            .attr("aria-label", "New tab")
            .class("app-icon-btn")
            .children("+"),
        }),
        Menu(h, {
          key: `history:${entry.path}`,
          props: { open: model.historyOpen, items: historyItems, side: "bottom", align: "end", sideOffset: 6 },
          onEmit: {
            RequestedOpen: () => AppMessage.RequestedHistoryMenu({ open: true }),
            RequestedClose: () => AppMessage.RequestedHistoryMenu({ open: false }),
            Picked: ({ value }) => AppMessage.OpenedHistoryThread({ threadId: value }),
            Highlighted: () => undefined,
            RequestedQuery: () => undefined,
            Settled: () => undefined,
          },
          view: (menu) =>
            h.span.class("app-menu-anchor").children(
              withTip(h, {
                key: "history",
                label: "Thread history",
                trigger: Button(h, {
                  element: toolbar.button({ element: menu.trigger({ element: h.button }), value: "history" }),
                })
                  .attr("aria-label", "Thread history")
                  .class("app-icon-btn", model.historyOpen && "app-icon-btn-active")
                  .children("◷"),
              }),
              menu.positioner(h.div.class("app-menu-positioner")).children(
                menu.popup(h.div.attr("aria-label", `Threads in ${worktreeLabel(entry)}`).class("app-history-menu"))
                  .children(
                    h.p.class("app-history-heading").children(`Threads · ${worktreeLabel(entry)}`),
                    // Items are drawn only while the menu is open, so closed it adds no text to the page.
                    !model.historyOpen
                      ? null
                      : history.length === 0
                      ? h.p.class("app-history-empty").children("No threads in this worktree yet")
                      : history.map((thread) =>
                        menu.item({ element: h.div.class("app-history-item"), value: thread.threadId }).children(
                          HistoryItemLabel(h, workspace, thread),
                        )
                      ),
                  ),
              ),
            ),
        }),
        withTip(h, {
          key: "changes",
          label: "Git status & diff",
          describesTrigger: true,
          trigger: Button(h, {
            element: toolbar.button({ element: h.button, value: "changes" }),
            onPress: AppMessage.ClickedOpenDiff(),
          })
            .attr("aria-label", "Git changes")
            .class("app-tab-action-btn", options.diffActive && "app-icon-btn-active")
            .children(
              "Changes",
              WorktreeGitBadgeNoDeps(h, {
                key: `tab-git:${entry.path}`,
                props: { path: entry.path, connected: options.connected, variant: "tabAction" },
              }),
            ),
        }),
        withTip(h, {
          key: "terminal",
          label: "Toggle terminal (Ctrl+` / Cmd+J)",
          describesTrigger: true,
          trigger: Button(h, {
            element: toolbar.button({ element: h.button, value: "terminal" }),
            onPress: AppMessage.ToggledTerminal(),
          })
            .attr("aria-label", "Toggle terminal")
            .attr("aria-expanded", model.terminalOpen ? "true" : "false")
            .class("app-tab-action-btn", model.terminalOpen && "app-icon-btn-active")
            .children("Terminal"),
        }),
        toolbar.separator(h.div.class("app-tab-action-divider")),
        withTip(h, {
          key: "editor",
          label: `Open ${entry.path} in editor`,
          describesTrigger: true,
          trigger: Button(h, {
            element: toolbar.button({ element: h.button, value: "editor" }),
            onPress: AppMessage.ClickedOpenInEditor({ path: entry.path }),
          })
            .attr("aria-label", "Open in editor")
            .class("app-tab-action-btn")
            .children("Editor"),
        }),
        withTip(h, {
          key: "external-terminal",
          label: `Open external terminal at ${entry.path}`,
          describesTrigger: true,
          trigger: Button(h, {
            element: toolbar.button({ element: h.button, value: "external-terminal" }),
            onPress: AppMessage.ClickedOpenInTerminal({ path: entry.path }),
          })
            .attr("aria-label", "Open in terminal")
            .class("app-tab-action-btn")
            .children("Terminal ↗"),
        }),
        withTip(h, {
          key: "copy-path",
          label: `Copy path ${entry.path}`,
          describesTrigger: true,
          trigger: Button(h, {
            element: toolbar.button({ element: h.button, value: "copy-path" }),
            onPress: AppMessage.ClickedCopyWorktreePath({ path: entry.path }),
          })
            .attr("aria-label", "Copy worktree path")
            .class("app-tab-action-btn")
            .children("Copy path"),
        }),
      ),
  })
}

/** Provider, title, the deleted worktree it was kept from, pending approvals and status. */
const HistoryItemLabel = (h: H, workspace: WorkspaceState, thread: ThreadState) => {
  const removedFrom = archivedWorktreeOf(workspace, thread)
  return [
    h.span
      .class("badge", "badge-provider")
      .children(providerLabel(thread.provider)),
    h.span.class("app-history-title").children(threadTitle(thread)),
    removedFrom !== undefined &&
      h.span
        .attr("title", "Kept from a deleted worktree; read-only")
        .class("app-history-note")
        .children(`deleted worktree ${removedFrom.branch}`),
    thread.pendingApprovals.length > 0 &&
      h.span
        .class("badge", "badge-approval")
        .children(approvalsLabel(thread.pendingApprovals.length)),
    h.span
      .class("badge", badgeToneClass(thread.status))
      .children(thread.status),
  ]
}
