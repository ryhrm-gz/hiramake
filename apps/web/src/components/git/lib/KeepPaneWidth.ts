import { Effect } from "effect";
import { Component, Mount } from "effect/ui";

/** From here on there is room for words beside what a heading has in any pane. */
const WIDE = 560;

/**
 * Keeps how wide the parent is, which scrolls the element, as `--pane-width` on the element, with `data-wide` while that
 * is much.
 *
 * A container query would say the same, but WebKit lays out what is in a container once before all of it is there. For
 * that moment a list that draws other rows is not as high as it should be, and one scrolled to its end is thrown back.
 * So no element around such a list may be a container.
 */
export const KeepPaneWidth = Mount.make("KeepPaneWidth", {}, (element: HTMLElement) =>
  Effect.acquireRelease(
    Effect.sync(() => {
      const pane = element.parentElement;
      const tell = () => {
        const width = pane?.clientWidth ?? 0;
        element.style.setProperty("--pane-width", `${width}px`);
        element.toggleAttribute("data-wide", width >= WIDE);
      };
      tell();
      const observer = new ResizeObserver(tell);
      if (pane !== null) observer.observe(pane);
      return observer;
    }),
    (observer) => Effect.sync(() => observer.disconnect()),
  ).pipe(Effect.as(Component.noop)),
);
