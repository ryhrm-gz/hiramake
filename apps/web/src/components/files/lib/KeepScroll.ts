import { Schema, Stream } from "effect";
import { Mount } from "effect/ui";

/** Scrolls the element to `top` once it is there, and reports where the user has scrolled it to. */
export const KeepScroll = Mount.makeStream(
  "KeepScroll",
  { args: { top: Schema.Finite } },
  (element: HTMLElement, { top }) => {
    element.scrollTop = top;
    return Stream.fromEventListener(element, "scroll", { passive: true }).pipe(
      Stream.debounce("100 millis"),
      Stream.map(() => element.scrollTop),
    );
  },
);
