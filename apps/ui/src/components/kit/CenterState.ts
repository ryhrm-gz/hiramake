import type { Html } from "effect/ui/html";

/** `div` with a heading and text, centered in the pane. */
export const CenterState = <M>(
  h: Html.H<M>,
  options: { readonly heading?: string; readonly text: string; readonly alert?: boolean },
) =>
  h.div
    .attr("role", options.alert === true ? "alert" : undefined)
    .class("flex-1 min-w-0 min-h-0 flex flex-col items-center justify-center gap-2 p-6 text-center text-tx-2")
    .children(
      options.heading !== undefined && h.h3.class("text-md font-semibold text-tx").children(options.heading),
      h.p.class("text-sm max-w-115 wrap-anywhere").children(options.text),
    );

/** What a pane says while it loads. It appears after a moment, so a quick load does not flash. */
export const LoadingState = <M>(h: Html.H<M>, text: string) =>
  h.div
    .attr("role", "status")
    .class(
      "flex-1 min-w-0 min-h-0 flex items-center justify-center p-6 text-sm text-tx-2 transition-opacity duration-150 delay-300 starting:opacity-0",
    )
    .children(text);
