import { Effect, Queue, Schema, Stream } from "effect";
import { Mount, UiSchema } from "effect/ui";
import { RESERVED_WIDTH } from "./SidePanelModel";

export const PanelEdgeDrag = UiSchema.TaggedEnum({
  Started: {},
  /** The width that puts the panel's left edge under the pointer, as far as the window has room. */
  Moved: { width: Schema.Int },
  Ended: {},
});
export type PanelEdgeDrag = typeof PanelEdgeDrag.Type;

/**
 * Reports a drag of the handle at the left edge of a panel, its parent element. The handle captures the
 * pointer, so the drag goes on (and keeps its cursor) wherever the pointer is.
 */
export const DragPanelEdge = Mount.makeStream("DragPanelEdge", {}, (handle: HTMLElement) =>
  Stream.callback<PanelEdgeDrag>(
    Effect.fnUntraced(function* (queue) {
      let drag: { readonly startX: number; readonly startWidth: number } | null = null;

      const onDown = (event: PointerEvent) => {
        if (event.button !== 0) return;
        event.preventDefault();
        handle.setPointerCapture(event.pointerId);
        drag = { startX: event.clientX, startWidth: handle.parentElement!.getBoundingClientRect().width };
        Queue.offerUnsafe(queue, PanelEdgeDrag.Started());
      };
      const onMove = (event: PointerEvent) => {
        if (drag === null) return;
        const width = Math.round(
          Math.min(window.innerWidth - RESERVED_WIDTH, drag.startWidth + drag.startX - event.clientX),
        );
        Queue.offerUnsafe(queue, PanelEdgeDrag.Moved({ width }));
      };
      const onEnd = () => {
        if (drag === null) return;
        drag = null;
        Queue.offerUnsafe(queue, PanelEdgeDrag.Ended());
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
