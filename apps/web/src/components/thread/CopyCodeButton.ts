import { Schema } from "effect";
import { Command, Subscription, UiSchema } from "effect/ui";
import { Html } from "effect/ui/html";
import { Button } from "effect/ui/kit";
import { AppLocale, t } from "../../services/AppLanguage";
import { CopyText, ShowToast } from "../../services/Commands";
import { UNQUOTED } from "../comment/lib/commentable";
import { defineIcon } from "../icon/Icon";
import { smallIconButtonClass } from "../kit/lib/styles";
import { withTip } from "../kit/Tip";
import { afterCopied } from "./lib/copied";
import { shownOnCodeHoverClass } from "./lib/styles";
import checkSvg from "@hiramake/design/icons/check.svg" with { type: "text" };
import copySvg from "@hiramake/design/icons/copy.svg" with { type: "text" };

const CheckIcon = defineIcon(checkSvg, { size: 14 });
const CopyIcon = defineIcon(copySvg, { size: 14 });

export const CopyCodeButtonMessage = UiSchema.TaggedEnum({
  ClickedCopy: {},
  SucceededCopy: {},
  FailedCopy: { message: Schema.String },
  FinishedCopied: {},
});

/**
 * The button on a block of code (`group/code`) that copies it. It is there while the pointer is on the block, and a check
 * for a moment once it has copied, as one of several blocks says so better than a toast.
 *
 * ```
 * span
 * ├─ button
 * └─ span copied (for screen readers)
 * ```
 */
export const CopyCodeButton = Html.component({
  name: "CopyCodeButton",
  props: Schema.Struct({ code: Schema.String }),
  /** How often the code was copied while the button has said so, which each time does for as long; 0 once it no longer does. */
  model: Schema.Struct({ copied: Schema.Int }),
  message: CopyCodeButtonMessage,
  reads: { lang: { provider: AppLocale, optional: true } },
}).make({
  init: () => ({ copied: 0 }),
  subscriptions: ({ model }) => [
    model.copied > 0 &&
      Subscription.make("copied", model.copied, () => afterCopied(CopyCodeButtonMessage.FinishedCopied())),
  ],
  update: {
    ClickedCopy: ($) =>
      $.run(
        CopyText.make({ text: $.props.code }).pipe(
          Command.match({
            onSuccess: () => CopyCodeButtonMessage.SucceededCopy(),
            onFailure: ({ message }) => CopyCodeButtonMessage.FailedCopy({ message }),
          }),
        ),
      ),
    SucceededCopy: ($) => $.evolve({ copied: $.model.copied + 1 }),
    FailedCopy: ($, { message }) => $.evolve({ copied: 0 }).run(ShowToast.make({ id: "copied-code", title: message })),
    FinishedCopied: ($) => $.evolve({ copied: 0 }),
  },
  view: (h, model) => {
    const copied = model.copied > 0;
    const tr = t(h.reads.lang);
    const label = tr("thread.copyCode");
    return (
      h.span
        .attr(UNQUOTED, "")
        // Its tip is not to look as the code around it.
        .class("inline-flex select-none font-sans whitespace-normal", !copied && shownOnCodeHoverClass)
        .children(
          withTip(h, {
            key: "copy-code",
            label,
            side: "top",
            trigger: Button(h, { onPress: CopyCodeButtonMessage.ClickedCopy() })
              .attr("aria-label", label)
              .class(smallIconButtonClass)
              .children(copied ? CheckIcon(h).class("text-gr") : CopyIcon(h)),
          }),
          h.span
            .attr("role", "status")
            .class("sr-only")
            .children(copied && tr("thread.copied")),
        )
    );
  },
});
