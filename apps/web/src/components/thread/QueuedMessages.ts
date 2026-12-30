import { Schema } from "effect";
import { Command, UiSchema } from "effect/ui";
import { Html } from "effect/ui/html";
import { Button } from "effect/ui/kit";
import { type Language } from "@hiramake/i18n";
import { QueuedMessage, shortenMentions } from "@hiramake/protocol";
import { AppLocale, t } from "../../services/AppLanguage";
import { RemoveQueuedMessage, SendQueuedMessage } from "../../services/Commands";
import { gitOperationLabel } from "../git/lib/gitOperations";
import { defineIcon } from "../icon/Icon";
import { CloseIcon } from "../icon/glyphs";
import { iconButtonClass } from "../kit/lib/styles";
import { withTip } from "../kit/Tip";
import { CARD } from "./lib/MoveCards";
import arrowUpSvg from "@hiramake/design/icons/arrow-up.svg" with { type: "text" };
import clockSvg from "@hiramake/design/icons/clock.svg" with { type: "text" };
import clockPauseSvg from "@hiramake/design/icons/clock-pause.svg" with { type: "text" };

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
  reads: { lang: { provider: AppLocale, optional: true } },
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
    const lang = h.reads.lang;
    const { messages, running, connected } = h.props;
    const disabled = !connected || h.isRunning(SendQueuedMessage) || h.isRunning(RemoveQueuedMessage);
    return h.ul
      .attr("aria-label", t(lang)("queue.label"))
      .class("max-h-40 overflow-y-auto p-1 rounded-2xl border border-ui bg-bg-2")
      .children(messages.map((message) => QueuedRow(h, message, { running, disabled, language: lang })));
  },
});

/** `li`: whether it waits for the turn or for the user, what it says, and its two buttons. */
const QueuedRow = (
  h: H,
  { messageId, text, attachments, gitAction, fromThread, fromApp }: QueuedMessage,
  {
    running,
    disabled,
    language,
  }: { readonly running: boolean; readonly disabled: boolean; readonly language?: Language | undefined },
) => {
  const tr = t(language);
  const state = running ? tr("queue.stateRunning") : tr("queue.statePaused");
  const files = attachments.map(({ name }) => name).join(", ");
  const sendLabel = running ? tr("queue.steerNow") : tr("common.send");
  const removeLabel = tr("queue.remove");
  return h.li
    .key(messageId)
    .attr(CARD, "")
    .class("flex items-center gap-2 h-8 pl-2.5 pr-1 text-sm")
    .children(
      h.span
        .attr("title", state)
        .class("shrink-0 inline-flex text-tx-2")
        .children((running ? WaitingIcon : HeldIcon)(h), h.span.class("sr-only").children(state)),
      h.span
        .class("min-w-0 truncate")
        .children(
          gitAction !== undefined
            ? gitOperationLabel(gitAction, language)
            : text === ""
              ? files
              : shortenMentions(text, { thread: tr("common.thread"), terminal: tr("common.toolTerminal") }),
        ),
      fromThread !== undefined && h.span.class("shrink-0 text-2xs text-tx-2").children(tr("queue.fromOtherAgent")),
      fromApp !== undefined &&
        h.span.class("shrink-0 text-2xs text-tx-2").children(tr("thread.fromApp", { app: fromApp })),
      text !== "" &&
        attachments.length > 0 &&
        h.span
          .attr("title", files)
          .class("shrink-0 text-2xs text-tx-2")
          .children(tr("queue.attachmentsCount", { count: attachments.length })),
      h.span.class("ml-auto shrink-0 inline-flex").children(
        withTip(h, {
          key: `send:${messageId}`,
          label: sendLabel,
          side: "top",
          trigger: Button(h, { props: { disabled }, onPress: QueuedMessagesMessage.ClickedSend({ messageId }) })
            .attr("aria-label", sendLabel)
            .class(iconButtonClass())
            .children(SendIcon(h)),
        }),
        withTip(h, {
          key: `remove:${messageId}`,
          label: removeLabel,
          side: "top",
          trigger: Button(h, { props: { disabled }, onPress: QueuedMessagesMessage.ClickedRemove({ messageId }) })
            .attr("aria-label", removeLabel)
            .class(iconButtonClass())
            .children(CloseIcon(h)),
        }),
      ),
    );
};
