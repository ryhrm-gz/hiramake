import { Schema } from "effect";
import { Command, UiSchema } from "effect/ui";
import { Html } from "effect/ui/html";
import { Button } from "effect/ui/kit";
import { QueuedMessage, shortenModelMentions } from "@hiramake/protocol";
import { RemoveQueuedMessage, SendQueuedMessage } from "../../services/Commands";
import { GIT_OPERATION_LABELS } from "../git/lib/gitOperations";
import { defineIcon } from "../icon/Icon";
import { CloseIcon } from "../icon/glyphs";
import { iconButtonClass } from "../kit/lib/styles";
import { withTip } from "../kit/Tip";
import { arrivingCardClass } from "./lib/styles";
import arrowUpSvg from "../icon/svg/arrow-up.svg" with { type: "text" };
import clockSvg from "../icon/svg/clock.svg" with { type: "text" };
import clockPauseSvg from "../icon/svg/clock-pause.svg" with { type: "text" };

const SendIcon = defineIcon(arrowUpSvg, { size: 14 });
const WaitingIcon = defineIcon(clockSvg, { size: 14 });
const HeldIcon = defineIcon(clockPauseSvg, { size: 14 });

const QueuedMessagesMessage = UiSchema.TaggedEnum({
  ClickedSend: { messageId: Schema.String },
  ClickedRemove: { messageId: Schema.String },
  SucceededChange: {},
  FailedChange: { message: Schema.String },
});
type QueuedMessagesMessage = typeof QueuedMessagesMessage.Type;

export const QueuedMessagesEvents = UiSchema.TaggedEnum({
  Failed: { message: Schema.String },
  ClearedError: {},
});

type H = Html.H<QueuedMessagesMessage>;

const settled = Command.match({
  onSuccess: () => QueuedMessagesMessage.SucceededChange(),
  onFailure: (err: { readonly message: string }) => QueuedMessagesMessage.FailedChange({ message: err.message }),
});

/**
 * What the user sent for after the running turn, the next one first. Each can be sent now or taken out.
 *
 * ```
 * ul queue
 * └─ QueuedRow (one per message)
 * ```
 */
export const QueuedMessagesNoDeps = Html.component({
  name: "QueuedMessages",
  props: Schema.Struct({
    threadId: Schema.String,
    messages: Schema.Array(QueuedMessage),
    /** A turn runs. Without one the messages stay: the last turn did not complete. */
    running: Schema.Boolean,
    connected: Schema.Boolean,
  }),
  model: Schema.Null,
  message: QueuedMessagesMessage,
  events: QueuedMessagesEvents,
}).make({
  init: () => null,
  update: {
    ClickedSend: ($, { messageId }) =>
      $.emit(QueuedMessagesEvents.ClearedError()).run(
        SendQueuedMessage.make({ threadId: $.props.threadId, messageId }).pipe(settled),
      ),
    ClickedRemove: ($, { messageId }) =>
      $.emit(QueuedMessagesEvents.ClearedError()).run(
        RemoveQueuedMessage.make({ threadId: $.props.threadId, messageId }).pipe(settled),
      ),
    SucceededChange: ($) => $.model,
    FailedChange: ($, { message }) => $.emit(QueuedMessagesEvents.Failed({ message })),
  },
  view: (h) => {
    const { messages, running, connected } = h.props;
    const disabled = !connected || h.isRunning(SendQueuedMessage) || h.isRunning(RemoveQueuedMessage);
    return h.ul
      .attr("aria-label", "キュー")
      .class("max-h-40 overflow-y-auto p-1 rounded-2xl border border-ui bg-bg-2", arrivingCardClass)
      .children(messages.map((message) => QueuedRow(h, message, { running, disabled })));
  },
});

/** `li`: whether it waits for the turn or for the user, what it says, and its two buttons. */
const QueuedRow = (
  h: H,
  { messageId, text, attachments, gitAction, fromThread }: QueuedMessage,
  { running, disabled }: { readonly running: boolean; readonly disabled: boolean },
) => {
  const state = running ? "応答の完了後に送信" : "保留中（前回の応答が完了しなかったため）";
  const files = attachments.map(({ name }) => name).join(", ");
  return h.li
    .key(messageId)
    .class("flex items-center gap-2 h-8 pl-2.5 pr-1 text-sm")
    .children(
      h.span
        .attr("title", state)
        .class("shrink-0 inline-flex text-tx-2")
        .children((running ? WaitingIcon : HeldIcon)(h), h.span.class("sr-only").children(state)),
      h.span
        .class("min-w-0 truncate")
        .children(gitAction !== undefined ? GIT_OPERATION_LABELS[gitAction] : text === "" ? files : shortenModelMentions(text)),
      fromThread !== undefined &&
        h.span.class("shrink-0 text-2xs text-tx-2").children("別のスレッドのエージェントから"),
      text !== "" &&
        attachments.length > 0 &&
        h.span.attr("title", files).class("shrink-0 text-2xs text-tx-2").children(`添付 ${attachments.length} 件`),
      h.span.class("ml-auto shrink-0 inline-flex").children(
        withTip(h, {
          key: `send:${messageId}`,
          label: running ? "追加指示として今すぐ送る" : "送信",
          side: "top",
          trigger: Button(h, { props: { disabled }, onPress: QueuedMessagesMessage.ClickedSend({ messageId }) })
            .attr("aria-label", running ? "追加指示として今すぐ送る" : "送信")
            .class(iconButtonClass())
            .children(SendIcon(h)),
        }),
        withTip(h, {
          key: `remove:${messageId}`,
          label: "キューから削除",
          side: "top",
          trigger: Button(h, { props: { disabled }, onPress: QueuedMessagesMessage.ClickedRemove({ messageId }) })
            .attr("aria-label", "キューから削除")
            .class(iconButtonClass())
            .children(CloseIcon(h)),
        }),
      ),
    );
};
