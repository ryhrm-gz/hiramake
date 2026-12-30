import { CommentFormAction } from "@hiramake/protocol/window";
import { Schema } from "effect";
import { Mount, UiSchema } from "effect/ui";
import { Html } from "effect/ui/html";
import { Button } from "effect/ui/kit";
import { AppLocale, t } from "../../services/AppLanguage";
import { PassageComment } from "../../services/PassageComments";
import { defineIcon } from "../icon/Icon";
import messageSvg from "@hiramake/design/icons/message.svg" with { type: "text" };
import { floatingButtonClass } from "../kit/lib/styles";
import { ShowCommentForm } from "./lib/ShowCommentForm";

const CommentIcon = defineIcon(messageSvg, { size: 14 });

const LinesCommentMessage = UiSchema.TaggedEnum({
  ClickedComment: {},
  /** In the form, which the app draws. */
  Acted: { action: CommentFormAction },
});

export const LinesCommentEvents = UiSchema.TaggedEnum({
  Commented: PassageComment.fields,
});

/**
 * A button over the end of a pane with code, to comment on the lines that are picked there. It opens the same form as
 * `SelectionComment`, which is for text that is selected. It stands in the pane's corner, as the lines may be scrolled
 * out of view.
 *
 * ```
 * div corner
 * ├─ button 12–14 行目にコメント
 * └─ div (while the form is open)  ShowCommentForm
 * ```
 */
export const LinesComment = Html.component({
  name: "LinesComment",
  props: Schema.Struct({
    from: Schema.Int,
    to: Schema.Int,
    /** The lines, as a message quotes them (`passageOfLines`). */
    passage: Schema.String,
    /** The tab whose composer gets the comment. */
    composer: Schema.String,
  }),
  model: Schema.Struct({ open: Schema.Boolean }),
  message: LinesCommentMessage,
  events: LinesCommentEvents,
  reads: { lang: { provider: AppLocale, optional: true } },
}).make({
  init: () => ({ open: false }),
  update: {
    ClickedComment: ($) => $.evolve({ open: true }),
    Acted: ($, { action }) => {
      // A second press may come before the app has heard of the first.
      if (!$.model.open) return $.model;
      const closed = $.evolve({ open: false });
      if (action._tag === "Closed") return closed;
      const { comment, send } = action;
      return closed.emit(LinesCommentEvents.Commented({ passage: $.props.passage, comment, send }));
    },
  },
  view: (h, { open }) => {
    const { from, to, passage, composer } = h.props;
    const tr = t(h.reads.lang);
    return h.div.class("absolute right-3 bottom-3 z-10").children(
      Button(h, { onPress: LinesCommentMessage.ClickedComment() })
        .attrs({ "aria-haspopup": "dialog", "aria-expanded": open ? "true" : "false" })
        .class(floatingButtonClass)
        .children(
          CommentIcon(h),
          from === to ? tr("comment.onLine", { line: from }) : tr("comment.onLines", { from, to }),
        ),
      open &&
        h.div
          .class("absolute inset-0 pointer-events-none")
          .onMount(
            ShowCommentForm({ id: h.id("form"), passage, composer }).pipe(
              Mount.map((action) => LinesCommentMessage.Acted({ action })),
            ),
          ),
    );
  },
});
