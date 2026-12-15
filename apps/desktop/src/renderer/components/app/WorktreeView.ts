import { Schema } from "effect"
import type { Html as HtmlNS } from "effect/ui/html"
import { Html } from "effect/ui/html"
import { Button, Tabs } from "effect/ui/kit"
import {
  archivedWorktreeOf,
  historyForWorktree,
  providerLabel,
  threadTitle,
  type WorkspaceState,
  type WorktreeEntry,
  worktreeLabel,
} from "../../state/WorkspaceState"
import { ProviderLogo } from "../icon/ProviderLogo"
import { withTip } from "../kit/Tip"
import { type AppModel } from "./lib/AppModel"
import { approvalsLabel } from "./lib/labels"
import { type Tab, tabKey, type WorktreeTabs } from "./lib/tabs"
import {
  type HistoryThreadItem,
  type WorktreeTabItem,
  WorktreeViewEvents,
  WorktreeViewMessage,
  WorktreeViewProps,
} from "./lib/WorktreeViewModel"
import { WorktreeToolbar } from "./WorktreeToolbar"
import { iconButtonClass } from "../kit/lib/styles"

export { WorktreeViewEvents, WorktreeViewMessage, WorktreeViewProps }

type H = HtmlNS.H<WorktreeViewMessage>

const summarizeTab = (workspace: WorkspaceState, tab: Tab): WorktreeTabItem => {
  const key = tabKey(tab)
  if (tab._tag === "Diff") return { key, title: "Changes", source: "git", running: false, approvals: 0 }
  if (tab._tag === "NewThread") return { key, title: "New thread", source: null, running: false, approvals: 0 }
  const thread = workspace.threads.get(tab.threadId)
  if (thread === undefined) return { key, title: "Starting…", source: null, running: true, approvals: 0 }
  return {
    key,
    title: threadTitle(thread),
    source: thread.provider,
    running: thread.status === "running",
    approvals: thread.pendingApprovals.length,
  }
}

/** Derives compact summary props so text streaming or terminal resize does not re-render WorktreeView. */
export function buildWorktreeViewProps(options: {
  readonly entry: WorktreeEntry
  readonly workspace: WorkspaceState
  readonly model: AppModel
  readonly connected: boolean
  readonly tabs: WorktreeTabs
  readonly active: Tab | undefined
}): WorktreeViewProps {
  const { entry, workspace, model } = options
  const historyItems: Array<HistoryThreadItem> = historyForWorktree(workspace, entry).map((thread) => ({
    threadId: thread.threadId,
    provider: thread.provider,
    title: threadTitle(thread),
    removedBranch: archivedWorktreeOf(workspace, thread)?.branch ?? null,
    approvalCount: thread.pendingApprovals.length,
    status: thread.status,
  }))
  return {
    entryPath: entry.path,
    entryLabel: worktreeLabel(entry),
    activeKey: options.active === undefined ? null : tabKey(options.active),
    tabs: options.tabs.items.map((tab) => summarizeTab(workspace, tab)),
    connected: options.connected,
    diffActive: options.active?._tag === "Diff",
    terminalOpen: model.terminalOpen,
    historyOpen: model.historyOpen,
    historyItems,
  }
}

/**
 * Isolated worktree tab bar and toolbar shell with a `content` slot so updating
 * the active panel or resizing the terminal drawer does not re-render tabs or toolbars.
 *
 * ```
 * div worktree-view (Tabs)
 * ├─ div tab-bar
 * │  ├─ div tab-list
 * │  │  └─ div tab (one per tab)
 * │  │     ├─ button tab-btn  TabLabel
 * │  │     └─ TabCloseButton
 * │  └─ WorktreeToolbar
 * └─ div tab-content  h.slots.content (the active tab's panel)
 * ```
 */
export const WorktreeViewNoDeps = Html.component({
  name: "WorktreeView",
  props: WorktreeViewProps,
  model: Schema.Null,
  message: WorktreeViewMessage,
  events: WorktreeViewEvents,
  slots: ["content"],
}).make({
  init: () => null,
  update: {
    SelectedTab: ($, { key }) => $.emit(WorktreeViewEvents.SelectedTab({ key })),
    ClosedTab: ($, { key }) => $.emit(WorktreeViewEvents.ClosedTab({ key })),
    ClickedNewTab: ($) => $.emit(WorktreeViewEvents.ClickedNewTab()),
    RequestedHistoryMenu: ($, { open }) => $.emit(WorktreeViewEvents.RequestedHistoryMenu({ open })),
    OpenedHistoryThread: ($, { threadId }) => $.emit(WorktreeViewEvents.OpenedHistoryThread({ threadId })),
    ClickedOpenDiff: ($) => $.emit(WorktreeViewEvents.ClickedOpenDiff()),
    ToggledTerminal: ($) => $.emit(WorktreeViewEvents.ToggledTerminal()),
    ClickedOpenInEditor: ($, { path }) => $.emit(WorktreeViewEvents.ClickedOpenInEditor({ path })),
    ClickedOpenInTerminal: ($, { path }) => $.emit(WorktreeViewEvents.ClickedOpenInTerminal({ path })),
    ClickedCopyWorktreePath: ($, { path }) => $.emit(WorktreeViewEvents.ClickedCopyWorktreePath({ path })),
  },
  view: (h) => {
    const props = h.props
    return Tabs(h, {
      key: `tabs:${props.entryPath}`,
      props: {
        value: props.activeKey ?? "",
        tabs: props.tabs.map((tab) => ({ value: tab.key })),
      },
      onEmit: { Selected: ({ value }) => WorktreeViewMessage.SelectedTab({ key: value }) },
      view: (tabs) =>
        tabs.root(h.div.class("contents")).children(
          h.div.key(`tabbar:${props.entryPath}`).class("titlebar relative flex items-stretch gap-0.5 pl-2 pr-[calc(8px+var(--titlebar-inset-end))]").children(
            tabs.list(h.div.attr("aria-label", `Tabs in ${props.entryLabel}`).class("flex-1 min-w-0 flex items-stretch gap-0.5 overflow-x-auto")).children(
              props.tabs.map((tab) => {
                const isActive = tab.key === props.activeKey
                return h.div.key(tab.key).class("shrink-0 max-w-60 flex items-center gap-0.5 border-b-2", isActive ? "border-tx" : "border-transparent").children(
                  withTip(h, {
                    key: `tab:${tab.key}`,
                    label: tab.title,
                    trigger: tabs.tab({ element: h.button.class("min-w-0 self-stretch flex items-center gap-1.5 pl-2.5 pr-0.5 text-sm cursor-pointer focus-visible:outline-2 focus-visible:outline-bl", isActive ? "text-tx" : "text-tx-2 hover:text-tx"), value: tab.key })
                      .children(TabLabel(h, tab)),
                  }),
                  TabCloseButton(h, tab.key, tab.title),
                )
              }),
            ),
            WorktreeToolbar(h, props),
          ),
          props.activeKey !== null &&
            tabs.panel({ element: h.div.key(`content:${props.entryPath}`).class("flex-1 min-h-0 flex flex-col overflow-hidden"), value: props.activeKey })
              ?.children(h.slots.content),
        ),
    })
  },
})

/** Provider logo (or "Git"), title, and an approval or running dot. */
const TabLabel = (h: H, label: WorktreeTabItem) => [
  label.source !== null &&
    h.span.class("shrink-0 inline-flex text-3xs font-bold text-tx-2").children(
      label.source === "git"
        ? "Git"
        : ProviderLogo(h, label.source, { size: "14px", label: providerLabel(label.source) }),
    ),
  h.span.class("min-w-0 truncate").children(label.title),
  label.approvals > 0
    ? h.span
      .attr("aria-label", approvalsLabel(label.approvals))
      .class("shrink-0 rounded-full bg-ye size-1.75")
    : label.running &&
      h.span.attr("aria-label", "running").class("shrink-0 rounded-full bg-bl-tx size-1.75"),
]

const TabCloseButton = (h: H, key: string, title: string) =>
  withTip(h, {
    key: `close:${key}`,
    label: "Close tab",
    trigger: Button(h, { onPress: WorktreeViewMessage.ClosedTab({ key }) })
      .attr("aria-label", `Close tab ${title}`)
      .class(iconButtonClass({ size: "sm" }))
      .children("×"),
  })
