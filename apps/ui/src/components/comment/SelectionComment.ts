import { Schema } from "effect";
import { Mount, UiSchema } from "effect/ui";
import { Html, HtmlKeyboard } from "effect/ui/html";
import { Button, Popover } from "effect/ui/kit";
import { defineIcon } from "../icon/Icon";
import { buttonClass, floatingButtonClass, inputClass, popupMotionClass } from "../kit/lib/styles";
import { PassageComment } from "../../services/PassageComments";
import { quoteClass } from "../thread/lib/styles";
import { FollowSelection } from "./lib/FollowSelection";
import messageSvg from "@tabler/icons/outline/message.svg" with { type: "text" };

const CommentIcon = defineIcon(messageSvg, { size: 14 });

export const SelectionCommentMessage = UiSchema.TaggedEnum({
  SelectedPassage: { passage: Schema.NullOr(Schema.String) },
  RequestedOpen: {},
  RequestedClose: {},
  /** Something else was clicked, or has the focus now. */
  LeftComment: {},
  UpdatedComment: { comment: Schema.String },
  ClickedAdd: {},
  ClickedSend: {},
});
type SelectionCommentMessage = typeof SelectionCommentMessage.Type;

export const SelectionCommentEvents = UiSchema.TaggedEnum({
  Commented: PassageComment.fields,
});

type H = Html.H<SelectionCommentMessage>;

/**
 * A button at the end of what is selected in `area`, which opens a text box to comment on it.
 *
 * ```
 * div
 * ├─ div anchor  FollowSelection
 * │  └─ button コメント (while something is selected)
 * └─ div portal (while open)
 *    └─ div positioner
 *       └─ div popup
 *          ├─ blockquote
 *          ├─ CommentInput
 *          └─ CommentButtons
 * ```
 */
export const SelectionComment = Html.component({
  name: "SelectionComment",
  props: Schema.Struct({
    /** The id of the element that has what can be commented on (`COMMENTABLE`). The popup stays inside it. */
    area: Schema.String,
  }),
  model: Schema.Struct({
    /** What is selected. It stays while the popup closes. */
    passage: Schema.String,
    shown: Schema.Literals(["nothing", "button", "form"]),
    comment: Schema.String,
  }),
  message: SelectionCommentMessage,
  events: SelectionCommentEvents,
}).make({
  init: () => ({ passage: "", shown: "nothing", comment: "" }),
  update: {
    SelectedPassage: ($, { passage }) => {
      if ($.model.shown === "form") return $.model;
      return passage === null ? $.evolve({ shown: "nothing" }) : $.evolve({ passage, shown: "button" });
    },
    RequestedOpen: ($) => $.evolve({ shown: "form", comment: "" }),
    RequestedClose: ($) => $.evolve({ shown: "nothing" }),
    LeftComment: ($) => ($.model.comment.trim() === "" ? $.evolve({ shown: "nothing" }) : $.model),
    UpdatedComment: ($, { comment }) => $.evolve({ comment }),
    ClickedAdd: ($) => {
      const { passage, comment } = $.model;
      return $.evolve({ shown: "nothing" }).emit(SelectionCommentEvents.Commented({ passage, comment, send: false }));
    },
    ClickedSend: ($) => {
      const { passage, comment } = $.model;
      if (comment.trim() === "") return $.model;
      return $.evolve({ shown: "nothing" }).emit(SelectionCommentEvents.Commented({ passage, comment, send: true }));
    },
  },
  view: (h, { passage, shown, comment }) => {
    const anchor = h.id("anchor");
    return Popover(h, {
      props: {
        open: shown === "form",
        anchor,
        side: "bottom",
        align: "start",
        sideOffset: 6,
        // The app's composer, which is beside or below the area, would be over the popup.
        collisionBoundary: { id: h.props.area },
        collisionPadding: 8,
        collisionAvoidance: { side: "flip", align: "shift", fallbackAxisSide: "none" },
        sticky: true,
        finalFocus: false,
      },
      onEmit: {
        RequestedOpen: () => SelectionCommentMessage.RequestedOpen(),
        RequestedClose: ({ reason }) =>
          reason === "outside-press" || reason === "focus-out"
            ? SelectionCommentMessage.LeftComment()
            : SelectionCommentMessage.RequestedClose(),
        Settled: () => undefined,
      },
      view: (popover) =>
        h.div.class("contents").children(
          h.div
            .attr("id", anchor)
            .class("group/anchor fixed z-10 w-0")
            .onMount(
              FollowSelection({ area: h.props.area, open: shown === "form" }).pipe(
                Mount.map((passage) => SelectionCommentMessage.SelectedPassage({ passage })),
              ),
            )
            .children(
              shown === "button" &&
                popover
                  .trigger({ element: h.button })
                  .class(
                    "absolute left-0 translate-x-[min(0px,calc(var(--room)-100%-8px))] group-not-data-above/anchor:top-full group-not-data-above/anchor:mt-1.5 group-data-above/anchor:bottom-full group-data-above/anchor:mb-1.5",
                    floatingButtonClass,
                  )
                  .children(CommentIcon(h), "コメント"),
            ),
          popover.portal(h.div)?.children(
            popover
              .positioner(h.div)
              .class("z-50")
              .children(
                popover
                  .popup(h.div)
                  .attr("aria-label", "選択範囲へのコメント")
                  .class(
                    "w-96 max-w-(--available-width) flex flex-col gap-2.5 p-3 rounded-xl border border-ui-2 bg-bg-2 shadow-popup outline-none",
                    popupMotionClass,
                  )
                  .children(
                    h.blockquote.class("shrink-0 text-xs line-clamp-3", quoteClass).children(passage),
                    popover.initialFocus(CommentInput(h, comment)),
                    CommentButtons(h, comment.trim() !== ""),
                  ),
              ),
          ),
        ),
    });
  },
});

const enter = { key: "Enter", meta: true, whileTyping: true } as const;
const commentKeys = HtmlKeyboard.shortcuts([
  { ...enter, shift: false, message: SelectionCommentMessage.ClickedAdd() },
  { ...enter, shift: true, message: SelectionCommentMessage.ClickedSend() },
]);

/** `textarea`: grows with the comment, up to a point. */
const CommentInput = (h: H, comment: string) =>
  h.textarea
    .attrs({ "aria-label": "コメント", placeholder: "この選択範囲にコメント…", rows: "2" })
    .class("block resize-none field-sizing-content min-h-14 max-h-40", inputClass)
    .value(comment)
    .on("input", ({ value }) => SelectionCommentMessage.UpdatedComment({ comment: value }))
    .on("keydown", commentKeys, { preventDefault: true });

/** `div`: puts the comment into the composer, or also sends what is there, or neither. */
const CommentButtons = (h: H, canSend: boolean) =>
  h.div.class("flex items-center justify-end gap-1.5").children(
    Button(h, { onPress: SelectionCommentMessage.RequestedClose() })
      .class(buttonClass("quiet", "sm"))
      .children("キャンセル"),
    Button(h, { onPress: SelectionCommentMessage.ClickedAdd() })
      .attr("aria-keyshortcuts", "Meta+Enter")
      .class(buttonClass("secondary", "sm"))
      .children("追加", KeyHint(h, "⌘↵")),
    Button(h, { props: { disabled: !canSend }, onPress: SelectionCommentMessage.ClickedSend() })
      .attr("aria-keyshortcuts", "Meta+Shift+Enter")
      .class(buttonClass("primary", "sm"))
      .children("送信", KeyHint(h, "⇧⌘↵")),
  );

/** `span`: the keys that do the same as the button. */
const KeyHint = (h: H, keys: string) =>
  h.span.attr("aria-hidden", "true").class("font-normal opacity-60").children(keys);
