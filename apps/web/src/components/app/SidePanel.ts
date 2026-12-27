import { Schema } from "effect";
import { Mount } from "effect/ui";
import { Html } from "effect/ui/html";
import { Button, Collapsible } from "effect/ui/kit";
import { SidePanelTabs } from "@hiramake/protocol/window";
import { focusRingClass } from "../kit/lib/styles";
import { DragPanelEdge } from "./lib/DragPanelEdge";
import {
  SidePanelEvents,
  type SidePanelKind,
  sidePanelKinds,
  SidePanelMessage,
  sidePanelWidthCss,
} from "./lib/SidePanelModel";
import { ShowSidePanel } from "./lib/windowParts";

type H = Html.H<SidePanelMessage>;

/**
 * The panel at the window's right edge: the worktree's changes, pull request, files, past threads and terminals, and
 * what hiramake uses of the machine, each in a tab the user opens and closes. It goes up to the window's top, so that the line at its edge is one, but keeps its content
 * below the toolbar. There the app draws the tabs (`ToolbarView.swift`) and slides them along. It takes its width from
 * the main pane; closed, it is outside the window. What it holds is there until it has slid out, and keeps its width
 * on the way, so only the chat area is laid out again. While the panel is full it is not drawn: its content is in
 * `WorktreeView`'s place then.
 *
 * ```
 * div side-panel-dock (Collapsible root: the animated width)
 * ├─ div (shows nothing)  ShowSidePanel
 * └─ aside side-panel (Collapsible panel: the full width, slid in and out)
 *    ├─ h.slots.content (the active tab's panel, or the launcher)
 *    └─ ResizeEdge
 * ```
 */
export const SidePanelNoDeps = Html.component({
  name: "SidePanel",
  props: Schema.Struct({
    open: Schema.Boolean,
    /** The shown worktree's. */
    tabs: SidePanelTabs,
    width: Schema.Int,
  }),
  model: Schema.Struct({ dragging: Schema.Boolean }),
  message: SidePanelMessage,
  events: SidePanelEvents,
  slots: ["content"],
}).make({
  init: () => ({ dragging: false }),
  update: {
    Acted: ($, { action }) => $.emit(action),
    StartedDrag: ($) => $.evolve({ dragging: true }),
    DraggedEdge: ($, { width }) => $.emit(SidePanelEvents.Resized({ width })),
    EndedDrag: ($) => $.evolve({ dragging: false }).emit(SidePanelEvents.FinishedResizing()),
    // The edge is gone with the panel, and a drag of it has no end then.
    FinishedClosing: ($) => $.evolve({ dragging: false }).emit(SidePanelEvents.Closed()),
  },
  view: (h, { dragging }) => {
    const { open, tabs, width } = h.props;
    return Collapsible(h, {
      props: { open },
      onEmit: {
        Toggled: () => undefined,
        Settled: ({ open }) => (open ? undefined : SidePanelMessage.FinishedClosing()),
      },
      view: (slide) =>
        slide
          .root(
            h.div
              .class(
                "relative shrink-0",
                // It starts to grow with the panel's slide, which is a frame after the panel is there.
                open ? "not-data-starting-style:w-(--side-panel-width) data-starting-style:w-0" : "w-0",
                // The edge follows the pointer, not a transition behind it.
                !dragging && "transition-[width] ease-smooth-out motion-reduce:transition-none",
                !dragging && (open ? "duration-400" : "duration-350"),
              )
              .style({ "--side-panel-width": sidePanelWidthCss(width) }),
          )
          .children(
            h.div
              .key("window-part")
              .class("hidden")
              .onMount(
                ShowSidePanel({ state: { open, width, tabs } }).pipe(
                  Mount.map((action) => SidePanelMessage.Acted({ action })),
                ),
              ),
            slide
              .panel(
                h.aside
                  .key("panel")
                  .attr("aria-label", "サイドパネル")
                  .class(
                    "absolute inset-y-0 right-0 w-(--side-panel-width) pt-(--toolbar-height) flex flex-col overflow-clip border-l border-ui bg-bg transition-[translate] ease-smooth-out motion-reduce:transition-none data-starting-style:translate-x-full data-ending-style:translate-x-full",
                    open ? "duration-400" : "duration-350",
                  ),
              )
              ?.children(h.slots.content, ResizeEdge(h, dragging)),
          ),
    });
  },
});

/** The drag handle on the panel's left edge, cyan only while it is dragged: it would flash as the pointer passes. */
const ResizeEdge = (h: H, dragging: boolean) =>
  h.div
    .attrs({ role: "separator", "aria-orientation": "vertical", "aria-label": "サイドパネルの幅を調整" })
    .class(
      "absolute inset-y-0 left-0 w-1.25 border-l-2 cursor-col-resize touch-none",
      dragging ? "border-cy" : "border-transparent",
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

/** What the panel shows while no tab is open in it: a button for each kind of tab. */
export const SidePanelLauncher = <M>(h: Html.H<M>, onPick: (kind: SidePanelKind) => M) =>
  h.div
    .key("launcher")
    .class("flex-1 min-h-0 flex flex-col items-center justify-center gap-1 p-6")
    .children(
      sidePanelKinds.map(({ value, label, icon }) =>
        Button(h, { onPress: onPick(value) })
          .key(value)
          .class(
            "w-full max-w-52 h-9 px-3 flex items-center gap-2.5 rounded-lg text-sm text-tx cursor-pointer hover:bg-bg-2",
            focusRingClass,
          )
          .children(icon(h).class("shrink-0 text-tx-2"), label),
      ),
    );
