import { Schema } from "effect";
import { Command, Mount, Subscription, UiSchema } from "effect/ui";
import { Html } from "effect/ui/html";
import type { Language } from "@hiramake/i18n";
import { AppLocale, t } from "../../services/AppLanguage";
import { CopyText, ShowToast } from "../../services/Commands";
import { defineIcon } from "../icon/Icon";
import { tipClass } from "../kit/lib/styles";
import { afterCopied } from "./lib/copied";
import { type CodeAction, FollowCode } from "./lib/FollowCode";
import checkSvg from "@hiramake/design/icons/check.svg" with { type: "text" };
import copySvg from "@hiramake/design/icons/copy.svg" with { type: "text" };

const CheckIcon = defineIcon(checkSvg, { size: 12 });
const CopyIcon = defineIcon(copySvg, { size: 12 });

export const CodeCopyTipMessage = UiSchema.TaggedEnum({
  PointedAtCode: {},
  LeftCode: {},
  PressedCode: { code: Schema.String },
  SucceededCopy: { place: Schema.Int },
  FailedCopy: { place: Schema.Int, message: Schema.String },
  FinishedCopied: {},
});

const messageOf = (action: CodeAction) => {
  switch (action._tag) {
    case "Pointed":
      return CodeCopyTipMessage.PointedAtCode();
    case "Left":
      return CodeCopyTipMessage.LeftCode();
    case "Pressed":
      return CodeCopyTipMessage.PressedCode({ code: action.code });
  }
};

/**
 * Copies the code in the lines of the replies in the element it is in, on a press: a tip over the code says that it can
 * be copied, and for a moment that it was. There is one for all of a timeline (`FollowCode`).
 *
 * ```
 * div anchor  FollowCode
 * └─ CodeTip (while the pointer is on code, or some was just copied)
 * ```
 */
export const CodeCopyTip = Html.component({
  name: "CodeCopyTip",
  model: Schema.Struct({
    shown: Schema.Literals(["nothing", "offer", "copied"]),
    /** Counts where the tip has been put, as what was copied is to be told of only there. */
    place: Schema.Int,
  }),
  message: CodeCopyTipMessage,
  reads: { lang: { provider: AppLocale, optional: true } },
}).make({
  init: () => ({ shown: "nothing", place: 0 }),
  subscriptions: ({ model }) => [
    model.shown === "copied" &&
      Subscription.make("copied", model.place, () => afterCopied(CodeCopyTipMessage.FinishedCopied())),
  ],
  update: {
    PointedAtCode: ($) => $.evolve({ shown: "offer", place: $.model.place + 1 }),
    // What was copied is still said then.
    LeftCode: ($) => ($.model.shown === "offer" ? $.evolve({ shown: "nothing" }) : $.model),
    PressedCode: ($, { code }) => {
      const place = $.model.place + 1;
      return $.evolve({ place }).run(
        CopyText.make({ text: code }).pipe(
          Command.match({
            onSuccess: () => CodeCopyTipMessage.SucceededCopy({ place }),
            onFailure: ({ message }) => CodeCopyTipMessage.FailedCopy({ place, message }),
          }),
        ),
      );
    },
    SucceededCopy: ($, { place }) => (place === $.model.place ? $.evolve({ shown: "copied" }) : $.model),
    FailedCopy: ($, { place, message }) =>
      $.evolve({ shown: place === $.model.place ? "nothing" : $.model.shown }).run(
        ShowToast.make({ id: "copied-code", title: message }),
      ),
    FinishedCopied: ($) => $.evolve({ shown: "nothing" }),
  },
  view: (h, { shown }) =>
    h.div
      .attr("role", "status")
      .class("group/code-tip fixed z-10 w-0 pointer-events-none")
      .onMount(FollowCode({ shown: shown !== "nothing" }).pipe(Mount.map(messageOf)))
      .children(shown !== "nothing" && CodeTip(h, shown === "copied", h.reads.lang)),
});

/** `div`: the tip, above the middle of the code as far as there is room at its sides. */
const CodeTip = <M>(h: Html.H<M>, copied: boolean, language?: Language) =>
  h.div
    // What is only offered is for the eye: a screen reader is told of what was copied.
    .attr("aria-hidden", copied ? undefined : "true")
    .class(
      "absolute left-0 w-max flex items-center gap-1.25 transition-opacity duration-150 motion-reduce:transition-none starting:opacity-0",
      "translate-x-[clamp(8px-var(--before),-50%,var(--after)-100%-8px)]",
      "group-not-data-below/code-tip:bottom-full group-not-data-below/code-tip:mb-1.5 group-data-below/code-tip:top-full group-data-below/code-tip:mt-1.5",
      tipClass,
    )
    .children(
      copied ? CheckIcon(h).class("text-gr") : CopyIcon(h),
      t(language)(copied ? "thread.copied" : "common.copy"),
    );
