import { Schema } from "effect";
import { Mount } from "effect/ui";
import { Html } from "effect/ui/html";
import { Button, Collapsible, Tabs } from "effect/ui/kit";
import { RightPanelIcon } from "../icon/glyphs";
import { RevealSelected } from "../kit/lib/RevealSelected";
import { iconButtonClass } from "../kit/lib/styles";
import { withTip } from "../kit/Tip";
import { DragPanelEdge } from "./lib/DragPanelEdge";
import { SidePanelTab } from "../../state/Layout";
import { SidePanelEvents, SidePanelMessage, sidePanelTabs, sidePanelWidthCss } from "./lib/SidePanelModel";

type H = Html.H<SidePanelMessage>;

const SidePanelDef = Html.component({
  name: "SidePanel",
  props: Schema.Struct({
    open: Schema.Boolean,
    /** The pointer holds the closed panel out over the main pane. */
    peeking: Schema.Boolean,
    tab: SidePanelTab,
    width: Schema.Int,
  }),
  model: Schema.Struct({ dragging: Schema.Boolean }),
  message: SidePanelMessage,
  events: SidePanelEvents,
  slots: ["content"],
});

/**
 * The panel at the window's right edge, under the title bar: the worktree's changes, files or past threads.
 * Docked, it takes its width from the main pane; closed, it waits outside the window, and floats over the main
 * pane as a card once the pointer is at the edge, until it is elsewhere in the window. What it holds is there
 * until it has slid out, and keeps its width on the way, so only the chat area is laid out again.
 *
 * ```
 * div side-panel-dock (Collapsible root: the animated width)
 * ├─ PanelBackdrop (while the pointer holds it out)
 * ├─ PanelEdge (while it is not docked)
 * ├─ TitlebarDivider (while it is docked)
 * └─ aside side-panel (Collapsible panel: the full width, slid in and out)
 *    ├─ div tab-bar  tab pills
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
    EndedDrag: ($) => $.evolve({ dragging: false }).emit(SidePanelEvents.FinishedResizing()),
    EnteredEdge: ($) => $.emit(SidePanelEvents.EnteredEdge()),
    LeftPanel: ($) => $.emit(SidePanelEvents.Left()),
    FinishedClosing: ($) => $.emit(SidePanelEvents.Closed()),
  },
  view: (h, { dragging }) => {
    const { open, peeking, tab, width } = h.props;
    return Collapsible(h, {
      props: { open: open || peeking },
      onEmit: {
        Toggled: () => undefined,
        Settled: ({ open }) => (open ? undefined : SidePanelMessage.FinishedClosing()),
      },
      view: (slide) =>
        slide
          .root(
            h.div
              .class(
                "group/dock relative shrink-0 mt-(--titlebar-height)",
                // It starts to grow with the panel's slide, which is a frame after the panel is there.
                open ? "not-data-starting-style:w-(--side-panel-width) data-starting-style:w-0" : "w-0",
                // The edge follows the pointer, not a transition behind it.
                !dragging && "transition-[width] ease-smooth-out motion-reduce:transition-none",
                !dragging && (open ? "duration-400" : "duration-350"),
              )
              .attr("data-resizing", dragging ? "" : undefined)
              .style({ "--side-panel-width": sidePanelWidthCss(width) }),
          )
          .children(
            peeking && PanelBackdrop(h),
            open ? TitlebarDivider(h, dragging) : PanelEdge(h, peeking),
            slide
              .panel(
                h.aside
                  .key("panel")
                  .attr("aria-label", "サイドパネル")
                  .class(
                    "absolute top-0 w-(--side-panel-width) flex flex-col overflow-clip border-ui bg-bg transition-[translate,right,bottom,border-radius,box-shadow] ease-smooth-out motion-reduce:transition-none",
                    open || peeking ? "duration-400" : "duration-350",
                    open
                      ? "bottom-0 right-0 border-l border-t data-starting-style:translate-x-full"
                      : "bottom-2 right-2 border rounded-xl data-starting-style:translate-x-[calc(100%+8px)] data-ending-style:translate-x-[calc(100%+8px)]",
                    peeking && "shadow-menu",
                  ),
              )
              ?.children(panelTabs(h, tab), ResizeEdge(h, dragging)),
          ),
    });
  },
});

/** Covers the rest of the app, unseen, and sends the panel away once the pointer is on it, like the sidebar's. */
const PanelBackdrop = (h: H) =>
  h.div
    .key("backdrop")
    .attr("data-testid", "side-panel-backdrop")
    // The app's root is a size container, so `fixed` is as large as the app.
    .class("fixed inset-0")
    .on("pointerenter", SidePanelMessage.LeftPanel());

/**
 * The strip that brings the closed panel in. It grows over the panel's place at once, so a pointer faster than the
 * slide, or in the gap around the card, is still on it.
 */
const PanelEdge = (h: H, peeking: boolean) =>
  h.div
    .key("edge")
    .attr("data-testid", "side-panel-edge")
    .class("absolute inset-y-0 right-0", peeking ? "w-[calc(var(--side-panel-width)+8px)]" : "w-2")
    .on("pointerenter", ({ pointerType }) => (pointerType === "touch" ? undefined : SidePanelMessage.EnteredEdge()));

/**
 * Carries the docked panel's left border up through the title bar, so the line runs the window's full height. It
 * lights up with ResizeEdge below it, but is no handle itself: the title bar drags the window.
 */
const TitlebarDivider = (h: H, dragging: boolean) =>
  h.div
    .key("divider")
    .class(
      "pointer-events-none absolute bottom-full left-0 w-0.75 h-(--titlebar-height) border-l border-ui",
      dragging ? "bg-bl" : "group-has-[[role=separator]:hover]/dock:bg-bl",
    );

/** The tabs as pills, so they don't read as more of the chat's tabs, and the active one's content. */
const panelTabs = SidePanelDef.fragment((h, active: SidePanelTab) =>
  Tabs(h, {
    props: { value: active, tabs: sidePanelTabs.map(({ value }) => ({ value })) },
    onEmit: {
      Selected: ({ value }) => {
        const tab = sidePanelTabs.find((item) => item.value === value);
        return tab === undefined ? undefined : SidePanelMessage.SelectedTab({ tab: tab.value });
      },
    },
    view: (tabs) =>
      tabs.root(h.div.class("contents")).children(
        h.div.class("shrink-0 h-10 flex items-center px-3").children(
          tabs
            .list(h.div.attr("aria-label", "サイドパネルのタブ").class("min-w-0 flex items-center gap-1 tab-strip"))
            .children(
              sidePanelTabs.map(({ value, label, icon }) =>
                tabs
                  .tab({
                    element: h.button
                      .key(value)
                      .class(
                        "shrink-0 h-6.5 flex items-center gap-1.5 px-2.5 rounded-full border text-xs cursor-pointer focus-visible:outline-2 focus-visible:-outline-offset-1 focus-visible:outline-bl",
                        value === active ? "border-ui-3 bg-ui text-tx" : "border-transparent text-tx-2 hover:text-tx",
                      )
                      .onMount(RevealSelected({ selected: value === active, label })),
                    value,
                  })
                  .children(icon(h, { size: 14 }), label),
              ),
            ),
        ),
        tabs
          .panel({
            element: h.div
              .key(active)
              .class("flex-1 min-h-0 flex flex-col overflow-hidden outline-none border-t border-ui"),
            value: active,
          })
          ?.children(h.slots.content),
      ),
  }),
);

/** The drag handle on the panel's left edge. */
const ResizeEdge = (h: H, dragging: boolean) =>
  h.div
    .attrs({ role: "separator", "aria-orientation": "vertical", "aria-label": "サイドパネルの幅を調整" })
    .class(
      "absolute inset-y-0 left-0 w-1.25 border-l-2 cursor-col-resize touch-none",
      dragging ? "border-bl" : "border-transparent hover:border-bl",
    )
    .onMount(
      DragPanelEdge().pipe(
        Mount.map((event) => {
          switch (event._tag) {
            case "Started":
              return SidePanelMessage.StartedDrag();
            case "Moved":
              return SidePanelMessage.DraggedEdge({ width: event.width });
            case "Ended":
              return SidePanelMessage.EndedDrag();
          }
        }),
      ),
    );

/** Opens and closes the side panel. It stays at the window's top right corner, over the end of the title bar. */
export const SidePanelToggle = <M>(h: Html.H<M>, options: { readonly open: boolean; readonly onPress: M }) =>
  h.div
    .class(
      "absolute top-0 right-[calc(8px+var(--titlebar-inset-end))] h-(--titlebar-height) flex items-center [-webkit-app-region:no-drag]",
    )
    .children(
      withTip(h, {
        key: "side-panel",
        label: options.open ? "サイドパネルを閉じる" : "サイドパネルを開く",
        trigger: Button(h, { onPress: options.onPress })
          .attr("aria-label", "サイドパネル")
          .attr("aria-expanded", options.open ? "true" : "false")
          .class(iconButtonClass())
          .children(RightPanelIcon(h)),
      }),
    );
