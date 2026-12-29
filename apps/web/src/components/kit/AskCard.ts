import type { View } from "effect/ui";
import type { Html } from "effect/ui/html";
import questionSvg from "../icon/svg/question.svg" with { type: "text" };
import { defineIcon } from "../icon/Icon";

const QuestionIcon = defineIcon(questionSvg, { size: 14 });

/**
 * The card that asks the user something: an approval, a question, or what the lead of a project proposes. Nothing in it
 * has a frame of its own. Its parts are as wide as the card, so that code goes from edge to edge, and what is said in
 * them begins at the title's left (`askInsetClass`).
 */
export const askCardClass = "rounded-2xl border border-ui bg-bg-2 py-3 flex flex-col gap-1";

/** From the title's left, past the mark, to the card's right. */
export const askInsetClass = "pl-9.5 pr-3.5";

/** The line of the title, with its `AskMark`. */
export const askTitleClass = "flex items-start gap-2 pl-4 pr-3.5 text-sm font-medium";

/** The line at the card's end: the buttons at its right, the filled one last. What goes at its left has `mr-auto`. */
export const askActionsClass = "mt-2 min-h-7 flex flex-wrap items-center justify-end gap-1.5";

/** What is said below what is asked, such as why. */
export const askNoteClass = "text-xs text-tx-2 wrap-anywhere";

/** `span`: before the title, yellow while the card waits for the user. */
export const AskMark = <M>(h: Html.H<M>, waits: boolean) =>
  h.span
    .class("shrink-0 inline-flex items-center h-lh", waits ? "text-ye" : "text-tx-3")
    .children(QuestionIcon(h));

/** `header`: the mark, what is asked, and what the caller has at its end. */
export const AskHeader = <M>(
  h: Html.H<M>,
  { title, waits, end }: { readonly title: string; readonly waits: boolean; readonly end?: View.Input<M> },
) =>
  h.header
    .class(askTitleClass)
    .children(AskMark(h, waits), h.h3.class("min-w-0 wrap-anywhere").children(title), end);
