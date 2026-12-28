import { CommentFormAction } from "@hiramake/protocol/window";
import { Schema } from "effect";
import { Mount, UiSchema } from "effect/ui";
import { Html } from "effect/ui/html";
import { Button } from "effect/ui/kit";
import { defineIcon } from "../icon/Icon";
import { floatingButtonClass } from "../kit/lib/styles";
import { AppLocale, t } from "../../services/AppLanguage";
import { PassageComment } from "../../services/PassageComments";
import { FollowSelection } from "./lib/FollowSelection";
import { ShowCommentForm } from "./lib/ShowCommentForm";
import messageSvg from "../icon/svg/message.svg" with { type: "text" };

const CommentIcon = defineIcon(messageSvg, { size: 14 });

export const SelectionCommentMessage = UiSchema.TaggedEnum({
  SelectedPassage: { passage: Schema.NullOr(Schema.String) },
  ClickedComment: {},
  /** In the form, which the app draws. */
  Acted: { action: CommentFormAction },
});

export const SelectionCommentEvents = UiSchema.TaggedEnum({
  Commented: PassageComment.fields,
});

/**
 * A button at the end of what is selected in `area`, which opens a form to comment on it. The app draws the form
 * (`CommentPopover.swift`) and has the comment until it is submitted.
 *
 * ```
 * div anchor  FollowSelection
 * ├─ button コメント (while something is selected)
 * └─ div (while the form is open)  ShowCommentForm
 * ```
 */
export const SelectionComment = Html.component({
  name: "SelectionComment",
  props: Schema.Struct({
    /** The id of the element that has what can be commented on (`COMMENTABLE`). The button stays inside it. */
    area: Schema.String,
    /** The tab whose composer gets the comment. */
    composer: Schema.String,
  }),
  model: Schema.Struct({
    /** What is selected, or was when the form was opened. */
    passage: Schema.String,
    shown: Schema.Literals(["nothing", "button", "form"]),
  }),
  message: SelectionCommentMessage,
  events: SelectionCommentEvents,
  reads: { lang: { provider: AppLocale, optional: true } },
}).make({
  init: () => ({ passage: "", shown: "nothing" }),
  update: {
    SelectedPassage: ($, { passage }) => {
      if ($.model.shown === "form") return $.model;
      return passage === null ? $.evolve({ shown: "nothing" }) : $.evolve({ passage, shown: "button" });
    },
    ClickedComment: ($) => $.evolve({ shown: "form" }),
    Acted: ($, { action }) => {
      const { passage, shown } = $.model;
      // A second press may come before the app has heard of the first.
      if (shown !== "form") return $.model;
      const closed = $.evolve({ shown: "nothing" });
      if (action._tag === "Closed") return closed;
      const { comment, send } = action;
      return closed.emit(SelectionCommentEvents.Commented({ passage, comment, send }));
    },
  },
  view: (h, { passage, shown }) =>
    h.div
      .class("group/anchor fixed z-10 w-0")
      .onMount(
        FollowSelection({ area: h.props.area, open: shown === "form" }).pipe(
          Mount.map((passage) => SelectionCommentMessage.SelectedPassage({ passage })),
        ),
      )
      .children(
        shown === "button" &&
          Button(h, { onPress: SelectionCommentMessage.ClickedComment() })
            .attr("aria-haspopup", "dialog")
            .class(
              "absolute left-0 translate-x-[min(0px,calc(var(--room)-100%-8px))] group-not-data-above/anchor:top-full group-not-data-above/anchor:mt-1.5 group-data-above/anchor:bottom-full group-data-above/anchor:mb-1.5",
              floatingButtonClass,
            )
            .children(CommentIcon(h), t(h.reads.lang)("comment.button")),
        shown === "form" &&
          h.div
            .class("absolute inset-0")
            .onMount(
              ShowCommentForm({ id: h.id("form"), passage, composer: h.props.composer }).pipe(
                Mount.map((action) => SelectionCommentMessage.Acted({ action })),
              ),
            ),
      ),
});
