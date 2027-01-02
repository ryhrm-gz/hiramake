import { Effect, Queue, Schema, Stream } from "effect";
import { Mount } from "effect/ui";

/** Finds the nearest vertically scrollable ancestor so `rootMargin` applies to nested scroll containers in WebKit. */
const scrollRootOf = (element: HTMLElement): Element | null => {
  for (
    let node = element.parentElement;
    node !== null && node !== document.documentElement;
    node = node.parentElement
  ) {
    const { overflowY } = getComputedStyle(node);
    if (overflowY === "auto" || overflowY === "scroll") return node;
  }
  return null;
};

/**
 * Reports whether an element is near or inside its scrolling container's viewport (`IntersectionObserver`). Used to
 * unmount off-screen artifact iframes and trigger progressive loading of older timeline entries.
 */
export const ObserveNearViewport = Mount.makeStream(
  "ObserveNearViewport",
  { args: { rootMargin: Schema.String } },
  (element: HTMLElement, { rootMargin }) =>
    Stream.callback<boolean>((queue) =>
      Effect.acquireRelease(
        Effect.sync(() => {
          if (typeof IntersectionObserver !== "function") {
            Queue.offerUnsafe(queue, true);
            return null;
          }
          let last: boolean | undefined;
          const observer = new IntersectionObserver(
            (entries) => {
              const entry = entries[entries.length - 1];
              if (entry === undefined || entry.isIntersecting === last) return;
              last = entry.isIntersecting;
              Queue.offerUnsafe(queue, last);
            },
            { root: scrollRootOf(element), rootMargin },
          );
          observer.observe(element);
          return observer;
        }),
        (observer) => Effect.sync(() => observer?.disconnect()),
      ),
    ),
);
