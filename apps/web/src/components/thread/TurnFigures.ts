import type { Html } from "effect/ui/html";
import type { TurnSummaryItem } from "../../state/Timeline";

/** `span`s: how long a turn took and what it cost, as far as the provider tells. */
export const TurnFigures = <M>(h: Html.H<M>, { durationMs, costUsd }: Pick<TurnSummaryItem, "durationMs" | "costUsd">) => [
  durationMs !== null && h.span.key("duration").children(`${(durationMs / 1000).toFixed(1)}s`),
  costUsd !== null && h.span.key("cost").children(`$${costUsd.toFixed(4)}`),
];
