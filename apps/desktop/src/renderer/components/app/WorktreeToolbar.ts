import type { Html } from "effect/ui/html"
import { Button, Menu, Toolbar } from "effect/ui/kit"
import { providerLabel } from "../../state/WorkspaceState"
import { WorktreeGitBadgeNoDeps } from "../git/WorktreeGitBadge"
import { withTip } from "../kit/Tip"
import { approvalsLabel, badgeToneClass } from "./lib/labels"
import { type HistoryThreadItem, WorktreeViewMessage, type WorktreeViewProps } from "./lib/WorktreeViewModel"
import "./WorktreeToolbar.css"

type H = Html.H<WorktreeViewMessage>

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
export const WorktreeToolbar = (h: H, props: WorktreeViewProps) => {
  const historyItems = props.historyItems.map((item) => ({ value: item.threadId, label: item.title }))
  return Toolbar(h, {
    key: `actions:${props.entryPath}`,
    props: { items: toolbarItems },
    view: (toolbar) =>
      toolbar.root(h.div.attr("aria-label", "Worktree actions").class("app-tab-bar-actions")).children(
        withTip(h, {
          key: "new-tab",
          label: "New tab",
          trigger: Button(h, {
            element: toolbar.button({ element: h.button, value: "new-tab" }),
            onPress: WorktreeViewMessage.ClickedNewTab(),
          })
            .attr("aria-label", "New tab")
            .class("app-icon-btn")
            .children("+"),
        }),
        Menu(h, {
          key: `history:${props.entryPath}`,
          props: { open: props.historyOpen, items: historyItems, side: "bottom", align: "end", sideOffset: 6 },
          onEmit: {
            RequestedOpen: () => WorktreeViewMessage.RequestedHistoryMenu({ open: true }),
            RequestedClose: () => WorktreeViewMessage.RequestedHistoryMenu({ open: false }),
            Picked: ({ value }) => WorktreeViewMessage.OpenedHistoryThread({ threadId: value }),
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
                  .class("app-icon-btn", props.historyOpen && "app-icon-btn-active")
                  .children("◷"),
              }),
              menu.positioner(h.div.class("app-menu-positioner")).children(
                menu.popup(h.div.attr("aria-label", `Threads in ${props.entryLabel}`).class("app-history-menu"))
                  .children(
                    h.p.class("app-history-heading").children(`Threads · ${props.entryLabel}`),
                    // Items are drawn only while the menu is open, so closed it adds no text to the page.
                    !props.historyOpen
                      ? null
                      : props.historyItems.length === 0
                      ? h.p.class("app-history-empty").children("No threads in this worktree yet")
                      : props.historyItems.map((item) =>
                        menu.item({ element: h.div.class("app-history-item"), value: item.threadId }).children(
                          HistoryItemLabel(h, item),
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
            onPress: WorktreeViewMessage.ClickedOpenDiff(),
          })
            .attr("aria-label", "Git changes")
            .class("app-tab-action-btn", props.diffActive && "app-icon-btn-active")
            .children(
              "Changes",
              WorktreeGitBadgeNoDeps(h, {
                key: `tab-git:${props.entryPath}`,
                props: { path: props.entryPath, connected: props.connected, variant: "tabAction" },
              }),
            ),
        }),
        withTip(h, {
          key: "terminal",
          label: "Toggle terminal (Ctrl+` / Cmd+J)",
          describesTrigger: true,
          trigger: Button(h, {
            element: toolbar.button({ element: h.button, value: "terminal" }),
            onPress: WorktreeViewMessage.ToggledTerminal(),
          })
            .attr("aria-label", "Toggle terminal")
            .attr("aria-expanded", props.terminalOpen ? "true" : "false")
            .class("app-tab-action-btn", props.terminalOpen && "app-icon-btn-active")
            .children("Terminal"),
        }),
        toolbar.separator(h.div.class("app-tab-action-divider")),
        withTip(h, {
          key: "editor",
          label: `Open ${props.entryPath} in editor`,
          describesTrigger: true,
          trigger: Button(h, {
            element: toolbar.button({ element: h.button, value: "editor" }),
            onPress: WorktreeViewMessage.ClickedOpenInEditor({ path: props.entryPath }),
          })
            .attr("aria-label", "Open in editor")
            .class("app-tab-action-btn")
            .children("Editor"),
        }),
        withTip(h, {
          key: "external-terminal",
          label: `Open external terminal at ${props.entryPath}`,
          describesTrigger: true,
          trigger: Button(h, {
            element: toolbar.button({ element: h.button, value: "external-terminal" }),
            onPress: WorktreeViewMessage.ClickedOpenInTerminal({ path: props.entryPath }),
          })
            .attr("aria-label", "Open in terminal")
            .class("app-tab-action-btn")
            .children("Terminal ↗"),
        }),
        withTip(h, {
          key: "copy-path",
          label: `Copy path ${props.entryPath}`,
          describesTrigger: true,
          trigger: Button(h, {
            element: toolbar.button({ element: h.button, value: "copy-path" }),
            onPress: WorktreeViewMessage.ClickedCopyWorktreePath({ path: props.entryPath }),
          })
            .attr("aria-label", "Copy worktree path")
            .class("app-tab-action-btn")
            .children("Copy path"),
        }),
      ),
  })
}

/** Provider, title, the deleted worktree it was kept from, pending approvals and status. */
const HistoryItemLabel = (h: H, item: HistoryThreadItem) => [
  h.span
    .class("badge", "badge-provider")
    .children(providerLabel(item.provider)),
  h.span.class("app-history-title").children(item.title),
  item.removedBranch !== null &&
    h.span
      .attr("title", "Kept from a deleted worktree; read-only")
      .class("app-history-note")
      .children(`deleted worktree ${item.removedBranch}`),
  item.approvalCount > 0 &&
    h.span
      .class("badge", "badge-approval")
      .children(approvalsLabel(item.approvalCount)),
  h.span
    .class("badge", badgeToneClass(item.status))
    .children(item.status),
]
