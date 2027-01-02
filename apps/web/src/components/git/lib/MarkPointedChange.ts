import { Effect } from "effect";
import { Component, Mount } from "effect/ui";

/** On a line of a diff that is in a change: which one, as its value is the same on all lines of it. */
export const LINE_CHANGE = "data-line-change";
const POINTED = "data-pointed";

/**
 * Puts `data-pointed` on all lines of the change that the pointer is on, so that it is seen how far it goes. They are
 * rows of a list next to each other, with nothing around those of one change that could be styled.
 */
export const MarkPointedChange = Mount.make("MarkPointedChange", {}, (element: HTMLElement) =>
  Effect.acquireRelease(
    Effect.sync(() => {
      const mark = (change: string | null) => {
        for (const line of element.querySelectorAll(`[${LINE_CHANGE}], [${POINTED}]`)) {
          line.toggleAttribute(POINTED, change !== null && line.getAttribute(LINE_CHANGE) === change);
        }
      };
      const moved = ({ target }: PointerEvent) =>
        mark(
          target instanceof Element ? (target.closest(`[${LINE_CHANGE}]`)?.getAttribute(LINE_CHANGE) ?? null) : null,
        );
      const left = () => mark(null);
      element.addEventListener("pointerover", moved);
      element.addEventListener("pointerleave", left);
      return () => {
        element.removeEventListener("pointerover", moved);
        element.removeEventListener("pointerleave", left);
      };
    }),
    (stop) => Effect.sync(stop),
  ).pipe(Effect.as(Component.noop)),
);
