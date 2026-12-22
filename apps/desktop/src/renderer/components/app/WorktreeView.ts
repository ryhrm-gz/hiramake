import { Mount } from "effect/ui";
import type { Html as HtmlNS } from "effect/ui/html";
import { Html } from "effect/ui/html";
import { Button, Sortable, Tabs } from "effect/ui/kit";
import type { WorkspaceState } from "@hiramake/protocol";
import type { Tab, WorktreeTabs } from "../../state/OpenTabs";
import { providerLabel, threadTitle, type WorktreeEntry, worktreeLabel } from "../../state/WorkspaceState";
import { ProviderLogo } from "../icon/ProviderLogo";
import { withTip } from "../kit/Tip";
import { type AppModel } from "./lib/AppModel";
import { approvalsLabel } from "./lib/labels";
import { FollowDraggedTab } from "./lib/FollowDraggedTab";
import { SlideReorderedTabs } from "./lib/SlideReorderedTabs";
import { moveItem, tabKey } from "./lib/tabs";
import {
  type WorktreeTabItem,
  WorktreeViewEvents,
  WorktreeViewMessage,
  WorktreeViewModel,
  WorktreeViewProps,
} from "./lib/WorktreeViewModel";
import { CloseIcon, PlusIcon } from "../icon/glyphs";
import { RevealSelected } from "../kit/lib/RevealSelected";
import { iconButtonClass } from "../kit/lib/styles";

export { WorktreeViewEvents, WorktreeViewMessage, WorktreeViewProps };

type H = HtmlNS.H<WorktreeViewMessage>;

const summarizeTab = (workspace: WorkspaceState, tab: Tab): WorktreeTabItem => {
  const key = tabKey(tab);
  if (tab._tag === "NewThread") return { key, title: "新しいスレッド", provider: null, running: false, approvals: 0 };
  const thread = workspace.threads.get(tab.threadId);
  if (thread === undefined) return { key, title: "開始中…", provider: null, running: true, approvals: 0 };
  return {
    key,
    title: threadTitle(thread),
    provider: thread.provider,
    running: thread.status === "running",
    approvals: thread.pendingApprovals.length,
  };
};

/** Derives compact summary props so text streaming does not re-render WorktreeView. */
export function buildWorktreeViewProps(options: {
  readonly entry: WorktreeEntry;
  readonly workspace: WorkspaceState;
  readonly model: AppModel;
  readonly tabs: WorktreeTabs;
  readonly active: Tab | undefined;
}): WorktreeViewProps {
  const { entry, workspace, model } = options;
  return {
    entryPath: entry.path,
    entryLabel: worktreeLabel(entry),
    activeKey: options.active === undefined ? null : tabKey(options.active),
    tabs: options.tabs.items.map((tab) => summarizeTab(workspace, tab)),
    sidebarOpen: model.sidebarOpen,
  };
}

/**
 * Isolated worktree tab bar with a `content` slot, so updating the active panel does not re-render the tabs,
 * a `branch` slot at the end of the bar, and a `rail` slot right of the panel. The bar is the window's title bar:
 * it lies over the top of `App`'s pane, across the side panel too, so the branch menu is always next to the panel's toggle.
 *
 * ```
 * div worktree-view (Tabs)
 * ├─ div tab-bar (drags and takes the drops of its tabs)
 * │  ├─ div tabs (follows a dragged tab)
 * │  │  ├─ div tab-list
 * │  │  │  └─ div tab (one per tab; the empty slot while dragged)
 * │  │  │     ├─ button tab-btn  TabLabel
 * │  │  │     └─ TabCloseButton
 * │  │  └─ DraggedTab (while a tab is dragged)
 * │  ├─ NewTabButton
 * │  └─ div  h.slots.branch
 * └─ div row
 *    ├─ div tab-content  h.slots.content (the active tab's panel)
 *    └─ h.slots.rail
 * ```
 */
export const WorktreeViewNoDeps = Html.component({
  name: "WorktreeView",
  props: WorktreeViewProps,
  model: WorktreeViewModel,
  message: WorktreeViewMessage,
  events: WorktreeViewEvents,
  slots: ["content", "branch", "rail"],
}).make({
  init: () => ({ drag: null }),
  update: {
    SelectedTab: ($, { key }) => $.emit(WorktreeViewEvents.SelectedTab({ key })),
    DraggedTab: ($, { event }) => {
      switch (event._tag) {
        case "Started":
          return { drag: { key: event.id, to: event.from.index } };
        case "Over":
          return { drag: { key: event.id, to: event.to.index } };
        case "Out":
          return { drag: { key: event.id, to: null } };
        case "Dropped":
          return $.evolve({ drag: null }).emit(WorktreeViewEvents.MovedTab({ key: event.id, to: event.to.index }));
        case "Cancelled":
          return { drag: null };
      }
    },
    ClosedTab: ($, { key }) => $.emit(WorktreeViewEvents.ClosedTab({ key })),
    ClickedNewTab: ($) => $.emit(WorktreeViewEvents.ClickedNewTab()),
  },
  view: (h, { drag }) => {
    const props = h.props;
    const shownKeys = shownOrder(
      props.tabs.map((tab) => tab.key),
      drag,
    );
    const dragged = drag === null ? undefined : props.tabs.find((tab) => tab.key === drag.key);
    return Tabs(h, {
      key: `tabs:${props.entryPath}`,
      props: {
        value: props.activeKey ?? "",
        tabs: props.tabs.map((tab) => ({ value: tab.key })),
      },
      onEmit: { Selected: ({ value }) => WorktreeViewMessage.SelectedTab({ key: value }) },
      view: (tabs) =>
        tabs.root(h.div.class("contents")).children(
          h.div
            .key(`tabbar:${props.entryPath}`)
            .class(
              "titlebar absolute inset-x-0 top-0 flex items-center gap-0.5 pl-2 pr-[calc(44px+var(--titlebar-inset-end))] transition-[margin] ease-smooth-out motion-reduce:transition-none",
              // Closed, the sidebar leaves its toggle and the traffic lights left of this bar.
              props.sidebarOpen ? "duration-400" : "ml-[calc(36px+var(--titlebar-inset-start))] duration-350",
            )
            // The whole bar takes the drop, so a tab dragged past the last one still lands at the end.
            .attr(Sortable.list, props.entryPath)
            .onMount(
              Sortable.TrackDrag({ orientation: "horizontal" }).pipe(
                Mount.map((event) => WorktreeViewMessage.DraggedTab({ event })),
              ),
            )
            .children(
              // The picture of a dragged tab floats over the tabs from here, where the strip's scrolling can't clip it.
              h.div
                .class("relative min-w-0 flex")
                .onMount(FollowDraggedTab())
                .children(
                  tabs
                    .list(
                      h.div
                        .attr("aria-label", `${props.entryLabel} のタブ`)
                        .class("min-w-0 flex items-center gap-1 tab-strip")
                        .onMount(SlideReorderedTabs()),
                    )
                    .children(
                      props.tabs.map((tab) => {
                        const isActive = tab.key === props.activeKey;
                        const isDragged = tab.key === drag?.key;
                        return h.div
                          .key(tab.key)
                          .attr(Sortable.item, tab.key)
                          .class(
                            "group/tab shrink-0 max-w-60 h-7 flex items-center pr-1 rounded-lg",
                            // A dragged tab stays behind as the empty slot it would land in.
                            isDragged ? "bg-bg-2 cursor-grabbing *:invisible" : isActive ? "bg-ui" : "hover:bg-bg-2",
                          )
                          .style({ order: String(shownKeys.indexOf(tab.key)) })
                          .onMount(RevealSelected({ selected: isActive, label: tab.title }))
                          .children(
                            withTip(h, {
                              key: `tab:${tab.key}`,
                              label: tab.title,
                              trigger: tabs
                                .tab({
                                  element: h.button.class(
                                    "min-w-0 self-stretch flex items-center gap-1.5 pl-2.5 pr-1 rounded-lg text-sm cursor-pointer focus-visible:outline-2 focus-visible:-outline-offset-1 focus-visible:outline-bl",
                                    isActive ? "text-tx" : "text-tx-2 hover:text-tx",
                                  ),
                                  value: tab.key,
                                })
                                .attr(Sortable.handle, "")
                                .children(TabLabel(h, tab)),
                            }),
                            TabCloseButton(h, tab, isActive),
                          );
                      }),
                    ),
                  dragged !== undefined && DraggedTab(h, dragged),
                ),
              NewTabButton(h),
              // The tabs scroll, so they give way. Over a docked side panel it takes all the room up to the panel's
              // edge, so the tabs end there.
              h.div
                .class(
                  "shrink-0 min-w-[calc(var(--docked-panel-width)-44px-var(--titlebar-inset-end))] ml-auto flex items-center justify-end pl-1.5 duration-(--docked-panel-duration) ease-smooth-out motion-reduce:transition-none group-not-has-data-resizing/pane:transition-[min-width] group-has-data-resizing/pane:transition-none",
                )
                .children(h.slots.branch),
            ),
          h.div.class("flex-1 min-h-0 flex").children(
            // The kit makes the panel focusable, so a click in it followed by any key would draw the browser's focus ring.
            props.activeKey !== null &&
              tabs
                .panel({
                  element: h.div
                    .key(`content:${props.entryPath}`)
                    .class("flex-1 min-w-0 flex flex-col overflow-hidden outline-none"),
                  value: props.activeKey,
                })
                ?.children(h.slots.content),
            h.slots.rail,
          ),
        ),
    });
  },
});

/**
 * The tabs' keys in the order they are shown: a dragged tab sits where it would land. Only CSS `order`
 * follows it, since `Sortable` drops a tab only while its element is still where the drag began.
 */
const shownOrder = (keys: ReadonlyArray<string>, drag: WorktreeViewModel["drag"]): ReadonlyArray<string> => {
  if (drag === null || drag.to === null) return keys;
  const from = keys.indexOf(drag.key);
  return from < 0 ? keys : moveItem(keys, from, drag.to);
};

/** Provider logo, title, and an approval or running dot. */
const TabLabel = (h: H, label: WorktreeTabItem) => [
  label.provider !== null &&
    h.span
      .class("shrink-0 inline-flex")
      .children(ProviderLogo(h, label.provider, { size: "14px", label: providerLabel(label.provider) })),
  h.span.class("min-w-0 truncate").children(label.title),
  label.approvals > 0
    ? h.span.attr("aria-label", approvalsLabel(label.approvals)).class("shrink-0 rounded-full bg-ye size-1.75")
    : label.running &&
      h.span.attr("aria-label", "実行中").class("shrink-0 rounded-full bg-bl size-1.75 motion-safe:animate-pulse"),
];

/** The dragged tab, lifted off the bar and held under the pointer (`FollowDraggedTab`). */
const DraggedTab = (h: H, tab: WorktreeTabItem) =>
  h.div
    .key(`dragged:${tab.key}`)
    .attr("data-testid", "dragged-tab")
    .attr("aria-hidden", "true")
    .class(
      "absolute top-0 left-0 z-10 w-(--tab-ghost-width) h-7 flex items-center gap-1.5 pl-2.5 pr-3 rounded-lg border border-ui-2 bg-ui text-sm text-tx shadow-menu pointer-events-none",
      "[translate:var(--tab-ghost-x)_var(--tab-ghost-y)] scale-104 transition-[scale,box-shadow] duration-180 ease-smooth-out motion-reduce:transition-none starting:scale-100 starting:shadow-none",
    )
    .children(TabLabel(h, tab));

/** The tab's close button, shown on the active tab and while another is hovered. */
const TabCloseButton = (h: H, { key, title }: WorktreeTabItem, isActive: boolean) =>
  withTip(h, {
    key: `close:${key}`,
    label: "タブを閉じる",
    trigger: Button(h, { onPress: WorktreeViewMessage.ClosedTab({ key }) })
      .attr("aria-label", `タブ「${title}」を閉じる`)
      .class(
        iconButtonClass({ size: "sm" }),
        "shrink-0",
        !isActive && "opacity-0 focus-visible:opacity-100 group-hover/tab:opacity-100",
      )
      .children(CloseIcon(h)),
  });

/** Opens a new tab. It sits after the last tab, and stays in view when the tabs overflow and scroll. */
const NewTabButton = (h: H) =>
  withTip(h, {
    key: "new-tab",
    label: "新しいタブ",
    trigger: Button(h, { onPress: WorktreeViewMessage.ClickedNewTab() })
      .attr("aria-label", "新しいタブ")
      .class(iconButtonClass(), "shrink-0")
      .children(PlusIcon(h)),
  });
