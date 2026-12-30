import { Schema } from "effect";
import { Command, UiSchema } from "effect/ui";
import { Html } from "effect/ui/html";
import { Button } from "effect/ui/kit";
import { AppLocale, t } from "../../services/AppLanguage";
import { CopyText, ShowToast } from "../../services/Commands";
import { defineIcon } from "../icon/Icon";
import { iconButtonClass } from "../kit/lib/styles";
import { withTip } from "../kit/Tip";
import copySvg from "@hiramake/design/icons/copy.svg" with { type: "text" };

const CopyIcon = defineIcon(copySvg, { size: 14 });

const CopyMessageButtonMessage = UiSchema.TaggedEnum({
  ClickedCopy: {},
  SucceededCopy: {},
  FailedCopy: { message: Schema.String },
});

/** The button below a message that copies it as it was written, and tells whether it did. */
export const CopyMessageButton = Html.component({
  name: "CopyMessageButton",
  props: Schema.Struct({ text: Schema.String }),
  model: Schema.Null,
  message: CopyMessageButtonMessage,
  reads: { lang: { provider: AppLocale, optional: true } },
}).make({
  init: () => null,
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
    SucceededCopy: ($) => $.run(ShowToast.make({ id: "copied-message", title: t()("thread.copiedMessage") })),
    FailedCopy: ($, { message }) => $.run(ShowToast.make({ id: "copied-message", title: message })),
  },
  view: (h) => {
    const label = t(h.reads.lang)("thread.copyMessage");
    return withTip(h, {
      key: "copy-message",
      label,
      // The app draws the composer over the page, right below the last message.
      side: "top",
      trigger: Button(h, { onPress: CopyMessageButtonMessage.ClickedCopy() })
        .attr("aria-label", label)
        .class(iconButtonClass(), "shrink-0")
        .children(CopyIcon(h)),
    });
  },
});
