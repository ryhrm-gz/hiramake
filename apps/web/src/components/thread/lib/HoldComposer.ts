import type { ComposerPlace, PagePlace } from "@hiramake/protocol/window";
import { Effect, Queue, Schema, Stream } from "effect";
import { Mount } from "effect/ui";
import { showPart } from "../../app/lib/windowParts";
import { THREAD_PANE } from "./styles";

/** Tells the app where the element is, which keeps the room for the composer that the app lays over the page. */
export const HoldComposer = Mount.makeStream(
  "HoldComposer",
  { args: { id: Schema.String } },
  (element: HTMLElement, { id }) => showPart("ComposerPlace", placeChanges(element), id),
);

const placeOf = (element: Element): PagePlace => {
  const { x, y, width, height } = element.getBoundingClientRect();
  return { x, y, width, height };
};

/** Where the element is, now and whenever that changes. */
const placeChanges = (element: HTMLElement): Stream.Stream<{ readonly state: ComposerPlace }> =>
  Stream.callback<{ readonly state: ComposerPlace }>((queue) =>
    Effect.acquireRelease(
      Effect.sync(() => {
        let told = "";
        let nextFrame = 0;
        const report = () => {
          cancelAnimationFrame(nextFrame);
          const pane = element.closest(`[${THREAD_PANE}]`) ?? document.documentElement;
          const state = { ...placeOf(element), covered: isCovered(element), pane: placeOf(pane) };
          // What covers it fades out, and then goes without a word.
          if (state.covered) nextFrame = requestAnimationFrame(report);
          const next = JSON.stringify(state);
          if (next === told) return;
          told = next;
          Queue.offerUnsafe(queue, { state });
        };
        // It moves only as something around it takes more room or less, or scrolls.
        const observer = new ResizeObserver(report);
        for (let node: Element | null = element; node !== null; node = node.parentElement) observer.observe(node);
        const listening = new AbortController();
        const options = { capture: true, signal: listening.signal };
        document.addEventListener("scroll", report, options);
        // A popover has opened.
        document.addEventListener("toggle", report, options);
        return () => {
          cancelAnimationFrame(nextFrame);
          observer.disconnect();
          listening.abort();
        };
      }),
      (stop) => Effect.sync(stop),
    ),
  );

/** Whether something else is over the element at its middle and at each corner. */
const isCovered = (element: HTMLElement): boolean => {
  const { left, right, top, bottom } = element.getBoundingClientRect();
  const inset = 4;
  const points = [
    [(left + right) / 2, (top + bottom) / 2],
    [left + inset, top + inset],
    [right - inset, top + inset],
    [left + inset, bottom - inset],
    [right - inset, bottom - inset],
  ] as const;
  return points.every(([x, y]) => {
    const hit = document.elementFromPoint(x, y);
    // Nothing is hit where the page is scrolled out of the window.
    return hit !== null && !element.contains(hit);
  });
};
