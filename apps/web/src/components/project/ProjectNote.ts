import type { Html } from "effect/ui/html";
import { Button } from "effect/ui/kit";
import { type Language } from "@hiramake/i18n";
import type { ProjectOutcome } from "@hiramake/protocol";
import { t } from "../../services/AppLanguage";
import type { ProjectNoteItem } from "../../state/Timeline";
import { focusRingClass } from "../kit/lib/styles";
import { renderMarkdown } from "../thread/MarkdownView";
import type { NamedProjectThread } from "./lib/threadProject";

const outcomeText = (title: string, outcome: ProjectOutcome | null, language?: Language): string => {
  const tr = t(language);
  switch (outcome) {
    case "done":
      return tr("project.resultDone", { title });
    case "review":
      return tr("project.resultReview", { title });
    case "decision":
      return tr("project.resultDecision", { title });
    case "failed":
      return tr("project.resultFailed", { title });
    case "stopped":
      return tr("project.resultStopped", { title });
    case "stuck":
      return tr("project.resultStuck", { title });
    // It takes longer than the lead wanted to wait.
    case null:
      return tr("project.resultOverdue", { title });
  }
};

interface NoteLine {
  readonly text: string;
  /** The thread it is about. */
  readonly itemId?: string;
}

const linesOf = (message: ProjectNoteItem["message"], language?: Language): ReadonlyArray<NoteLine> => {
  const tr = t(language);
  switch (message._tag) {
    case "Results":
      return message.items.map(({ itemId, title, outcome }) => ({
        itemId,
        text: outcomeText(title, outcome, language),
      }));
    case "Merged":
      return message.items.map(({ itemId, title }) => ({ itemId, text: tr("project.merged", { title }) }));
    case "Timer":
      return [{ text: message.note === "" ? tr("project.timer") : tr("project.timerNamed", { note: message.note }) }];
    case "Resumed":
      return [{ text: tr("project.resumed") }];
    case "ActionsSettled":
      return message.actions.map(({ summary, decision, ok }) => ({
        text:
          decision === "declined"
            ? tr("project.actionNoteDeclined", { summary })
            : ok === false
              ? tr("project.actionNoteFailed", { summary })
              : tr("project.actionNoteApproved", { summary }),
      }));
    case "ApprovalsNeeded":
      return message.items.map(({ itemId, title, tool }) => ({
        itemId,
        text: tr("project.approvalNeeded", { title, tool }),
      }));
    case "Welcome":
    case "Request":
      return [];
  }
};

/**
 * Why the agent goes on without a word of the user's, such as what a thread that the lead waited for came to. A press on
 * a line opens the thread it is about.
 *
 * ```
 * ul
 * └─ li (one per line)
 *    └─ button | span
 * ```
 */
export const ProjectNote = <M>(
  h: Html.H<M>,
  message: ProjectNoteItem["message"],
  {
    threads,
    onOpenThread,
    language,
  }: {
    readonly threads: ReadonlyArray<NamedProjectThread>;
    readonly onOpenThread: (threadId: string) => M;
    readonly language?: Language | undefined;
  },
) =>
  h.ul
    .attr("data-testid", "project-note")
    .class("flex flex-col items-center gap-1 py-2 text-sm text-tx-2")
    .children(
      linesOf(message, language).map(({ text, itemId }, index) => {
        const threadId = threads.find((thread) => thread.itemId === itemId)?.threadId ?? null;
        return h.li
          .key(itemId ?? String(index))
          .class("max-w-full")
          .children(
            threadId === null
              ? h.span.class("block text-center wrap-anywhere").children(text)
              : Button(h, { onPress: onOpenThread(threadId) })
                  .attr("title", text)
                  .class("max-w-full px-1.5 rounded-lg truncate cursor-pointer hover:text-tx", focusRingClass)
                  .children(text),
          );
      }),
    );

/** `section`: what there was to tell when the server had a look at the project by itself, as Markdown. */
export const PatrolReport = <M>(h: Html.H<M>, text: string, language?: Language) => {
  const title = t(language)("project.patrolReport");
  return h.section
    .attr("aria-label", title)
    .class("rounded-2xl border border-ui bg-bg-2 py-3 px-4 flex flex-col gap-2")
    .children(
      h.h3.class("text-xs font-medium text-tx-2").children(title),
      h.div.class("text-sm").children(renderMarkdown(h, text)),
    );
};
