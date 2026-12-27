import type { Html } from "effect/ui/html";
import { Button } from "effect/ui/kit";
import { LoadingIcon } from "../icon/LoadingIcon";
import { buttonClass } from "../kit/lib/styles";
import { arrivingCardClass, onComposerCardClass, threadColumnClass } from "./lib/styles";

/**
 * Above the composer while the agent's turn is over and it goes on once a delegate is done: whom it waits for, and a
 * button that stops them. The user can write to the agent all the same.
 *
 * ```
 * div column
 * └─ section
 *    └─ div
 *       ├─ LoadingIcon
 *       ├─ span
 *       └─ button
 * ```
 */
export const DelegateWait = <M>(
  h: Html.H<M>,
  {
    models,
    agent,
    disabled,
    onStop,
  }: {
    /** The names of the delegates' models, one for each that is at work. */
    readonly models: ReadonlyArray<string>;
    /** The name of the model that goes on. */
    readonly agent: string;
    readonly disabled: boolean;
    readonly onStop: M;
  },
) => {
  const whom = models.length === 1 ? `${models[0]} ` : `${models.length} 件`;
  const text = `${whom}の作業を待っています。終わると ${agent} が続けます`;
  return h.div
    .key("delegate-wait")
    .class("shrink-0", threadColumnClass)
    .children(
      h.section
        .attr("aria-label", "待機中")
        .class(onComposerCardClass, arrivingCardClass)
        .children(
          h.div
            .class("flex items-center gap-2 h-11 pl-4 pr-2.5 text-xs text-tx-2")
            .children(
              LoadingIcon(h, { size: 14 }).class("shrink-0 text-cy"),
              h.span.attr("title", text).class("min-w-0 truncate").children(text),
              Button(h, { props: { disabled }, onPress: onStop })
                .class("ml-auto shrink-0", buttonClass("secondary", "xs"))
                .children("停止"),
            ),
        ),
    );
};
