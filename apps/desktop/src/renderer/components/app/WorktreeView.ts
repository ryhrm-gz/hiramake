import type { View } from "effect/ui"
import type { Html } from "effect/ui/html"
import { Button, Tabs } from "effect/ui/kit"
import { withTip } from "../kit/Tip"
import { TerminalPanelNoDeps } from "../terminal/TerminalPanel"
import {
  providerLabel,
  threadTitle,
  type WorkspaceState,
  type WorktreeEntry,
  worktreeLabel,
} from "../../state/WorkspaceState"
import { AppMessage, type AppModel } from "./lib/AppModel"
import { PanelError } from "./EmptyState"
import { approvalsLabel, worktreeTitle } from "./lib/labels"
import { type Tab, tabKey, type WorktreeTabs } from "./lib/tabs"
import { WorktreeToolbar } from "./WorktreeToolbar"
import "./WorktreeView.css"

type H = Html.H<AppMessage>

/**
 * ```
 * div.app-worktree-view (Tabs)
 * ├─ div.app-tab-bar
 * │  ├─ div.app-tab-list
 * │  │  └─ div.app-tab (one per tab)
 * │  │     ├─ button.app-tab-btn  TabLabel
 * │  │     └─ TabCloseButton
 * │  └─ WorktreeToolbar
 * ├─ div.app-tab-content  content (the active tab's panel)
 * └─ TerminalDrawer (while open)
 * ```
 */
export const WorktreeView = <C extends View.Children<AppMessage>>(h: H, options: {
  readonly entry: WorktreeEntry
  readonly workspace: WorkspaceState
  readonly model: AppModel
  readonly connected: boolean
  readonly tabs: WorktreeTabs
  readonly active: Tab | undefined
  /** The active tab's panel. */
  readonly content: C
}) => {
  const { entry, workspace, model } = options
  const activeKey = options.active === undefined ? null : tabKey(options.active)
  return Tabs(h, {
    key: `tabs:${entry.path}`,
    props: {
      value: activeKey ?? "",
      tabs: options.tabs.items.map((tab) => ({ value: tabKey(tab) })),
    },
    onEmit: { Selected: ({ value }) => AppMessage.SelectedTab({ key: value }) },
    view: (tabs) =>
      tabs.root(h.div.class("app-worktree-view")).children(
        h.div.key(`tabbar:${entry.path}`).class("app-titlebar", "app-tab-bar").children(
          tabs.list(h.div.attr("aria-label", `Tabs in ${worktreeLabel(entry)}`).class("app-tab-list")).children(
            options.tabs.items.map((tab) => {
              const key = tabKey(tab)
              const isActive = key === activeKey
              const label = tabLabel(workspace, tab)
              return h.div.key(key).class("app-tab", isActive && "app-tab-active").children(
                withTip(h, {
                  key: `tab:${key}`,
                  label: label.title,
                  trigger: tabs.tab({ element: h.button.class("app-tab-btn", isActive && "app-tab-btn-active"), value: key })
                    .children(TabLabel(h, label)),
                }),
                TabCloseButton(h, key, label.title),
              )
            }),
          ),
          WorktreeToolbar(h, {
            entry,
            workspace,
            model,
            connected: options.connected,
            diffActive: options.active?._tag === "Diff",
          }),
        ),
        activeKey !== null &&
          tabs.panel({ element: h.div.key(`content:${entry.path}`).class("app-tab-content"), value: activeKey })
            ?.children(options.content),
        model.terminalOpen && TerminalDrawer(h, { entry, model, connected: options.connected }),
      ),
  })
}

interface TabLabelInfo {
  readonly title: string
  readonly provider: string | null
  readonly running: boolean
  readonly approvals: number
}

const tabLabel = (workspace: WorkspaceState, tab: Tab): TabLabelInfo => {
  if (tab._tag === "Diff") return { title: "Changes", provider: "Git", running: false, approvals: 0 }
  if (tab._tag === "NewThread") return { title: "New thread", provider: null, running: false, approvals: 0 }
  const thread = workspace.threads.get(tab.threadId)
  if (thread === undefined) return { title: "Starting…", provider: null, running: true, approvals: 0 }
  return {
    title: threadTitle(thread),
    provider: providerLabel(thread.provider),
    running: thread.status === "running",
    approvals: thread.pendingApprovals.length,
  }
}

/** Provider, title, and an approval or running dot. */
const TabLabel = (h: H, label: TabLabelInfo) => [
  label.provider !== null &&
    h.span.class("app-tab-provider").children(label.provider),
  h.span.class("app-tab-title").children(label.title),
  label.approvals > 0
    ? h.span
      .attr("aria-label", approvalsLabel(label.approvals))
      .class("app-tab-approval-dot")
    : label.running &&
      h.span.attr("aria-label", "running").class("app-tab-running-dot"),
]

const TabCloseButton = (h: H, key: string, title: string) =>
  withTip(h, {
    key: `close:${key}`,
    label: "Close tab",
    trigger: Button(h, { onPress: AppMessage.ClosedTab({ key }) })
      .attr("aria-label", `Close tab ${title}`)
      .class("app-icon-btn", "app-tab-close")
      .children("×"),
  })

/** The worktree's terminal panel, docked under its tabs. */
const TerminalDrawer = (h: H, options: {
  readonly entry: WorktreeEntry
  readonly model: AppModel
  readonly connected: boolean
}) => {
  const { entry, model } = options
  return TerminalPanelNoDeps(h, {
    key: `terminal:${entry.path}`,
    props: {
      cwd: entry.path,
      title: worktreeTitle(entry),
      connected: options.connected,
      height: model.terminalHeight,
      preferredTerminalId: model.activeTerminals[entry.path] ?? null,
    },
    onEmit: {
      Closed: () => AppMessage.ClosedTerminalDrawer(),
      Resized: ({ height }) => AppMessage.ResizedTerminalDrawer({ height }),
      SelectedTerminal: ({ terminalId }) => AppMessage.SelectedTerminal({ path: entry.path, terminalId }),
    },
    fallback: () => PanelError(h, "terminal"),
  })
}
