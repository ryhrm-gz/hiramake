import type { View } from "effect/ui";
import type { Html } from "effect/ui/html";
import { settingsCardClass } from "./lib/styles";

/** `section`: a card of settings, divided by lines, under an optional heading. */
export const SettingsGroup = <M>(
  h: Html.H<M>,
  options: {
    readonly heading?: View.Input<M>;
    /** Names the group for screen readers when the heading is more than its name. */
    readonly label?: string;
  },
  ...rows: ReadonlyArray<View.Input<M>>
) =>
  h.section
    .attr("aria-label", options.label)
    .class("flex flex-col gap-2.5")
    .children(
      options.heading !== undefined && h.h3.class("px-2 text-sm text-tx-2").children(options.heading),
      h.div.class(settingsCardClass).children(...rows),
    );

/**
 * A setting's name and what it does, with its control at the end of the line. A control that a
 * `<label>` can name (a switch) goes in a `label` row, so a press anywhere on the row reaches it.
 * With `wideControl`, the control has the width of the row to itself, under the text.
 *
 * ```
 * div | label
 * ├─ span text  icon, title, description
 * └─ control
 * ```
 */
export const SettingsRow = <M>(
  h: Html.H<M>,
  options: {
    readonly icon?: View.Input<M>;
    readonly title: string;
    readonly description?: string;
    readonly labelsControl?: boolean;
    readonly wideControl?: boolean;
  },
  control: View.Input<M>,
) =>
  (options.labelsControl === true
    ? h.label.class(`${rowClass} cursor-pointer`)
    : h.div.class(options.wideControl === true ? wideRowClass : rowClass)
  ).children(
    h.span
      .class("flex items-start gap-2.5 min-w-0")
      .children(
        options.icon !== undefined && h.span.class("shrink-0 inline-flex mt-0.5 text-tx-2").children(options.icon),
        h.span
          .class("flex flex-col gap-0.5 min-w-0")
          .children(
            h.span.class("text-sm").children(options.title),
            options.description !== undefined && h.span.class("text-xs text-tx-2").children(options.description),
          ),
      ),
    control,
  );

const rowClass = "flex items-center justify-between gap-6 min-h-12 py-2.5";
const wideRowClass = "flex flex-col gap-2.5 py-3";
