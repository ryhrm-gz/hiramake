import type { Html } from "effect/ui/html";
import { MOVES_HEIGHT } from "./lib/styles";

/**
 * `div`: what a fold in the timeline opens, for the `Collapsible`'s `panel`. Its height moves what is below it, with the
 * margins in it (`flow-root`), and `KeepAtEnd` follows that.
 */
export const FoldPanel = <M>(h: Html.H<M>) =>
  h.div
    .attr(MOVES_HEIGHT, "")
    .class(
      "flow-root h-(--collapsible-panel-height) overflow-y-clip transition-[height,opacity] duration-300 ease-smooth-out motion-reduce:transition-none data-starting-style:h-0 data-starting-style:opacity-0 data-ending-style:h-0 data-ending-style:opacity-0",
    );
