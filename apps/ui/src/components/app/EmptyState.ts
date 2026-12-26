import type { Html } from "effect/ui/html";
import { LoadingIcon } from "../icon/LoadingIcon";

/**
 * A centered heading and text that fills a pane with nothing else to show. Returns the
 * builder, so a caller can append an action: `EmptyState(h, { ... }).children(button)`.
 */
export const EmptyState = <M>(
  h: Html.H<M>,
  options: {
    readonly heading: string;
    readonly description: string;
    readonly alert?: boolean;
    /** Whether it is only shown until something is there. */
    readonly loading?: boolean;
  },
) =>
  h.div
    .attr("role", options.alert === true ? "alert" : undefined)
    .class("flex-1 flex flex-col items-center justify-center p-8 text-center text-tx-2")
    .children(
      options.loading === true && LoadingIcon(h, { size: 24 }).class("mb-3"),
      h.h2.class("mb-1.5 text-lg font-semibold text-tx").children(options.heading),
      h.p.class("max-w-105 text-sm").children(options.description),
    );

/** The fallback a child panel shows when it fails to render: `PanelError(h, "ターミナル")`. */
export const PanelError = <M>(h: Html.H<M>, what: string) =>
  EmptyState(h, { heading: "パネルエラー", description: `${what}を表示できませんでした。`, alert: true });
