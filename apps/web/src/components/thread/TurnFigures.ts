import type { Html } from "effect/ui/html";
import { type Language } from "@hiramake/i18n";
import { t } from "../../services/AppLanguage";
import type { TurnSummaryItem } from "../../state/Timeline";
import { LineStats } from "../git/ChangeMark";

/**
 * `span`s: how long a turn took and what it cost, as far as the provider tells, and how much changed in the folder
 * meanwhile, unless `TurnChanges` says that with the files.
 */
export const TurnFigures = <M>(
  h: Html.H<M>,
  { durationMs, costUsd, changes }: Pick<TurnSummaryItem, "durationMs" | "costUsd" | "changes">,
  language?: Language,
) => [
  durationMs !== null && h.span.key("duration").children(`${(durationMs / 1000).toFixed(1)}s`),
  costUsd !== null && h.span.key("cost").children(`$${costUsd.toFixed(4)}`),
  changes !== null &&
    changes.list === null &&
    h.span
      .key("changes")
      .class("inline-flex items-center gap-1.5")
      .children(t(language)("thread.filesChanged", { count: changes.files }), LineStats(h, changes)),
];
