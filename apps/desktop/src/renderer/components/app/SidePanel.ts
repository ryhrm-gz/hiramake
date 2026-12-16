import { Schema } from "effect"
import { Mount } from "effect/ui"
import { Html } from "effect/ui/html"
import { Button, Collapsible, Tabs } from "effect/ui/kit"
import { RightPanelIcon } from "../icon/glyphs"
import { RevealSelected } from "../kit/lib/RevealSelected"
import { iconButtonClass } from "../kit/lib/styles"
import { withTip } from "../kit/Tip"
import { DragPanelEdge } from "./lib/DragPanelEdge"
import { SidePanelEvents, SidePanelMessage, SidePanelTab, sidePanelTabs, sidePanelWidthCss } from "./lib/SidePanelModel"

type H = Html.H<SidePanelMessage>

const SidePanelDef = Html.component({
  name: "SidePanel",
  props: Schema.Struct({
    open: Schema.Boolean,
    tab: SidePanelTab,
    width: Schema.Int,
  }),
  model: Schema.Struct({ dragging: Schema.Boolean }),
  message: SidePanelMessage,
  events: SidePanelEvents,
  slots: ["content"],
})

/**
 * The panel at the window's right edge: the worktree's changes, files or past threads. It slides by growing its
 * width, while what it holds keeps the width it will have, so only the chat area is laid out again.
 *
 * ```
 * aside side-panel (Collapsible panel: the animated width)
 * └─ div frame (the full width)
 *    ├─ div titlebar  tab pills, and room for SidePanelToggle
 *    ├─ div tab-content  h.slots.content (the active tab's panel)
 *    └─ ResizeEdge
 * ```
 */
export const SidePanelNoDeps = SidePanelDef.make({
  init: () => ({ dragging: false }),
  update: {
    SelectedTab: ($, { tab }) => $.emit(SidePanelEvents.SelectedTab({ tab })),
    StartedDrag: ($) => $.evolve({ dragging: true }),
    DraggedEdge: ($, { width }) => $.emit(SidePanelEvents.Resized({ width })),
    EndedDrag: ($) => $.evolve({ dragging: false }),
    FinishedClosing: ($) => $.emit(SidePanelEvents.Closed()),
  },
  view: (h, { dragging }) => {
    const { open, tab, width } = h.props
    return Collapsible(h, {
      props: { open },
      onEmit: {
        Toggled: () => undefined,
        Settled: ({ open }) => open ? undefined : SidePanelMessage.FinishedClosing(),
      },
      view: (slide) =>
        h.div.class("contents").children(
          slide.panel(
            h.aside
              .attr("aria-label", "サイドパネル")
              .class(
                "shrink-0 h-full overflow-clip not-data-starting-style:not-data-ending-style:w-(--side-panel-width) data-starting-style:w-0 data-ending-style:w-0",
                // The edge follows the pointer, not a transition behind it.
                !dragging && "transition-[width] duration-220 ease-panel motion-reduce:transition-none",
              )
              .style({ "--side-panel-width": sidePanelWidthCss(width) }),
          )?.children(
            h.div.class("relative w-(--side-panel-width) h-full flex flex-col border-l border-ui bg-bg").children(
              panelTabs(h, tab),
              ResizeEdge(h, dragging),
            ),
          ),
        ),
    })
  },
})

/** The tabs as pills, so they don't read as more of the chat's tabs, and the active one's content. */
const panelTabs = SidePanelDef.fragment((h, active: SidePanelTab) =>
  Tabs(h, {
    props: { value: active, tabs: sidePanelTabs.map(({ value }) => ({ value })) },
    onEmit: {
      Selected: ({ value }) => {
        const tab = sidePanelTabs.find((item) => item.value === value)
        return tab === undefined ? undefined : SidePanelMessage.SelectedTab({ tab: tab.value })
      },
    },
    view: (tabs) =>
      tabs.root(h.div.class("contents")).children(
        h.div.class("titlebar flex items-center pl-3 pr-[calc(44px+var(--titlebar-inset-end))]").children(
          tabs.list(h.div.attr("aria-label", "サイドパネルのタブ").class("min-w-0 flex items-center gap-1 tab-strip")).children(
            sidePanelTabs.map(({ value, label, icon }) =>
              tabs.tab({
                element: h.button.key(value).class(
                  "shrink-0 h-6.5 flex items-center gap-1.5 px-2.5 rounded-full border text-xs cursor-pointer focus-visible:outline-2 focus-visible:-outline-offset-1 focus-visible:outline-bl",
                  value === active ? "border-ui-3 bg-ui text-tx" : "border-transparent text-tx-2 hover:text-tx",
                ).onMount(RevealSelected({ selected: value === active, label })),
                value,
              }).children(icon(h, { size: 14 }), label)
            ),
          ),
        ),
        tabs.panel({
          element: h.div.key(active).class("flex-1 min-h-0 flex flex-col overflow-hidden outline-none border-t border-ui"),
          value: active,
        })?.children(h.slots.content),
      ),
  })
)

/** The drag handle on the panel's left edge. It comes after the title bar, so it is not a place to drag the window by. */
const ResizeEdge = (h: H, dragging: boolean) =>
  h.div
    .attrs({ role: "separator", "aria-orientation": "vertical", "aria-label": "サイドパネルの幅を調整" })
    .class(
      "absolute inset-y-0 left-0 w-1.25 border-l-2 cursor-col-resize touch-none [-webkit-app-region:no-drag]",
      dragging ? "border-bl" : "border-transparent hover:border-bl",
    )
    .onMount(
      DragPanelEdge().pipe(
        Mount.map((event) => {
          switch (event._tag) {
            case "Started":
              return SidePanelMessage.StartedDrag()
            case "Moved":
              return SidePanelMessage.DraggedEdge({ width: event.width })
            case "Ended":
              return SidePanelMessage.EndedDrag()
          }
        }),
      ),
    )

/** Opens and closes the side panel. It stays at the window's top right corner, over whichever title bar is there. */
export const SidePanelToggle = <M>(h: Html.H<M>, options: { readonly open: boolean; readonly onPress: M }) =>
  h.div.class("absolute top-0 right-[calc(8px+var(--titlebar-inset-end))] h-(--titlebar-height) flex items-center [-webkit-app-region:no-drag]").children(
    withTip(h, {
      key: "side-panel",
      label: options.open ? "サイドパネルを閉じる" : "サイドパネルを開く",
      trigger: Button(h, { onPress: options.onPress })
        .attr("aria-label", "サイドパネル")
        .attr("aria-expanded", options.open ? "true" : "false")
        .class(iconButtonClass())
        .children(RightPanelIcon(h)),
    }),
  )
