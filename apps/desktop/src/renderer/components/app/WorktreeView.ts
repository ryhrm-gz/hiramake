import { Mount } from "effect/ui"
import type { Html as HtmlNS } from "effect/ui/html"
import { Html } from "effect/ui/html"
import { Button, Sortable, Tabs } from "effect/ui/kit"
import type { Tab, WorktreeTabs } from "../../state/OpenTabs"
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
import { moveItem, tabKey } from "./lib/tabs"
import {
  type HistoryThreadItem,
  type WorktreeTabItem,
  WorktreeViewEvents,
  WorktreeViewMessage,
  WorktreeViewModel,
  WorktreeViewProps,
} from "./lib/WorktreeViewModel"
import { WorktreeToolbar } from "./WorktreeToolbar"
import { CloseIcon, PlusIcon } from "../icon/glyphs"
import { RevealSelected } from "../kit/lib/RevealSelected"
import { iconButtonClass } from "../kit/lib/styles"

export { WorktreeViewEvents, WorktreeViewMessage, WorktreeViewProps }

type H = HtmlNS.H<WorktreeViewMessage>

const summarizeTab = (workspace: WorkspaceState, tab: Tab): WorktreeTabItem => {
  const key = tabKey(tab)
  if (tab._tag === "NewThread") return { key, title: "新しいスレッド", provider: null, running: false, approvals: 0 }
  const thread = workspace.threads.get(tab.threadId)
  if (thread === undefined) return { key, title: "開始中…", provider: null, running: true, approvals: 0 }
  return {
    key,
    title: threadTitle(thread),
    provider: thread.provider,
    running: thread.status === "running",
    approvals: thread.pendingApprovals.length,
  }
}

/** Derives compact summary props so text streaming or terminal resize does not re-render WorktreeView. */
export function buildWorktreeViewProps(options: {
  readonly entry: WorktreeEntry
  readonly workspace: WorkspaceState
  readonly model: AppModel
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
    sidebarOpen: model.sidebarOpen,
    sidePanelOpen: model.sidePanelOpen,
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
 * ├─ div tab-bar (drags and takes the drops of its tabs)
 * │  ├─ div tab-list
 * │  │  └─ div tab (one per tab)
 * │  │     ├─ button tab-btn  TabLabel
 * │  │     └─ TabCloseButton
 * │  ├─ NewTabButton
 * │  └─ WorktreeToolbar
 * └─ div tab-content  h.slots.content (the active tab's panel)
 * ```
 */
export const WorktreeViewNoDeps = Html.component({
  name: "WorktreeView",
  props: WorktreeViewProps,
  model: WorktreeViewModel,
  message: WorktreeViewMessage,
  events: WorktreeViewEvents,
  slots: ["content"],
}).make({
  init: () => ({ drag: null }),
  update: {
    SelectedTab: ($, { key }) => $.emit(WorktreeViewEvents.SelectedTab({ key })),
    DraggedTab: ($, { event }) => {
      switch (event._tag) {
        case "Started":
          return { drag: { key: event.id, to: event.from.index } }
        case "Over":
          return { drag: { key: event.id, to: event.to.index } }
        case "Out":
          return { drag: { key: event.id, to: null } }
        case "Dropped":
          return $.evolve({ drag: null }).emit(WorktreeViewEvents.MovedTab({ key: event.id, to: event.to.index }))
        case "Cancelled":
          return { drag: null }
      }
    },
    ClosedTab: ($, { key }) => $.emit(WorktreeViewEvents.ClosedTab({ key })),
    ClickedNewTab: ($) => $.emit(WorktreeViewEvents.ClickedNewTab()),
    RequestedHistoryMenu: ($, { open }) => $.emit(WorktreeViewEvents.RequestedHistoryMenu({ open })),
    OpenedHistoryThread: ($, { threadId }) => $.emit(WorktreeViewEvents.OpenedHistoryThread({ threadId })),
    ToggledTerminal: ($) => $.emit(WorktreeViewEvents.ToggledTerminal()),
    ClickedOpenInEditor: ($, { path }) => $.emit(WorktreeViewEvents.ClickedOpenInEditor({ path })),
    ClickedOpenInTerminal: ($, { path }) => $.emit(WorktreeViewEvents.ClickedOpenInTerminal({ path })),
    ClickedCopyWorktreePath: ($, { path }) => $.emit(WorktreeViewEvents.ClickedCopyWorktreePath({ path })),
  },
  view: (h, { drag }) => {
    const props = h.props
    const shownKeys = shownOrder(props.tabs.map((tab) => tab.key), drag)
    return Tabs(h, {
      key: `tabs:${props.entryPath}`,
      props: {
        value: props.activeKey ?? "",
        tabs: props.tabs.map((tab) => ({ value: tab.key })),
      },
      onEmit: { Selected: ({ value }) => WorktreeViewMessage.SelectedTab({ key: value }) },
      view: (tabs) =>
        tabs.root(h.div.class("contents")).children(
          h.div.key(`tabbar:${props.entryPath}`).class(
            "titlebar relative flex items-center gap-0.5 pl-2 transition-[margin,padding] duration-220 ease-panel motion-reduce:transition-none",
            // Closed, the sidebar leaves its toggle and the traffic lights left of this bar.
            !props.sidebarOpen && "ml-[calc(36px+var(--titlebar-inset-start))]",
            // Closed, the side panel leaves its toggle and the window's controls over this bar.
            props.sidePanelOpen ? "pr-2" : "pr-[calc(40px+var(--titlebar-inset-end))]",
          )
            // The whole bar takes the drop, so a tab dragged past the last one still lands at the end.
            .attr(Sortable.list, props.entryPath)
            .onMount(
              Sortable.TrackDrag({ orientation: "horizontal" }).pipe(
                Mount.map((event) => WorktreeViewMessage.DraggedTab({ event })),
              ),
            ).children(
            tabs.list(h.div.attr("aria-label", `${props.entryLabel} のタブ`).class("min-w-0 flex items-center gap-1 tab-strip")).children(
              props.tabs.map((tab) => {
                const isActive = tab.key === props.activeKey
                const isDragged = tab.key === drag?.key
                return h.div.key(tab.key).attr(Sortable.item, tab.key).class(
                  "group/tab shrink-0 max-w-60 h-7 flex items-center pr-1 rounded-lg",
                  isActive ? "bg-ui" : isDragged ? "bg-bg-2" : "hover:bg-bg-2",
                  isDragged && "cursor-grabbing",
                ).style({ order: String(shownKeys.indexOf(tab.key)) }).onMount(
                  RevealSelected({ selected: isActive, label: tab.title }),
                ).children(
                  withTip(h, {
                    key: `tab:${tab.key}`,
                    label: tab.title,
                    trigger: tabs.tab({ element: h.button.class("min-w-0 self-stretch flex items-center gap-1.5 pl-2.5 pr-1 rounded-lg text-sm cursor-pointer focus-visible:outline-2 focus-visible:-outline-offset-1 focus-visible:outline-bl", isActive ? "text-tx" : "text-tx-2 hover:text-tx"), value: tab.key })
                      .attr(Sortable.handle, "")
                      .children(TabLabel(h, tab)),
                  }),
                  TabCloseButton(h, tab, isActive),
                )
              }),
            ),
            NewTabButton(h),
            WorktreeToolbar(h, props),
          ),
          // The kit makes the panel focusable, so a click in it followed by any key would draw the browser's focus ring.
          props.activeKey !== null &&
            tabs.panel({ element: h.div.key(`content:${props.entryPath}`).class("flex-1 min-h-0 flex flex-col overflow-hidden outline-none"), value: props.activeKey })
              ?.children(h.slots.content),
        ),
    })
  },
})

/**
 * The tabs' keys in the order they are shown: a dragged tab sits where it would land. Only CSS `order`
 * follows it, since `Sortable` drops a tab only while its element is still where the drag began.
 */
const shownOrder = (keys: ReadonlyArray<string>, drag: WorktreeViewModel["drag"]): ReadonlyArray<string> => {
  if (drag === null || drag.to === null) return keys
  const from = keys.indexOf(drag.key)
  return from < 0 ? keys : moveItem(keys, from, drag.to)
}

/** Provider logo, title, and an approval or running dot. */
const TabLabel = (h: H, label: WorktreeTabItem) => [
  label.provider !== null &&
    h.span.class("shrink-0 inline-flex").children(
      ProviderLogo(h, label.provider, { size: "14px", label: providerLabel(label.provider) }),
    ),
  h.span.class("min-w-0 truncate").children(label.title),
  label.approvals > 0
    ? h.span
      .attr("aria-label", approvalsLabel(label.approvals))
      .class("shrink-0 rounded-full bg-ye size-1.75")
    : label.running &&
      h.span.attr("aria-label", "実行中").class("shrink-0 rounded-full bg-bl size-1.75 motion-safe:animate-pulse"),
]

/** The tab's close button, shown on the active tab and while another is hovered. */
const TabCloseButton = (h: H, { key, title }: WorktreeTabItem, isActive: boolean) =>
  withTip(h, {
    key: `close:${key}`,
    label: "タブを閉じる",
    trigger: Button(h, { onPress: WorktreeViewMessage.ClosedTab({ key }) })
      .attr("aria-label", `タブ「${title}」を閉じる`)
      .class(iconButtonClass({ size: "sm" }), "shrink-0", !isActive && "opacity-0 focus-visible:opacity-100 group-hover/tab:opacity-100")
      .children(CloseIcon(h)),
  })

/** Opens a new tab. It sits after the last tab, and stays in view when the tabs overflow and scroll. */
const NewTabButton = (h: H) =>
  withTip(h, {
    key: "new-tab",
    label: "新しいタブ",
    trigger: Button(h, { onPress: WorktreeViewMessage.ClickedNewTab() })
      .attr("aria-label", "新しいタブ")
      .class(iconButtonClass(), "shrink-0")
      .children(PlusIcon(h)),
  })
