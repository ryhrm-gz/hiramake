import { Effect, Queue, Schema, Stream } from "effect";
import { Mount, UiSchema } from "effect/ui";
import { MAX_TERMINAL_HEIGHT, MIN_TERMINAL_HEIGHT } from "./TerminalDrawerModel";

export const DrawerEdgeDrag = UiSchema.TaggedEnum({
  Started: {},
  /** The height that puts the drawer's top edge under the pointer, as far as the window has room. */
  Moved: { height: Schema.Int },
  Ended: {},
});
export type DrawerEdgeDrag = typeof DrawerEdgeDrag.Type;

/** The tallest the drawer gets: it leaves a quarter of the window to the chat. */
const maxHeight = () => Math.max(MIN_TERMINAL_HEIGHT, Math.min(MAX_TERMINAL_HEIGHT, window.innerHeight * 0.75));

/**
 * Reports a drag of the handle at the top edge of the drawer, its parent element. The handle captures the
 * pointer, so the drag goes on (and keeps its cursor) wherever the pointer is.
 */
export const DragDrawerEdge = Mount.makeStream("DragDrawerEdge", {}, (handle: HTMLElement) =>
  Stream.callback<DrawerEdgeDrag>(
    Effect.fnUntraced(function* (queue) {
      let drag: { readonly startY: number; readonly startHeight: number } | null = null;

      const onDown = (event: PointerEvent) => {
        if (event.button !== 0) return;
        event.preventDefault();
        handle.setPointerCapture(event.pointerId);
        drag = { startY: event.clientY, startHeight: handle.parentElement!.getBoundingClientRect().height };
        Queue.offerUnsafe(queue, DrawerEdgeDrag.Started());
      };
      const onMove = (event: PointerEvent) => {
        if (drag === null) return;
        const height = drag.startHeight + drag.startY - event.clientY;
        Queue.offerUnsafe(
          queue,
          DrawerEdgeDrag.Moved({ height: Math.round(Math.min(maxHeight(), Math.max(MIN_TERMINAL_HEIGHT, height))) }),
        );
      };
      const onEnd = () => {
        if (drag === null) return;
        drag = null;
        Queue.offerUnsafe(queue, DrawerEdgeDrag.Ended());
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
