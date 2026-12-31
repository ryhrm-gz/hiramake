import { CommentFormAction } from "@hiramake/protocol/window";
import { type Language } from "@hiramake/i18n";
import { Schema } from "effect";
import { Mount, UiSchema } from "effect/ui";
import { Html } from "effect/ui/html";
import { Button } from "effect/ui/kit";
import arrowDownSvg from "@hiramake/design/icons/arrow-down.svg" with { type: "text" };
import arrowUpSvg from "@hiramake/design/icons/arrow-up.svg" with { type: "text" };
import messageSvg from "@hiramake/design/icons/message.svg" with { type: "text" };
import { AppLocale, t } from "../../services/AppLanguage";
import { PassageComment } from "../../services/PassageComments";
import { CloseIcon } from "../icon/glyphs";
import { defineIcon } from "../icon/Icon";
import { focusRingClass } from "../kit/lib/styles";
import { FollowLines, LineDock } from "./lib/FollowLines";
import { ShowCommentForm } from "./lib/ShowCommentForm";

const CommentIcon = defineIcon(messageSvg, { size: 14 });
const ArrowUpIcon = defineIcon(arrowUpSvg, { size: 12 });
const ArrowDownIcon = defineIcon(arrowDownSvg, { size: 12 });

const LinesCommentMessage = UiSchema.TaggedEnum({
  Docked: { dock: LineDock },
  ClickedComment: {},
  ClickedClear: {},
  /** In the form, which the app draws. */
  Acted: { action: CommentFormAction },
});
type LinesCommentMessage = typeof LinesCommentMessage.Type;

export const LinesCommentEvents = UiSchema.TaggedEnum({
  Opened: {},
  Closed: {},
  Cleared: {},
  Commented: PassageComment.fields,
});

const pillPositionClass =
  "pointer-events-auto absolute left-0 translate-x-[min(0px,calc(var(--room)-100%-8px))] group-data-[place=below]/anchor:top-full group-data-[place=below]/anchor:mt-1.5 group-data-[place=above]/anchor:bottom-full group-data-[place=above]/anchor:mb-1.5 group-data-[place=docked]/anchor:top-0";

/**
 * A floating comment action anchored right beside the picked lines in a file pane, or docked gently at the viewport
 * edge when those lines are scrolled out of view. Opens the same native form as `SelectionComment` (`ShowCommentForm`),
 * either when its button is pressed or immediately when `open` is true (as after clicking or dragging the gutter `+`).
 *
 * ```
 * div anchor  FollowLines
 * ├─ CommentPill (while not open and not dragging)
 * └─ div (while open and not dragging)  ShowCommentForm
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
    /** The scrolling element of `FileLines` that holds the picked lines. */
    viewportId: Schema.String,
    /** Whether the comment form is currently open. */
    open: Schema.Boolean,
    /** Hidden while the user drags a line range so the button does not jump under the pointer. */
    dragging: Schema.Boolean,
  }),
  model: Schema.Struct({ dock: LineDock }),
  message: LinesCommentMessage,
  events: LinesCommentEvents,
  reads: { lang: { provider: AppLocale, optional: true } },
}).make({
  init: () => ({ dock: "line" as const }),
  update: {
    Docked: ($, { dock }) => $.evolve({ dock }),
    ClickedComment: ($) => $.emit(LinesCommentEvents.Opened()),
    ClickedClear: ($) => $.emit(LinesCommentEvents.Cleared()),
    Acted: ($, { action }) => {
      // A second press may come before the app has heard of the first.
      if (!$.props.open) return $.model;
      if (action._tag === "Closed") return $.emit(LinesCommentEvents.Closed());
      const { comment, send } = action;
      return $.emit(LinesCommentEvents.Commented({ passage: $.props.passage, comment, send }));
    },
  },
  view: (h, { dock }) => {
    const { from, to, passage, composer, viewportId, open, dragging } = h.props;
    const formKey = `form-${from}-${to}`;
    return h.div
      .class("group/anchor absolute z-10 w-0 pointer-events-none")
      .onMount(FollowLines({ viewportId, to }).pipe(Mount.map((next) => LinesCommentMessage.Docked({ dock: next }))))
      .children(
        !open && !dragging && CommentPill(h, { from, to, dock, language: h.reads.lang }),
        open &&
          !dragging &&
          h.div
            .key(formKey)
            .class("absolute inset-0 pointer-events-none")
            .onMount(
              ShowCommentForm({ id: h.id(formKey), passage, composer }).pipe(
                Mount.map((action) => LinesCommentMessage.Acted({ action })),
              ),
            ),
      );
  },
});

/** `div`: the button that opens the form for the picked lines, and the one that picks none. */
const CommentPill = (
  h: Html.H<LinesCommentMessage>,
  {
    from,
    to,
    dock,
    language,
  }: {
    readonly from: number;
    readonly to: number;
    readonly dock: LineDock;
    readonly language: Language | undefined;
  },
) => {
  const tr = t(language);
  return h.div
    .class(
      pillPositionClass,
      "inline-flex items-center h-8 rounded-full border border-ui-2 bg-bg-2 text-tx shadow-popup overflow-hidden",
    )
    .children(
      Button(h, { onPress: LinesCommentMessage.ClickedComment() })
        .attrs({ "aria-haspopup": "dialog", "aria-expanded": "false" })
        .class(
          "inline-flex items-center justify-center gap-1.5 h-full px-2.5 text-xs font-medium whitespace-nowrap cursor-pointer transition-colors duration-120 enabled:hover:bg-ui",
          focusRingClass,
        )
        .children(
          dock === "above" && ArrowUpIcon(h),
          dock === "below" && ArrowDownIcon(h),
          CommentIcon(h),
          from === to ? tr("comment.onLine", { line: from }) : tr("comment.onLines", { from, to }),
        ),
      h.span.attr("aria-hidden", "true").class("w-px h-4 bg-ui-2 shrink-0"),
      Button(h, { onPress: LinesCommentMessage.ClickedClear() })
        .attr("aria-label", tr("comment.clearSelection"))
        .class(
          "inline-flex items-center justify-center w-7 h-full text-tx-2 cursor-pointer transition-colors duration-120 enabled:hover:bg-ui enabled:hover:text-tx",
          focusRingClass,
        )
        .children(CloseIcon(h, { size: 12 })),
    );
};
