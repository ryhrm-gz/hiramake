import { Effect, Queue, Schema, Stream } from "effect";
import { Mount, UiSchema } from "effect/ui";
import { MIN_PANE_HEIGHT, MIN_PANE_WIDTH } from "./panes";

export const PaneEdgeDrag = UiSchema.TaggedEnum({
  /** The share that puts the edge under the pointer: what the part before it takes of the room it has with the next. */
  Moved: { share: Schema.Finite },
  Ended: {},
});
export type PaneEdgeDrag = typeof PaneEdgeDrag.Type;

/** Where the two parts at an edge begin and end, as shares of the room all panes have. On the handle as attributes. */
export const EDGE_FROM = "data-from";
export const EDGE_TO = "data-to";

/**
 * Reports a drag of the handle on the edge between two panes, in the element that has all of them. The handle captures
 * the pointer, so the drag goes on (and keeps its cursor) wherever the pointer is. Neither part gets smaller than a pane
 * may be.
 */
export const DragPaneEdge = Mount.makeStream(
  "DragPaneEdge",
  { args: { direction: Schema.Literals(["row", "column"]) } },
  (handle: HTMLElement, { direction }) =>
    Stream.callback<PaneEdgeDrag>(
      Effect.fnUntraced(function* (queue) {
        let dragging = false;

        const onDown = (event: PointerEvent) => {
          if (event.button !== 0) return;
          event.preventDefault();
          handle.setPointerCapture(event.pointerId);
          dragging = true;
        };
        const onMove = (event: PointerEvent) => {
          if (!dragging) return;
          const room = handle.parentElement!.getBoundingClientRect();
          const isRow = direction === "row";
          const length = isRow ? room.width : room.height;
          const from = Number(handle.getAttribute(EDGE_FROM)) * length;
          const to = Number(handle.getAttribute(EDGE_TO)) * length;
          const least = isRow ? MIN_PANE_WIDTH : MIN_PANE_HEIGHT;
          // Too little room for both: they stay as they are.
          if (to - from < 2 * least) return;
          const at = (isRow ? event.clientX - room.left : event.clientY - room.top) - from;
          const share = Math.min(to - from - least, Math.max(least, at)) / (to - from);
          Queue.offerUnsafe(queue, PaneEdgeDrag.Moved({ share }));
        };
        const onEnd = () => {
          if (!dragging) return;
          dragging = false;
          Queue.offerUnsafe(queue, PaneEdgeDrag.Ended());
        };

        yield* Effect.acquireRelease(
          Effect.sync(() => {
            const listening = new AbortController();
            const { signal } = listening;
            handle.addEventListener("pointerdown", onDown, { signal });
            handle.addEventListener("pointermove", onMove, { signal });
            handle.addEventListener("lostpointercapture", onEnd, { signal });
            return listening;
          }),
          (listening) => Effect.sync(() => listening.abort()),
        );
      }),
    ),
);
