import type { Html } from "effect/ui/html";

/** `section`: a heading with what there is to it in short, and below it what the caller adds. */
export const PanelSection = <M>(
  h: Html.H<M>,
  { key, heading, summary }: { readonly key: string; readonly heading: string; readonly summary: string | null },
) =>
  h.section
    .key(key)
    .class("flex flex-col gap-2")
    .children(
      h.div
        .class("flex items-baseline gap-2")
        .children(
          h.h3.class("shrink-0 text-xs font-medium text-tx").children(heading),
          summary !== null && h.span.class("min-w-0 text-2xs tabular-nums text-tx-2").children(summary),
        ),
    );
