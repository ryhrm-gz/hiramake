import { Schema } from "effect";
import { UiSchema } from "effect/ui";
import { Html } from "effect/ui/html";
import { AppLocale } from "../../services/AppLanguage";
import { TurnSummaryItem } from "../../state/Timeline";
import { clockTime } from "../kit/lib/clockTime";
import { messageFooterClass } from "./lib/styles";
import { ForwardedReply } from "./lib/forwarding";
import { CopyMessageButton } from "./CopyMessageButton";
import { ForwardMenu } from "./ForwardMenu";
import { TurnFigures } from "./TurnFigures";

const MessageFooterMessage = UiSchema.TaggedEnum({
  PickedTarget: { to: Schema.NullOr(Schema.String) },
});

export const MessageFooterEvents = UiSchema.TaggedEnum({
  Forwarded: ForwardedReply.fields,
});

/**
 * What the pointer on a reply shows below it. Its room is always kept, so that nothing moves, and it is out of what is
 * selected in the timeline.
 *
 * ```
 * div message-footer
 * ├─ CopyMessageButton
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
    /** That is the thread of a project's lead. */
    ofLead: Schema.optional(Schema.Boolean),
    /** The turn that the message ended. */
    summary: Schema.optional(TurnSummaryItem),
  }),
  model: Schema.Null,
  message: MessageFooterMessage,
  events: MessageFooterEvents,
  reads: { lang: { provider: AppLocale, optional: true } },
}).make({
  init: () => null,
  update: {
    PickedTarget: ($, { to }) => {
      const { threadId, text } = $.props;
      return threadId === undefined ? $.model : $.emit(MessageFooterEvents.Forwarded({ from: threadId, to, text }));
    },
  },
  view: (h) => {
    const lang = h.reads.lang;
    const { at, threadId, ofLead, summary } = h.props;
    return h.div
      .attr("data-testid", "message-footer")
      .class("-ml-1.75", messageFooterClass)
      .children(
        h.span
          .class("inline-flex -mr-1.5")
          .children(CopyMessageButton(h, { key: "copy", props: { text: h.props.text } })),
        threadId !== undefined &&
          ForwardMenu(h, {
            key: "forward",
            props: { from: threadId, ofLead },
            onEmit: { Picked: ({ to }) => MessageFooterMessage.PickedTarget({ to }) },
          }),
        h.time.attr("datetime", at).children(clockTime(new Date(at), lang)),
        summary !== undefined && TurnFigures(h, summary, lang),
      );
  },
});
