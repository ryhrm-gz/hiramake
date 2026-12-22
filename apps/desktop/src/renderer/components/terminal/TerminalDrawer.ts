import { Schema } from "effect";
import { Mount } from "effect/ui";
import { Html } from "effect/ui/html";
import { Collapsible } from "effect/ui/kit";
import { DragDrawerEdge } from "./lib/DragDrawerEdge";
import { TerminalDrawerEvents, TerminalDrawerMessage } from "./lib/TerminalDrawerModel";

type H = Html.H<TerminalDrawerMessage>;

/**
 * The drawer under the chat that holds the worktree's terminals. It slides by growing its height, while what it
 * holds keeps the height it will have, so a terminal is not fitted again at each step. The content is there
 * until the drawer has slid out, and gone while it is closed.
 *
 * ```
 * div drawer (Collapsible panel: the animated height)
 * └─ div frame (the full height)
 *    ├─ ResizeEdge
 *    └─ h.slots.content
 * ```
 */
export const TerminalDrawer = Html.component({
  name: "TerminalDrawer",
  props: Schema.Struct({
    open: Schema.Boolean,
    height: Schema.Int,
  }),
  model: Schema.Struct({ dragging: Schema.Boolean }),
  message: TerminalDrawerMessage,
  events: TerminalDrawerEvents,
  slots: ["content"],
}).make({
  init: () => ({ dragging: false }),
  update: {
    StartedDrag: ($) => $.evolve({ dragging: true }),
    DraggedEdge: ($, { height }) => $.emit(TerminalDrawerEvents.Resized({ height })),
    EndedDrag: ($) => $.evolve({ dragging: false }).emit(TerminalDrawerEvents.FinishedResizing()),
  },
  view: (h, { dragging }) => {
    const { open, height } = h.props;
    return Collapsible(h, {
      props: { open },
      onEmit: { Toggled: () => undefined, Settled: () => undefined },
      view: (slide) =>
        h.div.class("contents").children(
          slide
            .panel(
              h.div
                .class(
                  "shrink-0 overflow-clip not-data-starting-style:not-data-ending-style:h-(--terminal-height) data-starting-style:h-0 data-ending-style:h-0",
                  // The edge follows the pointer, not a transition behind it.
                  !dragging && "transition-[height] ease-smooth-out motion-reduce:transition-none",
                  !dragging && (open ? "duration-400" : "duration-350"),
                )
                .style({ "--terminal-height": `${height}px` }),
            )
            ?.children(
              h.div
                .class("h-(--terminal-height) flex flex-col bg-bg border-t border-ui")
                .children(ResizeEdge(h, dragging), h.slots.content),
            ),
        ),
    });
  },
});

/** The drag handle on the drawer's top edge. */
const ResizeEdge = (h: H, dragging: boolean) =>
  h.div
    .attrs({ role: "separator", "aria-orientation": "horizontal", "aria-label": "ターミナルの高さを調整" })
    .class("h-1.25 shrink-0 cursor-ns-resize touch-none", dragging ? "bg-bl" : "hover:bg-bl")
    .onMount(
      DragDrawerEdge().pipe(
        Mount.map((event) => {
          switch (event._tag) {
            case "Started":
              return TerminalDrawerMessage.StartedDrag();
            case "Moved":
              return TerminalDrawerMessage.DraggedEdge({ height: event.height });
            case "Ended":
              return TerminalDrawerMessage.EndedDrag();
          }
        }),
      ),
    );
