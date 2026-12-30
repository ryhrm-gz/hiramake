import type { Html } from "effect/ui/html";
import { type Language } from "@hiramake/i18n";
import { t } from "../../services/AppLanguage";
import { defineIcon } from "../icon/Icon";
import { focusRingClass } from "../kit/lib/styles";
import type { Names } from "./MentionText";
import { quoteClass } from "./lib/styles";
import terminalSvg from "@hiramake/design/icons/terminal.svg" with { type: "text" };

const TerminalIcon = defineIcon(terminalSvg, { size: 12 });

/** How much of a longer selection is shown until the user opens it. */
const PREVIEW_LINES = 3;

/**
 * What the user selected in a terminal. Of a long one only the start is shown, so that what they wrote about it is near.
 *
 * ```
 * div terminal-quote
 * ├─ span  the terminal it is from
 * └─ blockquote
 *    └─ pre | FoldedText
 * ```
 */
export const TerminalQuote = <M>(
  h: Html.H<M>,
  { terminal, text }: { readonly terminal: string; readonly text: string },
  { terminals, language }: Pick<Names<M>, "terminals" | "language">,
) => {
  const lines = text.split("\n");
  return h.div
    .attr("data-testid", "terminal-quote")
    .class("flex flex-col items-start gap-1.5 text-sm")
    .children(
      h.span
        .class("inline-flex items-center gap-1.5 max-w-full text-xs text-tx-2")
        .children(
          h.span.attr("aria-hidden", "true").class("shrink-0 inline-flex").children(TerminalIcon(h)),
          h.span
            .class("min-w-0 truncate")
            .children(terminals.find(({ name }) => name === terminal)?.title ?? t(language)("common.toolTerminal")),
        ),
      h.blockquote
        .class("w-full font-mono text-xs leading-[1.4]", quoteClass)
        .children(
          lines.length > PREVIEW_LINES
            ? FoldedText(h, lines, language)
            : h.pre.class("whitespace-pre-wrap wrap-anywhere").children(text),
        ),
    );
};

/**
 * ```
 * div fold
 * ├─ pre  the first lines (until it is opened)
 * └─ details
 *    ├─ summary  how many more lines there are
 *    └─ pre  all of it
 * ```
 */
const FoldedText = <M>(h: Html.H<M>, lines: ReadonlyArray<string>, language?: Language) => {
  const tr = t(language);
  return h.div
    .class("group/quote")
    .children(
      h.pre
        .class("overflow-hidden text-ellipsis group-has-[details[open]]/quote:hidden")
        .children(lines.slice(0, PREVIEW_LINES).join("\n")),
      h.details.children(
        h.summary
          .class("w-fit rounded-lg font-sans text-xs cursor-pointer hover:text-tx mt-1", focusRingClass)
          .children(
            h.span
              .class("group-has-[details[open]]/quote:hidden")
              .children(tr("thread.moreLines", { count: lines.length - PREVIEW_LINES })),
            h.span.class("hidden group-has-[details[open]]/quote:inline").children(tr("activity.collapse")),
          ),
        h.pre.class("max-h-60 overflow-y-auto mt-1 whitespace-pre-wrap wrap-anywhere").children(lines.join("\n")),
      ),
    );
};
