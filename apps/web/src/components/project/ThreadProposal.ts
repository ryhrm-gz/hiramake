import { Schema } from "effect";
import { Command, UiSchema } from "effect/ui";
import { Html } from "effect/ui/html";
import { Button, Collapsible } from "effect/ui/kit";
import { type Language } from "@hiramake/i18n";
import { AppLocale, t } from "../../services/AppLanguage";
import { DeclineProjectThread, StartProjectThreads } from "../../services/ProjectCommands";
import { ThreadsProposedItem } from "../../state/Timeline";
import chevronRightSvg from "@hiramake/design/icons/chevron-right.svg" with { type: "text" };
import { defineIcon } from "../icon/Icon";
import { askActionsClass, askCardClass, AskHeader, askInsetClass, askNoteClass } from "../kit/AskCard";
import { buttonClass, focusRingClass } from "../kit/lib/styles";
import { FoldPanel } from "../thread/FoldPanel";
import { FOLD } from "../thread/lib/styles";
import { renderMarkdown } from "../thread/MarkdownView";
import { projectStatusLabel } from "./lib/projectStatus";
import { type NamedProjectThread, TimelineProject } from "./lib/threadProject";
import { ThreadStatusMark } from "./ThreadStatusMark";

const ChevronIcon = defineIcon(chevronRightSvg, { size: 12 });

type ProposedThread = ThreadsProposedItem["threads"][number];

const ThreadProposalMessage = UiSchema.TaggedEnum({
  Toggled: { itemId: Schema.String, open: Schema.Boolean },
  ClickedStart: { itemIds: Schema.Array(Schema.String) },
  ClickedDecline: { itemId: Schema.String },
  SucceededChange: {},
  FailedChange: { message: Schema.String },
  ClickedThread: { threadId: Schema.String },
});
type ThreadProposalMessage = typeof ThreadProposalMessage.Type;

export const ThreadProposalEvents = UiSchema.TaggedEnum({ OpenedThread: { threadId: Schema.String } });

type H = Html.H<ThreadProposalMessage>;

const settled = Command.match({
  onSuccess: () => ThreadProposalMessage.SucceededChange(),
  onFailure: (err: { readonly message: string }) => ThreadProposalMessage.FailedChange({ message: err.message }),
});

/**
 * The threads that the lead of a project proposes, for the user to start or to pass on. Each stays here with how it
 * stands, and a press on that opens it.
 *
 * ```
 * section
 * ├─ AskHeader
 * ├─ ul
 * │  └─ ProposedRow (one per thread)
 * ├─ p  (what went wrong)
 * └─ div
 *    ├─ p  (what the lead does next)
 *    └─ button (start all, with more than one to start)
 * ```
 */
export const ThreadProposalNoDeps = Html.component({
  name: "ThreadProposal",
  props: Schema.Struct({
    note: Schema.String,
    threads: ThreadsProposedItem.fields.threads,
    /** Without one, as once the project is deleted, there is nothing left to do here. */
    project: Schema.optional(TimelineProject),
  }),
  model: Schema.Struct({ open: Schema.Array(Schema.String), error: Schema.NullOr(Schema.String) }),
  message: ThreadProposalMessage,
  events: ThreadProposalEvents,
  reads: { lang: { provider: AppLocale, optional: true } },
}).make({
  init: () => ({ open: [], error: null }),
  update: {
    Toggled: ($, { itemId, open }) => {
      const others = $.model.open.filter((other) => other !== itemId);
      return $.evolve({ open: open ? [...others, itemId] : others });
    },
    ClickedStart: ($, { itemIds }) =>
      $.props.project === undefined
        ? $.model
        : $.evolve({ error: null }).run(
            StartProjectThreads.make({ projectId: $.props.project.projectId, itemIds }).pipe(settled),
          ),
    ClickedDecline: ($, { itemId }) =>
      $.props.project === undefined
        ? $.model
        : $.evolve({ error: null }).run(
            DeclineProjectThread.make({ projectId: $.props.project.projectId, itemId }).pipe(settled),
          ),
    SucceededChange: ($) => $.model,
    FailedChange: ($, { message }) => $.evolve({ error: message }),
    ClickedThread: ($, { threadId }) => $.emit(ThreadProposalEvents.OpenedThread({ threadId })),
  },
  view: (h, { open, error }) => {
    const lang = h.reads.lang;
    const tr = t(lang);
    const { note, threads, project } = h.props;
    const busy = h.isRunning(StartProjectThreads) || h.isRunning(DeclineProjectThread);
    const disabled = project?.connected !== true || busy;
    const stateOf = (itemId: string) => project?.threads.find((thread) => thread.itemId === itemId);
    const startable = threads.map(({ itemId }) => itemId).filter((itemId) => stateOf(itemId)?.status === "proposed");
    return h.section
      .attr("aria-label", tr("project.proposalTitle"))
      .class(askCardClass)
      .children(
        AskHeader(h, { title: tr("project.proposalTitle"), waits: startable.length > 0 }),
        h.ul.class("flex flex-col").children(
          threads.map((thread) =>
            ProposedRow(h, thread, {
              state: stateOf(thread.itemId),
              open: open.includes(thread.itemId),
              // The one filled button is that for all of them, if it is there.
              alone: startable.length === 1,
              disabled,
              language: lang,
            }),
          ),
        ),
        error !== null &&
          h.p.attr("role", "alert").class("text-xs text-re-tx wrap-anywhere", askInsetClass).children(error),
        (note !== "" || startable.length > 1) &&
          h.div.class(startable.length > 1 ? askActionsClass : "mt-1", askInsetClass).children(
            note !== "" && h.p.class("flex-1 min-w-0", askNoteClass).children(tr("project.nextStep", { note })),
            startable.length > 1 &&
              Button(h, { props: { disabled }, onPress: ThreadProposalMessage.ClickedStart({ itemIds: startable }) })
                .class("shrink-0", buttonClass("primary", "sm"))
                .children(tr("project.startAll")),
          ),
      );
  },
});

interface RowState {
  readonly state: NamedProjectThread | undefined;
  readonly open: boolean;
  readonly alone: boolean;
  readonly disabled: boolean;
  readonly language?: Language | undefined;
}

/**
 * ```
 * li (Collapsible root)
 * ├─ div
 * │  ├─ button (trigger)  the title and the repository
 * │  └─ RowEnd
 * └─ div (panel, while open)  what is to be done, and what tells that it is
 * ```
 */
const ProposedRow = (h: H, thread: ProposedThread, row: RowState) =>
  Collapsible(h, {
    key: thread.itemId,
    props: { open: row.open },
    onEmit: {
      Toggled: ({ open }) => ThreadProposalMessage.Toggled({ itemId: thread.itemId, open }),
      Settled: () => undefined,
    },
    view: (fold) =>
      fold
        .root(h.li.attr(FOLD, "").class("group/proposed"))
        .children(
          h.div
            .class("flex items-center gap-2 min-h-8", askInsetClass)
            .children(
              fold
                .trigger(
                  h.button.class(
                    "flex-1 min-w-0 flex items-center gap-2 h-7 rounded-lg text-start cursor-pointer",
                    focusRingClass,
                  ),
                )
                .children(
                  h.span.attr("title", thread.title).class("min-w-0 truncate text-sm text-tx").children(thread.title),
                  row.state !== undefined &&
                    h.span.class("min-w-0 shrink-9999 truncate text-xs text-tx-2").children(row.state.repository),
                  h.span
                    .attr("aria-hidden", "true")
                    .class(
                      "shrink-0 inline-flex text-tx-3 transition-[rotate] duration-250 ease-smooth-out motion-reduce:transition-none group-data-open/proposed:rotate-90",
                    )
                    .children(ChevronIcon(h)),
                ),
              row.state !== undefined && RowEnd(h, row.state, row),
            ),
          fold
            .panel(FoldPanel(h))
            ?.children(
              h.div
                .class("flex flex-col gap-2 pb-2 text-sm", askInsetClass)
                .children(
                  renderMarkdown(h, thread.text),
                  thread.doneWhen !== "" &&
                    h.div.children(
                      h.span.class("block mb-1 text-xs text-tx-2").children(t(row.language)("project.doneWhen")),
                      renderMarkdown(h, thread.doneWhen),
                    ),
                ),
            ),
        ),
  });

/** `span`: the buttons for a thread that waits for the user, or how it stands, which opens it. */
const RowEnd = (
  h: H,
  { itemId, title, status, threadId }: NamedProjectThread,
  { alone, disabled, language }: RowState,
) => {
  const tr = t(language);
  const end = h.span.class("shrink-0 inline-flex items-center gap-1.5");
  if (status === "proposed") {
    return end.children(
      Button(h, { props: { disabled }, onPress: ThreadProposalMessage.ClickedDecline({ itemId }) })
        .key("decline")
        .attr("aria-label", tr("project.declineNamed", { title }))
        .class(buttonClass("quiet", "sm"))
        .children(tr("project.decline")),
      Button(h, { props: { disabled }, onPress: ThreadProposalMessage.ClickedStart({ itemIds: [itemId] }) })
        .key("start")
        .attr("aria-label", tr("project.startNamed", { title }))
        .class(buttonClass(alone ? "primary" : "quiet", "sm"))
        .children(tr("project.start")),
    );
  }
  if (status === null) return end.class("text-xs text-tx-2").children(tr("project.declined"));
  const label = projectStatusLabel(status, language);
  return threadId === null
    ? end.class("text-xs text-tx-2").children(ThreadStatusMark(h, status), label)
    : end.children(
        Button(h, { onPress: ThreadProposalMessage.ClickedThread({ threadId }) })
          .key("open")
          .attr("aria-label", tr("project.openThread", { title, status: label }))
          .class(
            // Its words end where the buttons of the other rows do.
            "inline-flex items-center gap-1.5 h-6 px-1.5 -mr-1.5 rounded-lg text-xs text-tx-2 cursor-pointer hover:text-tx",
            focusRingClass,
          )
          .children(ThreadStatusMark(h, status), label),
      );
};
