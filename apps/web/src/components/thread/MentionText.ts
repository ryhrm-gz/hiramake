import type { Html } from "effect/ui/html";
import { Button } from "effect/ui/kit";
import { type Language } from "@hiramake/i18n";
import {
  formatModelMention,
  formatTerminalMention,
  formatThreadMention,
  type ModelMention,
  splitModelMentions,
  splitTerminalMentions,
  splitThreadMentions,
} from "@hiramake/protocol";
import type { ComposerAgent, TerminalName, ThreadName } from "@hiramake/protocol/window";
import { t } from "../../services/AppLanguage";
import { defineIcon } from "../icon/Icon";
import { ProviderLogo } from "../icon/ProviderLogo";
import { focusRingClass } from "../kit/lib/styles";
import { mentionedName } from "./lib/modelMenu";
import { chipClass, chipNameClass, quoteClass } from "./lib/styles";
import { renderReply } from "./MarkdownView";
import arrowForwardSvg from "@hiramake/design/icons/arrow-forward.svg" with { type: "text" };
import messageSvg from "@hiramake/design/icons/message.svg" with { type: "text" };
import terminalSvg from "@hiramake/design/icons/terminal.svg" with { type: "text" };

const ForwardIcon = defineIcon(arrowForwardSvg, { size: 12 });
const ThreadIcon = defineIcon(messageSvg, { size: 12 });
const TerminalIcon = defineIcon(terminalSvg, { size: 12 });

/** What the models, threads and terminals that a message names are called, and what a press on a thread does. */
export interface Names<M> {
  readonly mentionable: ReadonlyArray<ComposerAgent>;
  readonly threads: ReadonlyArray<ThreadName>;
  readonly terminals: ReadonlyArray<TerminalName>;
  readonly onOpenThread: (threadId: string) => M;
  readonly language?: Language | undefined;
}

type MentionPart = string | ModelMention | { readonly threadId: string } | { readonly terminal: string };

/** The parts of a text, and in place of each string among them what `split` finds in it. */
const splitTexts = (
  parts: ReadonlyArray<MentionPart>,
  split: (text: string) => ReadonlyArray<MentionPart>,
): ReadonlyArray<MentionPart> => parts.flatMap((part) => (typeof part === "string" ? split(part) : [part]));

/** The text with a chip for each model, thread and terminal that it names. */
export const MentionText = <M>(h: Html.H<M>, text: string, names: Names<M>) =>
  [splitThreadMentions, splitTerminalMentions, splitModelMentions]
    .reduce<ReadonlyArray<MentionPart>>(splitTexts, [text])
    .map((part, index) => {
      if (typeof part === "string") return part;
      if ("threadId" in part) return ThreadChip(h, part.threadId, names).key(`thread-${index}`);
      if ("terminal" in part) return TerminalChip(h, part.terminal, names).key(`terminal-${index}`);
      return ModelChip(h, part, names.mentionable).key(`model-${index}`);
    });

/** `span`s: what a chip says. The mention itself takes no room, but is what is copied. */
const chipText = <M>(h: Html.H<M>, mention: string, name: string) => [
  h.span.attr("aria-hidden", "true").class("text-[0px]").children(mention),
  h.span.class(chipNameClass, "select-none").children(name),
];

/** `span`: a model as the composer draws it (`MentionChip.swift`), its provider's logo and its name. */
const ModelChip = <M>(h: Html.H<M>, mention: ModelMention, mentionable: ReadonlyArray<ComposerAgent>) =>
  h.span
    .attrs({ "data-testid": "model-chip", title: mention.model })
    .class(chipClass())
    .children(
      ProviderLogo(h, mention.provider, { size: "12px" }),
      ...chipText(h, formatModelMention(mention), mentionedName(mentionable, mention)),
    );

/** `button`: a thread as the composer draws it, its provider's logo and its title. A `span` once the thread is gone. */
const ThreadChip = <M>(h: Html.H<M>, threadId: string, { threads, onOpenThread, language }: Names<M>) => {
  const thread = threads.find((other) => other.threadId === threadId);
  if (thread === undefined) {
    const tr = t(language);
    return h.span
      .attrs({ "data-testid": "thread-chip", title: tr("thread.missingThreadTooltip") })
      .class(chipClass())
      .children(
        h.span.attr("aria-hidden", "true").class("shrink-0 inline-flex text-tx-2").children(ThreadIcon(h)),
        ...chipText(h, formatThreadMention(threadId), tr("common.thread")),
      );
  }
  return Button(h, { onPress: onOpenThread(threadId) })
    .attrs({ "data-testid": "thread-chip", title: thread.title })
    .class(chipClass(), "cursor-pointer hover:bg-ui-2", focusRingClass)
    .children(
      ProviderLogo(h, thread.provider, { size: "12px" }),
      ...chipText(h, formatThreadMention(threadId), thread.title),
    );
};

/** `span`: a terminal as the composer draws it. One that is closed has no title of its own. */
const TerminalChip = <M>(h: Html.H<M>, terminal: string, { terminals, language }: Names<M>) => {
  const title = terminals.find(({ name }) => name === terminal)?.title ?? t(language)("common.toolTerminal");
  return h.span
    .attrs({ "data-testid": "terminal-chip", title })
    .class(chipClass())
    .children(
      h.span.attr("aria-hidden", "true").class("shrink-0 inline-flex text-tx-2").children(TerminalIcon(h)),
      ...chipText(h, formatTerminalMention(terminal), title),
    );
};

/**
 * A reply that was forwarded from another thread. A long one scrolls, so that what the user wrote about it is near.
 *
 * ```
 * div forwarded-reply
 * ├─ button | span  the thread it is from
 * └─ blockquote
 * ```
 */
export const ForwardedQuote = <M>(
  h: Html.H<M>,
  { threadId, reply }: { readonly threadId: string; readonly reply: string },
  names: Names<M>,
) =>
  h.div
    .attr("data-testid", "forwarded-reply")
    .class("flex flex-col items-start gap-1.5 text-sm")
    .children(
      ForwardSource(h, threadId, names),
      h.blockquote.class("w-full max-h-60 overflow-y-auto wrap-anywhere", quoteClass).children(
        // A message may quote several, and has a button of its own that copies all of it.
        renderReply(h, reply, { copyable: false }),
      ),
    );

/** `button`: which thread a reply is from, and opens it. A `span` once the thread is gone. */
const ForwardSource = <M>(h: Html.H<M>, threadId: string, { threads, onOpenThread, language }: Names<M>) => {
  const tr = t(language);
  const thread = threads.find((other) => other.threadId === threadId);
  const rowClass = "inline-flex items-center gap-1.5 max-w-full text-xs text-tx-2";
  const icon = h.span.attr("aria-hidden", "true").class("shrink-0 inline-flex").children(ForwardIcon(h));
  if (thread === undefined) return h.span.class(rowClass).children(icon, tr("thread.forwardedFromOther"));
  return Button(h, { onPress: onOpenThread(threadId) })
    .attr("title", thread.title)
    .class(rowClass, "rounded-lg cursor-pointer hover:text-tx", focusRingClass)
    .children(
      icon,
      h.span.class("min-w-0 truncate").children(tr("thread.forwardedFromNamed", { title: thread.title })),
    );
};
