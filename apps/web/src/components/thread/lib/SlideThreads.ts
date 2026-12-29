import { Effect, Schema, Stream } from "effect";
import { Component, Mount } from "effect/ui";

/** How far from its side a thread comes in. */
const DISTANCE = 28;

const SLIDE = { duration: 350, easing: "cubic-bezier(0.22, 1, 0.36, 1)" };

/**
 * Lets the thread that takes the place of another in the element come in: from the right, as that of a subagent or a
 * delegate, which is one deeper, and from the left as the user goes back. Only what comes moves. What is there at first,
 * as in a tab that is only opened, is just there.
 */
export const SlideThreads = Mount.make(
  "SlideThreads",
  {
    args: {
      /** Which thread it is, among those that are shown here. */
      thread: Schema.String,
      depth: Schema.Int,
    },
  },
  (room: HTMLElement, first, changes) => {
    let shown = first;
    return changes.pipe(
      Stream.runForEach((next) =>
        Effect.sync(() => {
          if (next.thread !== shown.thread) slideIn(room, next.depth < shown.depth ? -DISTANCE : DISTANCE);
          shown = next;
        }),
      ),
      Effect.as(Component.noop),
    );
  },
);

const slideIn = (room: HTMLElement, from: number) => {
  if (window.matchMedia("(prefers-reduced-motion: reduce)").matches) return;
  room.animate(
    [
      { opacity: 0, translate: `${from}px 0px` },
      { opacity: 1, translate: "0px 0px" },
    ],
    SLIDE,
  );
};
