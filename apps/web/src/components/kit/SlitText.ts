import { Effect, Stream } from "effect";
import type { Html } from "effect/ui/html";

/** How long the slit takes that leaves another text behind it, as `slit-reveal` does in `global.css`. */
const REVEAL = "750 millis";

/** `message`, once such a slit is through. */
export const afterReveal = <Message>(message: Message): Stream.Stream<Message> =>
  Stream.fromEffect(Effect.as(Effect.sleep(REVEAL), message));

/**
 * `span`: a text in a line, cut off where there is no room. A slit along "/", as in our icons, goes through it again and
 * again with `moving`, or once, to leave it behind in the place of `leaving`.
 */
export const SlitText = <M>(
  h: Html.H<M>,
  { text, leaving, moving }: { readonly text: string; readonly leaving: string | null; readonly moving: boolean },
) =>
  h.span
    .class("min-w-0 grid grid-cols-[minmax(0,max-content)]")
    .children(
      h.span
        .class(slitPlaceClass, "truncate", leaving !== null ? "slit-arriving" : moving && "slit-moving")
        .children(text),
      leaving !== null && LeavingText(h, leaving),
    );

/** `span`: what a slit takes away. It lies over what takes its place, in a grid, so that the slit is in one place too. */
export const LeavingText = <M>(h: Html.H<M>, text: string) =>
  h.span.attr("aria-hidden", "true").class(slitPlaceClass, "truncate slit-leaving").children(text);

export const slitPlaceClass = "col-start-1 row-start-1";
