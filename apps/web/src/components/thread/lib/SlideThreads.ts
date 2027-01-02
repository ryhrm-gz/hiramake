import { Effect, Equal, Schema, Stream } from "effect";
import { Component, Mount } from "effect/ui";
import { AGENT_LINE } from "./styles";

/** How far from its side a thread comes in. */
const DISTANCE = 28;

const SLIDE = { duration: 350, easing: "cubic-bezier(0.22, 1, 0.36, 1)" };

/** For how long the line is lit that the user comes back to, and for how much of it in full. */
const LIT = { duration: 1500, full: 0.45 };

/**
 * Lets the thread that takes the place of another in the element come in: from the right, as that of a subagent or a
 * delegate, which is one deeper, and from the left as the user goes back. Only what comes moves. What is there at first,
 * as in a tab that is only opened, is just there. As the user goes back, the line that they had opened is lit for a
 * moment, so that they find where they were.
 */
export const SlideThreads = Mount.make(
  "SlideThreads",
  {
    args: {
      /** The ids of the delegate and the subagent that were opened to get to what is shown: none for the thread's own. */
      path: Schema.Array(Schema.String),
    },
  },
  (room: HTMLElement, first, changes) => {
    let shown = first.path;
    return changes.pipe(
      Stream.runForEach(({ path }) =>
        Effect.sync(() => {
          const left = shown;
          if (Equal.equals(path, left)) return;
          shown = path;
          const opened = left[path.length];
          slideIn(room, opened === undefined ? DISTANCE : -DISTANCE);
          if (opened !== undefined) light(room, opened);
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

/** Also with reduced motion, as nothing moves. */
const light = (room: HTMLElement, opened: string) => {
  const lit = { backgroundColor: "var(--color-ui)" };
  for (const line of room.querySelectorAll(`[${AGENT_LINE}="${CSS.escape(opened)}"]`))
    line.animate([lit, { ...lit, offset: LIT.full }, { backgroundColor: "transparent" }], LIT.duration);
};
