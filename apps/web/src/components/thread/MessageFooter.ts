import { Schema } from "effect";
import { Command, UiSchema } from "effect/ui";
import { Html } from "effect/ui/html";
import { Button } from "effect/ui/kit";
import { CopyText, ShowToast } from "../../services/Commands";
import { TurnSummaryItem } from "../../state/Timeline";
import { defineIcon } from "../icon/Icon";
import { clockTime } from "../kit/lib/clockTime";
import { iconButtonClass } from "../kit/lib/styles";
import { withTip } from "../kit/Tip";
import { shownOnEntryHoverClass } from "./lib/styles";
import { ForwardedReply } from "./lib/forwarding";
import { ForwardMenu } from "./ForwardMenu";
import { TurnFigures } from "./TurnFigures";
import copySvg from "../icon/svg/copy.svg" with { type: "text" };

const CopyIcon = defineIcon(copySvg, { size: 14 });

const MessageFooterMessage = UiSchema.TaggedEnum({
  ClickedCopy: {},
  SucceededCopy: {},
  FailedCopy: { message: Schema.String },
  PickedTarget: { to: Schema.NullOr(Schema.String) },
});
type MessageFooterMessage = typeof MessageFooterMessage.Type;

export const MessageFooterEvents = UiSchema.TaggedEnum({
  Forwarded: ForwardedReply.fields,
});

/**
 * What the pointer on a reply shows below it. Its room is always kept, so that nothing moves, and it is out of what is
 * selected in the timeline.
 *
 * ```
 * div message-footer
 * ├─ CopyButton
 * ├─ ForwardMenu
 * ├─ time
 * └─ TurnFigures (below the last reply of a turn that completed)
 * ```
 */
export const MessageFooter = Html.component({
  name: "MessageFooter",
  props: Schema.Struct({
    /** The message as it was written, in Markdown. */
    text: Schema.String,
    at: Schema.String,
    /** The thread it is in. Without one, the message can't be forwarded. */
    threadId: Schema.optional(Schema.String),
    /** The turn that the message ended. */
    summary: Schema.optional(TurnSummaryItem),
  }),
  model: Schema.Null,
  message: MessageFooterMessage,
  events: MessageFooterEvents,
}).make({
  init: () => null,
  update: {
    ClickedCopy: ($) =>
      $.run(
        CopyText.make({ text: $.props.text }).pipe(
          Command.match({
            onSuccess: () => MessageFooterMessage.SucceededCopy(),
            onFailure: ({ message }) => MessageFooterMessage.FailedCopy({ message }),
          }),
        ),
      ),
    SucceededCopy: ($) => $.run(ShowToast.make({ id: "copied-message", title: "メッセージをコピーしました" })),
    FailedCopy: ($, { message }) => $.run(ShowToast.make({ id: "copied-message", title: message })),
    PickedTarget: ($, { to }) => {
      const { threadId, text } = $.props;
      return threadId === undefined ? $.model : $.emit(MessageFooterEvents.Forwarded({ from: threadId, to, text }));
    },
  },
  view: (h) => {
    const { at, threadId, summary } = h.props;
    return h.div
      .attr("data-testid", "message-footer")
      .class("flex items-center gap-2.5 -ml-1.75 -mb-2 text-xs text-tx-2 tabular-nums select-none", shownOnEntryHoverClass)
      .children(
        CopyButton(h),
        threadId !== undefined &&
          ForwardMenu(h, {
            key: "forward",
            props: { from: threadId },
            onEmit: { Picked: ({ to }) => MessageFooterMessage.PickedTarget({ to }) },
          }),
        h.time.attr("datetime", at).children(clockTime(new Date(at))),
        summary !== undefined && TurnFigures(h, summary),
      );
  },
});

const CopyButton = (h: Html.H<MessageFooterMessage>) =>
  withTip(h, {
    key: "copy-message",
    label: "メッセージをコピー",
    // The app draws the composer over the page, right below the last reply.
    side: "top",
    trigger: Button(h, { onPress: MessageFooterMessage.ClickedCopy() })
      .attr("aria-label", "メッセージをコピー")
      .class(iconButtonClass(), "shrink-0 -mr-1.5")
      .children(CopyIcon(h)),
  });
