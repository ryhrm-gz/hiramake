import { Schema } from "effect";
import { Command, Subscription, UiSchema } from "effect/ui";
import { Html } from "effect/ui/html";
import { Button } from "effect/ui/kit";
import { AppLocale, t } from "../../services/AppLanguage";
import { CopyText, ShowToast } from "../../services/Commands";
import { defineIcon } from "../icon/Icon";
import { iconButtonClass } from "../kit/lib/styles";
import { withTip } from "../kit/Tip";
import { afterCopied } from "./lib/copied";
import checkSvg from "@hiramake/design/icons/check.svg" with { type: "text" };
import copySvg from "@hiramake/design/icons/copy.svg" with { type: "text" };

const CheckIcon = defineIcon(checkSvg, { size: 14 });
const CopyIcon = defineIcon(copySvg, { size: 14 });

export const CopyMessageButtonMessage = UiSchema.TaggedEnum({
  ClickedCopy: {},
  SucceededCopy: {},
  FailedCopy: { message: Schema.String },
  FinishedCopied: {},
});

/**
 * The button below a message that copies it as it was written. It is a check for a moment once it has, and a toast only
 * tells of a failure.
 *
 * ```
 * span
 * ├─ button
 * └─ span copied (for screen readers)
 * ```
 */
export const CopyMessageButton = Html.component({
  name: "CopyMessageButton",
  props: Schema.Struct({ text: Schema.String }),
  /** How often the message was copied while the button has said so, which each time does for as long; 0 once it no longer does. */
  model: Schema.Struct({ copied: Schema.Int }),
  message: CopyMessageButtonMessage,
  reads: { lang: { provider: AppLocale, optional: true } },
}).make({
  init: () => ({ copied: 0 }),
  subscriptions: ({ model }) => [
    model.copied > 0 &&
      Subscription.make("copied", model.copied, () => afterCopied(CopyMessageButtonMessage.FinishedCopied())),
  ],
  update: {
    ClickedCopy: ($) =>
      $.run(
        CopyText.make({ text: $.props.text }).pipe(
          Command.match({
            onSuccess: () => CopyMessageButtonMessage.SucceededCopy(),
            onFailure: ({ message }) => CopyMessageButtonMessage.FailedCopy({ message }),
          }),
        ),
      ),
    SucceededCopy: ($) => $.evolve({ copied: $.model.copied + 1 }),
    FailedCopy: ($, { message }) =>
      $.evolve({ copied: 0 }).run(ShowToast.make({ id: "copied-message", title: message })),
    FinishedCopied: ($) => $.evolve({ copied: 0 }),
  },
  view: (h, model) => {
    const copied = model.copied > 0;
    const tr = t(h.reads.lang);
    const label = tr("thread.copyMessage");
    return h.span.class("relative inline-flex").children(
      withTip(h, {
        key: "copy-message",
        label,
        // The app draws the composer over the page, right below the last message.
        side: "top",
        trigger: Button(h, { onPress: CopyMessageButtonMessage.ClickedCopy() })
          .attr("aria-label", label)
          .class(iconButtonClass(), "shrink-0")
          .children(copied ? CheckIcon(h).class("text-gr") : CopyIcon(h)),
      }),
      h.span
        .attr("role", "status")
        .class("sr-only")
        .children(copied && tr("thread.copied")),
    );
  },
});
