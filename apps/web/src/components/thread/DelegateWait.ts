import type { Html } from "effect/ui/html";
import { Button } from "effect/ui/kit";
import { type Language } from "@hiramake/i18n";
import { t } from "../../services/AppLanguage";
import { LoadingIcon } from "../icon/LoadingIcon";
import { buttonClass } from "../kit/lib/styles";
import { CARD } from "./lib/MoveCards";
import { onComposerCardClass, threadColumnClass } from "./lib/styles";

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
    language,
  }: {
    /** The names of the delegates' models, one for each that is at work. */
    readonly models: ReadonlyArray<string>;
    /** The name of the model that goes on. */
    readonly agent: string;
    readonly disabled: boolean;
    readonly onStop: M;
    readonly language?: Language | undefined;
  },
) => {
  const tr = t(language);
  const text =
    models.length === 1
      ? tr("thread.delegateWaitingOne", { model: models[0]!, agent })
      : tr("thread.delegateWaitingMany", { count: models.length, agent });
  return h.div
    .key("delegate-wait")
    .attr(CARD, "")
    .class("shrink-0 flow-root", threadColumnClass)
    .children(
      h.section
        .attr("aria-label", tr("thread.waiting"))
        .class(onComposerCardClass)
        .children(
          h.div
            .class("flex items-center gap-2 h-11 pl-4 pr-2.5 text-xs text-tx-2")
            .children(
              LoadingIcon(h, { size: 14 }).class("shrink-0 text-cy"),
              h.span.attr("title", text).class("min-w-0 truncate").children(text),
              Button(h, { props: { disabled }, onPress: onStop })
                .class("ml-auto shrink-0", buttonClass("secondary", "xs"))
                .children(tr("common.stop")),
            ),
        ),
    );
};
