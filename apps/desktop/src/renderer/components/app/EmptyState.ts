import type { Html } from "effect/ui/html"

/**
 * A centered heading and text that fills a pane with nothing else to show. Returns the
 * builder, so a caller can append an action: `EmptyState(h, { ... }).children(button)`.
 */
export const EmptyState = <M>(
  h: Html.H<M>,
  options: { readonly heading: string; readonly description: string; readonly alert?: boolean },
) =>
  h.div
    .attr("role", options.alert === true ? "alert" : undefined)
    .class("app-empty-state")
    .children(
      h.h2.class("app-empty-state-heading").children(options.heading),
      h.p.class("app-empty-state-text").children(options.description),
    )

/** The fallback a child panel shows when it fails to render: `PanelError(h, "terminal")`. */
export const PanelError = <M>(h: Html.H<M>, what: string) =>
  EmptyState(h, { heading: "Panel error", description: `Could not render ${what}.`, alert: true })
