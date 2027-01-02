import { DateTime, Effect, Schema, Stream } from "effect";
import { Subscription, UiSchema } from "effect/ui";
import { Html } from "effect/ui/html";
import { Button, Collapsible } from "effect/ui/kit";
import { type Language } from "@hiramake/i18n";
import {
  parseForwardedReply,
  parseQuotes,
  parseSkill,
  parseTerminalPassage,
  ProviderKind,
  type UsageNote,
} from "@hiramake/protocol";
import { ComposerAgent, TerminalName, ThreadName } from "@hiramake/protocol/window";
import type { ParsedToolInput } from "../../parsers/ToolCallParser";
import { AppLocale, t } from "../../services/AppLanguage";
import { highlightUpdates } from "../../services/CodeHighlight";
import {
  type AssistantMessageItem,
  type ContextCompactedItem,
  type ErrorNoticeItem,
  type McpServersUnavailableItem,
  type ThinkingItem,
  TimelineItem,
  type ToolCallItem,
  toolCallStatusLabel,
  TurnSummaryItem,
  turnStatusLabel,
  type UsageNoteItem,
  type UserMessageItem,
} from "../../state/Timeline";
import { providerLabel } from "../../state/WorkspaceState";
import { COMMENTABLE } from "../comment/lib/commentable";
import { FileReference } from "../files/lib/fileReferences";
import { AttachmentView } from "./AttachmentView";
import { CopyMessageButton } from "./CopyMessageButton";
import { DelegateLine, DelegateReportLine } from "./DelegateLine";
import { GitActionMessage } from "./GitActionMessage";
import { renderMarkdown, renderReply } from "./MarkdownView";
import { MessageFooter } from "./MessageFooter";
import { ForwardedQuote, MentionText, type Names } from "./MentionText";
import { ToolCallOutput } from "./ToolCallOutput";
import { hasHighlightedToolInput, renderToolInput } from "./ToolCallView";
import { TurnChanges } from "./TurnChanges";
import { TurnFigures } from "./TurnFigures";
import { defineIcon, type IconView } from "../icon/Icon";
import { LineStats } from "../git/ChangeMark";
import { TurnPlace } from "../git/lib/GitDiffPanelModel";
import { LoadingIcon } from "../icon/LoadingIcon";
import { ProviderLogo } from "../icon/ProviderLogo";
import { SubagentLine } from "./SubagentLine";
import { ActionProposalNoDeps } from "../project/ActionProposal";
import { PatrolReport, ProjectNote } from "../project/ProjectNote";
import { ThreadProposalNoDeps } from "../project/ThreadProposal";
import { TimelineProject } from "../project/lib/threadProject";
import { TerminalQuote } from "./TerminalQuote";
import { isBrief, isSubagentCall, parsedToolCall, toolSources, toolSubject, toolVerb } from "./lib/activity";
import { arrive, ARRIVED_AFTER, ArrivingText } from "./lib/arrivingText";
import { ForwardedReply } from "./lib/forwarding";
import { mentionedName } from "./lib/modelMenu";
import { formatTokens } from "./lib/tokens";
import { usageWindowName } from "./lib/usageStop";
import { clockTime } from "../kit/lib/clockTime";
import { focusRingClass, iconButtonClass } from "../kit/lib/styles";
import { withTip } from "../kit/Tip";
import {
  chipClass,
  chipNameClass,
  errorNoticeClass,
  FOLD,
  foldChevronMotionClass,
  foldLineClass,
  foldPanelClass,
  IN_PLACE,
  messageFooterClass,
  quoteClass,
  shownOnEntryHoverClass,
  userCardClass,
  userEntryClass,
} from "./lib/styles";
import arrowBackSvg from "@hiramake/design/icons/arrow-back.svg" with { type: "text" };
import bulbSvg from "@hiramake/design/icons/bulb.svg" with { type: "text" };
import questionSvg from "@hiramake/design/icons/question.svg" with { type: "text" };
import pencilSvg from "@hiramake/design/icons/pencil.svg" with { type: "text" };
import worldSvg from "@hiramake/design/icons/world.svg" with { type: "text" };
import chevronRightSvg from "@hiramake/design/icons/chevron-right.svg" with { type: "text" };
import fileSvg from "@hiramake/design/icons/file.svg" with { type: "text" };
import searchSvg from "@hiramake/design/icons/search.svg" with { type: "text" };
import sparklesSvg from "@hiramake/design/icons/sparkles.svg" with { type: "text" };
import photoSvg from "@hiramake/design/icons/photo.svg" with { type: "text" };
import listCheckSvg from "@hiramake/design/icons/list-check.svg" with { type: "text" };
import terminalSvg from "@hiramake/design/icons/terminal.svg" with { type: "text" };
import toolSvg from "@hiramake/design/icons/tool.svg" with { type: "text" };
import clockPauseSvg from "@hiramake/design/icons/clock-pause.svg" with { type: "text" };
import playSvg from "@hiramake/design/icons/play.svg" with { type: "text" };
import stackSvg from "@hiramake/design/icons/stack.svg" with { type: "text" };

const ChevronIcon = defineIcon(chevronRightSvg, { size: 12 });
const ThoughtIcon = defineIcon(bulbSvg, { size: 14 });
const CommandIcon = defineIcon(terminalSvg, { size: 14 });
const EditIcon = defineIcon(pencilSvg, { size: 14 });
const ReadIcon = defineIcon(fileSvg, { size: 14 });
const SearchIcon = defineIcon(searchSvg, { size: 14 });
const WebIcon = defineIcon(worldSvg, { size: 14 });
const AgentIcon = defineIcon(sparklesSvg, { size: 14 });
const TodoIcon = defineIcon(listCheckSvg, { size: 14 });
const QuestionIcon = defineIcon(questionSvg, { size: 14 });
const ArtifactIcon = defineIcon(photoSvg, { size: 14 });
const ToolIcon = defineIcon(toolSvg, { size: 14 });
const ProjectToolIcon = defineIcon(stackSvg, { size: 14 });
const BackIcon = defineIcon(arrowBackSvg, { size: 14 });
const StoppedIcon = defineIcon(clockPauseSvg, { size: 14 });
const ContinuedIcon = defineIcon(playSvg, { size: 14 });

/** The chevron at the end of a tool call's line: shown on hover, and turned down while its `group/fold` is open. */
const foldChevronClass = `${foldChevronMotionClass} group-hover/fold:opacity-100 group-data-open/fold:opacity-100 group-data-open/fold:rotate-90`;

export const TimelineItemMessage = UiSchema.TaggedEnum({
  ToggledToolCall: { open: Schema.Boolean },
  /** Some more of a reply came, or its end. */
  ReceivedText: { length: Schema.Int, at: Schema.Number },
  FinishedArrival: {},
  ClickedSubagent: { toolUseId: Schema.String },
  ClickedDelegate: { threadId: Schema.String },
  ClickedThread: { threadId: Schema.String },
  ClickedFile: { reference: FileReference },
  ClickedChanges: TurnPlace.fields,
  Forwarded: ForwardedReply.fields,
  ClickedRewind: {},
  Highlighted: { highlighted: Schema.Int },
});
type TimelineItemMessage = typeof TimelineItemMessage.Type;

export const TimelineItemEvents = UiSchema.TaggedEnum({
  OpenedSubagent: { toolUseId: Schema.String },
  OpenedDelegate: { threadId: Schema.String },
  /** One that a message names, or has a reply of. */
  OpenedThread: { threadId: Schema.String },
  /** One that a reply names, or that a turn changed. */
  OpenedFile: { reference: FileReference },
  /** What a turn changed, or one file of it. */
  OpenedChanges: TurnPlace.fields,
  Forwarded: ForwardedReply.fields,
  /** The thread is to go back to before the turn `turnId`, which began with the message `text`. */
  RequestedRewind: { turnId: Schema.String, text: Schema.String },
});

/**
 * Memoized row for a single timeline item so streaming or editing other items does not re-render it.
 *
 * A tool call's body is drawn only while it is open: a long thread has hundreds of calls, and most are never opened.
 */
export const TimelineItemView = Html.component({
  name: "TimelineItemView",
  props: Schema.Struct({
    item: TimelineItem,
    provider: ProviderKind,
    cwd: Schema.String,
    /** What the subagent that the item started does right now. */
    step: Schema.optional(Schema.String),
    /** The summary of the completed turn whose last reply the item is. */
    summary: Schema.optional(TurnSummaryItem),
    /** Whether the item is a note: what the agent says in a line on its way, as a part of its activity. */
    note: Schema.optional(Schema.Boolean),
    /** The models that a message can name. */
    mentionable: Schema.Array(ComposerAgent),
    /** The threads that the item names. */
    threads: Schema.optional(Schema.Array(ThreadName)),
    /** The terminals that the item names. */
    terminals: Schema.optional(Schema.Array(TerminalName)),
    /** The files that the item names. */
    files: Schema.optional(Schema.Array(FileReference)),
    /** The thread that the item is in. Without one, a reply can't be forwarded. */
    threadId: Schema.optional(Schema.String),
    /** That is the thread of a project's lead. */
    ofLead: Schema.optional(Schema.Boolean),
    /** Whether the thread can go back to before the item, which is a message that began a turn. */
    rewindable: Schema.optional(Schema.Boolean),
    /** Whether the thread's worktree was removed, so that what a turn changed there can't be opened. */
    archived: Schema.optional(Schema.Boolean),
    /** What the item names of the project that the thread is of. */
    project: Schema.optional(TimelineProject),
  }),
  model: Schema.Struct({
    toolCallOpen: Schema.Boolean,
    /** How the end of the reply comes in, from its second piece on until all of it is there. */
    arriving: Schema.NullOr(ArrivingText),
    highlighted: Schema.Int,
  }),
  message: TimelineItemMessage,
  events: TimelineItemEvents,
  reads: { lang: { provider: AppLocale, optional: true } },
}).make({
  init: () => ({ toolCallOpen: false, arriving: null, highlighted: 0 }),
  onPropsChange: ({ item }, { item: before }) =>
    item !== before && item._tag === "AssistantMessage" && before._tag === "AssistantMessage" && before.streaming
      ? TimelineItemMessage.ReceivedText({
          length: Math.max(0, item.text.length - before.text.length),
          at: DateTime.toEpochMillis(DateTime.makeUnsafe(item.at)),
        })
      : undefined,
  subscriptions: ({ props: { item }, model }) => [
    model.arriving !== null &&
      item._tag === "AssistantMessage" &&
      !item.streaming &&
      Subscription.make(
        "arrival",
        Stream.fromEffect(Effect.as(Effect.sleep(ARRIVED_AFTER), TimelineItemMessage.FinishedArrival())),
      ),
    item._tag === "ToolCall" &&
      model.toolCallOpen &&
      hasHighlightedToolInput(parsedToolCall(item)) &&
      Subscription.make(
        "highlights",
        highlightUpdates().pipe(Stream.map((highlighted) => TimelineItemMessage.Highlighted({ highlighted }))),
      ),
  ],
  update: {
    ToggledToolCall: ($, { open }) => $.evolve({ toolCallOpen: open }),
    ReceivedText: ($, piece) => $.evolve({ arriving: arrive($.model.arriving, piece) }),
    FinishedArrival: ($) => $.evolve({ arriving: null }),
    Highlighted: ($, { highlighted }) => $.evolve({ highlighted }),
    ClickedSubagent: ($, { toolUseId }) => $.emit(TimelineItemEvents.OpenedSubagent({ toolUseId })),
    ClickedDelegate: ($, { threadId }) => $.emit(TimelineItemEvents.OpenedDelegate({ threadId })),
    ClickedThread: ($, { threadId }) => $.emit(TimelineItemEvents.OpenedThread({ threadId })),
    ClickedFile: ($, { reference }) => $.emit(TimelineItemEvents.OpenedFile({ reference })),
    ClickedChanges: ($, place) => $.emit(TimelineItemEvents.OpenedChanges(place)),
    Forwarded: ($, reply) => $.emit(TimelineItemEvents.Forwarded(reply)),
    ClickedRewind: ($) => {
      const { item } = $.props;
      return item._tag === "UserMessage"
        ? $.emit(TimelineItemEvents.RequestedRewind({ turnId: item.turnId, text: item.text }))
        : $.model;
    },
  },
  view: (h, model) => TimelineEntry(h, h.props, model, h.reads.lang),
});

const TimelineEntry = (
  h: Html.H<TimelineItemMessage>,
  {
    item,
    provider,
    cwd,
    step,
    summary,
    note = false,
    mentionable,
    threads = [],
    terminals = [],
    files = [],
    threadId,
    ofLead,
    rewindable,
    archived = false,
    project,
  }: {
    readonly item: TimelineItem;
    readonly provider: ProviderKind;
    readonly cwd: string;
    readonly step?: string | undefined;
    readonly summary?: TurnSummaryItem | undefined;
    readonly note?: boolean | undefined;
    readonly mentionable: ReadonlyArray<ComposerAgent>;
    readonly threads?: ReadonlyArray<ThreadName> | undefined;
    readonly terminals?: ReadonlyArray<TerminalName> | undefined;
    readonly files?: ReadonlyArray<FileReference> | undefined;
    readonly threadId?: string | undefined;
    readonly ofLead?: boolean | undefined;
    readonly rewindable?: boolean | undefined;
    readonly archived?: boolean | undefined;
    readonly project?: TimelineProject | undefined;
  },
  { toolCallOpen, arriving }: { readonly toolCallOpen: boolean; readonly arriving: ArrivingText | null },
  language?: Language,
) => {
  switch (item._tag) {
    case "UserMessage":
      return item.gitAction !== undefined
        ? GitActionMessage(h, { props: { action: item.gitAction, prompt: item.text, fromApp: item.fromApp } })
        : UserMessage(h, item, provider, {
            mentionable,
            threads,
            terminals,
            onOpenThread: (threadId) => TimelineItemMessage.ClickedThread({ threadId }),
            onRewind: rewindable === true ? TimelineItemMessage.ClickedRewind() : undefined,
            onOpenLead:
              project === undefined ? undefined : TimelineItemMessage.ClickedThread({ threadId: project.leadId }),
            language,
          });
    case "Thinking":
      return Thought(h, item, language);
    case "AssistantMessage":
      return note
        ? Note(h, item, { files, arriving })
        : AssistantMessage(h, item, { provider, files, summary, archived, threadId, ofLead, arriving, language });
    case "ToolCall":
      return isSubagentCall(item)
        ? SubagentLine(h, {
            item,
            step,
            onPress: TimelineItemMessage.ClickedSubagent({ toolUseId: item.toolUseId }),
            language,
          })
        : ToolCallFold(h, item, cwd, toolCallOpen, language);
    case "TurnSummary":
      return TurnSummary(h, item, { archived, language });
    case "ErrorNotice":
      return ErrorNotice(h, item);
    case "SessionRebuilt":
      return SessionRebuiltNotice(h, language);
    case "McpServersUnavailable":
      return McpServersUnavailableNotice(h, item, language);
    case "ContextCompacted":
      return CompactedDivider(h, item, language);
    case "Delegate":
      return DelegateLine(h, {
        props: { item, model: mentionedName(mentionable, item.delegate), cwd },
        onEmit: { Opened: ({ threadId }) => TimelineItemMessage.ClickedDelegate({ threadId }) },
      });
    case "DelegateReport":
      return DelegateReportLine(h, {
        item,
        onPress: TimelineItemMessage.ClickedDelegate({ threadId: item.report.threadId }),
        language,
      });
    case "UsageNote":
      return UsageNoteDivider(h, item, language);
    case "ThreadsProposed":
      return ThreadProposalNoDeps(h, {
        props: { note: item.note, threads: item.threads, project },
        onEmit: { OpenedThread: ({ threadId }) => TimelineItemMessage.ClickedThread({ threadId }) },
      });
    case "ActionsProposed":
      return ActionProposalNoDeps(h, {
        props: { note: item.note, actions: item.actions, project },
      });
    case "ProjectNote":
      return ProjectNote(h, item.message, {
        threads: project?.threads ?? [],
        onOpenThread: (threadId) => TimelineItemMessage.ClickedThread({ threadId }),
        language,
      });
    case "PatrolReport":
      return PatrolReport(h, item.text, language);
  }
};

/** `span`: the loading icon and what is under way. */
const RunningMark = <M>(h: Html.H<M>, label: string) =>
  h.span
    .class("shrink-0 inline-flex items-center gap-1.5 text-2xs text-tx-2")
    .children(LoadingIcon(h, { size: 12 }).class("text-cy"), label);

/** Who sent a message for the user; null if they did themselves. */
const senderLabel = (
  { fromThread, fromApp, delegated, request }: UserMessageItem,
  fromLead: boolean,
  language?: Language,
): string | null => {
  const tr = t(language);
  if (request !== undefined) return tr("project.requestFromLead");
  if (fromLead) return tr("project.fromLead");
  if (delegated === true) return tr("thread.delegatedRequest");
  if (fromApp !== undefined) return tr("thread.fromApp", { app: fromApp });
  return fromThread !== undefined ? tr("thread.otherAgent") : null;
};

/**
 * The user's message and its files, in a card at the right. One that an agent sent says so. That of a project's lead
 * (`onOpenLead`) is Markdown, a press on whom it is from goes there, and what it asks for ends with what tells that it
 * is done.
 *
 * ```
 * article
 * ├─ div card
 * └─ UserMessageFooter
 * ```
 */
const UserMessage = <M>(
  h: Html.H<M>,
  item: UserMessageItem,
  provider: ProviderKind,
  {
    onRewind,
    onOpenLead,
    ...names
  }: Names<M> & { readonly onRewind?: M | undefined; readonly onOpenLead?: M | undefined },
) => {
  const tr = t(names.language);
  const sender = senderLabel(item, onOpenLead !== undefined, names.language);
  return h.article.class("group/entry flex flex-col items-end", userEntryClass).children(
    h.div.class("max-w-full", userCardClass).children(
      h.span
        .attr("data-testid", "msg-role")
        .class(sender !== null ? "block mb-1 text-xs text-tx-2" : "sr-only")
        .children(
          onOpenLead !== undefined
            ? Button(h, { onPress: onOpenLead })
                .class("rounded-lg cursor-pointer hover:text-tx", focusRingClass)
                .children(sender)
            : (sender ?? tr("thread.you")),
        ),
      item.attachments.length > 0 &&
        h.ul
          .attr("aria-label", tr("thread.attachmentsLabel"))
          .class("flex flex-wrap items-end gap-2 pt-1 pb-1.5")
          .children(
            item.attachments.map((attachment) =>
              h.li.key(attachment.id).class("max-w-full").children(AttachmentView(h, attachment)),
            ),
          ),
      item.text !== "" &&
        (onOpenLead === undefined ? UserText(h, item.text, provider, names) : renderMarkdown(h, item.text)),
      item.request !== undefined &&
        item.request.doneWhen !== "" &&
        h.div
          .class("mt-2 pt-2 border-t border-ui text-sm")
          .children(
            h.span.class("block mb-1 text-xs text-tx-2").children(tr("project.doneWhen")),
            renderMarkdown(h, item.request.doneWhen),
          ),
    ),
    UserMessageFooter(h, item, onRewind, names.language),
  );
};

/**
 * What the pointer on a user's message shows below its card. The buttons are at the card's end, as those of a reply are
 * at its start. With `onRewind`, one of them takes the thread back to before the message.
 *
 * ```
 * div user-message-footer
 * ├─ time
 * └─ span
 *    ├─ RewindButton
 *    └─ CopyMessageButton (with any text)
 * ```
 */
const UserMessageFooter = <M>(
  h: Html.H<M>,
  { text, at }: UserMessageItem,
  onRewind: M | undefined,
  language?: Language,
) =>
  h.div
    .attr("data-testid", "user-message-footer")
    .class("min-h-7", messageFooterClass)
    .children(
      h.time.attr("datetime", at).children(clockTime(new Date(at), language)),
      h.span
        .class("inline-flex gap-1 -mx-1.75")
        .children(
          onRewind !== undefined && RewindButton(h, onRewind, language),
          text !== "" && CopyMessageButton(h, { key: "copy", props: { text } }),
        ),
    );

const RewindButton = <M>(h: Html.H<M>, onPress: M, language?: Language) => {
  const label = t(language)("thread.rewindHere");
  return withTip(h, {
    key: "rewind",
    label,
    side: "top",
    trigger: Button(h, { onPress })
      .attr("aria-label", label)
      .class(iconButtonClass(), "shrink-0")
      .children(BackIcon(h)),
  });
};

/**
 * `div`: what the user wrote, with a chip for the skill it starts with and for each model, thread and terminal it
 * names, and a rule beside each passage it quotes.
 */
const UserText = <M>(h: Html.H<M>, text: string, provider: ProviderKind, names: Names<M>) => {
  const parts = parseQuotes(text);
  return parts.some(({ quoted }) => quoted)
    ? h.div
        .class("flex flex-col gap-2 leading-[1.55]")
        .children(
          parts.map(({ quoted, text }, index) =>
            quoted
              ? Quote(h, text, names)
              : h.div
                  .class("whitespace-pre-wrap wrap-anywhere")
                  .children(index === 0 ? SkillText(h, text, provider, names) : MentionText(h, text, names)),
          ),
        )
    : h.div.class("whitespace-pre-wrap wrap-anywhere leading-[1.55]").children(SkillText(h, text, provider, names));
};

/** A passage that a message quotes: a reply forwarded from another thread, what was selected in a terminal, or any other. */
const Quote = <M>(h: Html.H<M>, passage: string, names: Names<M>) => {
  const forwarded = parseForwardedReply(passage);
  if (forwarded !== null) return ForwardedQuote(h, forwarded, names);
  const selected = parseTerminalPassage(passage);
  if (selected !== null) return TerminalQuote(h, selected, names);
  return h.blockquote.class("text-sm whitespace-pre-wrap wrap-anywhere", quoteClass).children(passage);
};

/** The start of a message, with the skill it runs, if any, as a chip. */
const SkillText = <M>(h: Html.H<M>, text: string, provider: ProviderKind, names: Names<M>) => {
  const skill = parseSkill(text);
  return skill === null
    ? MentionText(h, text, names)
    : [SkillChip(h, skill.name, provider), ...MentionText(h, skill.rest, names)];
};

/**
 * `span`: a skill as the composer draws it (`MentionChip.swift`), the provider's logo and the name. Its slash takes no
 * room, but is there for what is copied and for screen readers.
 */
const SkillChip = <M>(h: Html.H<M>, name: string, provider: ProviderKind) =>
  h.span
    .attrs({ "data-testid": "skill-chip", title: `/${name}` })
    .class(chipClass("skill"))
    .children(
      ProviderLogo(h, provider, { size: "12px" }),
      h.span.class(chipNameClass).children(h.span.class("text-[0px] leading-none").children("/"), name),
    );

/** `div`: the bulb icon and the thought, marked while it streams. */
const Thought = <M>(h: Html.H<M>, item: ThinkingItem, language?: Language) => {
  const tr = t(language);
  return h.div
    .class("flex items-start gap-2 px-2 text-sm text-tx-2")
    .children(
      h.span.attr("aria-hidden", "true").class("shrink-0 inline-flex h-5 items-center").children(ThoughtIcon(h)),
      h.span.class("sr-only").children(tr("thread.thoughtProcess")),
      item.text !== "" && h.div.class("min-w-0 leading-5 whitespace-pre-wrap wrap-anywhere").children(item.text),
      item.streaming &&
        h.span.class("ml-auto shrink-0 inline-flex h-5").children(RunningMark(h, tr("activity.thinkingRunning"))),
    );
};

/** `div`: a note as Markdown, at the place and in the size of a reply unless what it is in sets another. */
const Note = (
  h: Html.H<TimelineItemMessage>,
  item: AssistantMessageItem,
  { files, arriving }: { readonly files: ReadonlyArray<FileReference>; readonly arriving: ArrivingText | null },
) =>
  h.div
    .attr("data-testid", "note")
    .class("px-2")
    .children(ReplyText(h, item, files, arriving));

/** What the agent wrote, whose last words come in for a moment longer than it is written (`arriving`). */
const ReplyText = (
  h: Html.H<TimelineItemMessage>,
  item: AssistantMessageItem,
  files: ReadonlyArray<FileReference>,
  arriving: ArrivingText | null,
) =>
  renderReply(
    h,
    item.text,
    { files, onOpen: (reference) => TimelineItemMessage.ClickedFile({ reference }) },
    arriving,
  ).attr(COMMENTABLE, "");

/** `article`: the agent's (or a subagent's) reply as Markdown, straight on the page, and its footer once it is written. */
const AssistantMessage = (
  h: Html.H<TimelineItemMessage>,
  item: AssistantMessageItem,
  {
    provider,
    files,
    summary,
    archived,
    threadId,
    ofLead,
    arriving,
    language,
  }: {
    readonly provider: ProviderKind;
    readonly files: ReadonlyArray<FileReference>;
    readonly summary: TurnSummaryItem | undefined;
    readonly archived: boolean;
    readonly threadId: string | undefined;
    readonly ofLead: boolean | undefined;
    /** How its last words come in, for a moment longer than it is written. */
    readonly arriving: ArrivingText | null;
    readonly language?: Language | undefined;
  },
) => {
  const tr = t(language);
  return (
    h.article
      // A brief one was a note until now.
      .attr(IN_PLACE, item.streaming || isBrief(item) ? "" : undefined)
      .class("group/entry px-2 py-1")
      .children(
        h.span
          .attr("data-testid", "msg-role")
          .class("sr-only")
          .children(item.parentToolUseId !== null ? tr("thread.subagent") : providerLabel(provider)),
        item.text !== "" && ReplyText(h, item, files, arriving),
        (item.streaming || arriving !== null) &&
          h.div
            .key("writing")
            .attr("aria-hidden", item.streaming ? undefined : "true")
            .class(
              "mt-1.5 flex transition-opacity duration-250 motion-reduce:transition-none",
              // Over the footer, which has its place by then.
              !item.streaming && "absolute opacity-0",
            )
            .children(RunningMark(h, tr("thread.streamingOutput"))),
        !item.streaming && item.text !== "" && summary !== undefined && FilesOfTurn(h, summary, archived),
        !item.streaming &&
          item.text !== "" &&
          MessageFooter(h, {
            key: "footer",
            props: { text: item.text, at: item.at, threadId, ofLead, summary },
            onEmit: { Forwarded: (reply) => TimelineItemMessage.Forwarded(reply) },
          }),
      )
  );
};

/** `TurnChanges`: which files the turn changed. */
const FilesOfTurn = (h: Html.H<TimelineItemMessage>, { turnId, changes }: TurnSummaryItem, archived: boolean) =>
  TurnChanges(h, {
    key: "changes",
    props: { changes, archived },
    onEmit: {
      OpenedChanges: ({ file }) => TimelineItemMessage.ClickedChanges({ turnId, file }),
      OpenedFile: ({ file }) => TimelineItemMessage.ClickedFile({ reference: { text: file, file, lines: null } }),
    },
  });

/** The icon of a tool call, by what it does. */
const toolIcon = (tag: ParsedToolInput["_tag"]): IconView => {
  switch (tag) {
    case "Bash":
      return CommandIcon;
    case "Edit":
    case "Patch":
    case "Write":
    case "NotebookEdit":
      return EditIcon;
    case "Read":
      return ReadIcon;
    case "Grep":
    case "Glob":
      return SearchIcon;
    case "WebFetch":
    case "WebSearch":
      return WebIcon;
    case "Agent":
      return AgentIcon;
    case "Todo":
    case "TaskCreate":
    case "TaskUpdate":
      return TodoIcon;
    case "AskQuestion":
      return QuestionIcon;
    case "Artifact":
      return ArtifactIcon;
    case "Project":
      return ProjectToolIcon;
    case "Raw":
      return ToolIcon;
  }
};

/**
 * ```
 * div tool-call (Collapsible root)
 * ├─ button (trigger)  ToolCallSummary
 * └─ div (panel, while open)  ToolCallBody
 * ```
 */
const ToolCallFold = (
  h: Html.H<TimelineItemMessage>,
  item: ToolCallItem,
  cwd: string,
  open: boolean,
  language?: Language,
) => {
  const parsed = parsedToolCall(item);
  return Collapsible(h, {
    props: { open },
    onEmit: {
      Toggled: ({ open }) => TimelineItemMessage.ToggledToolCall({ open }),
      Settled: () => undefined,
    },
    view: (fold) =>
      fold
        .root(h.div.attrs({ "data-testid": "tool-call", [FOLD]: "" }).class("group/fold px-2"))
        .children(
          fold.trigger(h.button.class(foldLineClass)).children(ToolCallSummary(h, item, parsed, cwd, language)),
          fold.panel(h.div.class(foldPanelClass))?.children(ToolCallBody(h, item, parsed, cwd, language)),
        ),
  });
};

/**
 * ```
 * div tool-body
 * ├─ div input  renderToolInput
 * └─ div output  ToolCallOutput
 * ```
 */
const ToolCallBody = <M>(
  h: Html.H<M>,
  item: ToolCallItem,
  parsed: ParsedToolInput,
  cwd: string,
  language?: Language,
) => {
  const sources = toolSources(item, parsed, cwd, language);
  return h.div
    .class("flex flex-col gap-2 pt-1.5 pb-1 pl-5.5")
    .children(
      parsed._tag === "Raw" && h.div.class("text-2xs text-tx-2").children(t(language)("thread.input")),
      h.div
        .attr(COMMENTABLE, sources.input)
        .children(renderToolInput(h, { inputJson: item.inputJson, cwd, parsed, language })),
      item.output !== null &&
        h.div.attr(COMMENTABLE, sources.output).children(ToolCallOutput(h, item.output, item, language)),
    );
};

/** Icon, what the call does and to what, line counts, then the chevron; the status only while it runs or once it failed. */
const ToolCallSummary = <M>(
  h: Html.H<M>,
  item: ToolCallItem,
  parsed: ParsedToolInput,
  cwd: string,
  language?: Language,
) => {
  const subject = toolSubject(item, parsed, cwd, language);
  return [
    h.span.attr("aria-hidden", "true").class("shrink-0 inline-flex").children(toolIcon(parsed._tag)(h)),
    h.span.class("shrink-0 text-tx").children(toolVerb(parsed, language).done),
    subject !== null &&
      h.span
        .attr("data-testid", "tool-summary-preview")
        .attr("title", subject)
        .class("min-w-0 truncate")
        .children(subject),
    parsed._tag === "Edit" && LineStats(h, { additions: parsed.totalAdditions, deletions: parsed.totalDeletions }),
    h.span.attr("aria-hidden", "true").class(foldChevronClass).children(ChevronIcon(h)),
    ToolCallStatus(h, item.status, language),
  ];
};

/** A call that completed needs no mark, so its status is for screen readers only. */
const ToolCallStatus = <M>(h: Html.H<M>, status: ToolCallItem["status"], language?: Language) => {
  const label = toolCallStatusLabel(status, language);
  switch (status) {
    case "running":
      return h.span.class("ml-auto shrink-0 inline-flex").children(RunningMark(h, label));
    case "completed":
      return h.span.class("sr-only").children(label);
    case "error":
      return h.span.class("ml-auto shrink-0 text-xs text-re-tx").children(label);
    case "interrupted":
      return h.span.class("ml-auto shrink-0 text-xs text-tx-2").children(label);
  }
};

/**
 * `div`: how the turn ended, unless it completed, with its figures while the pointer is on it, its error, and which files
 * it changed. A turn that completed with a reply has all of it below the reply instead.
 */
const TurnSummary = (
  h: Html.H<TimelineItemMessage>,
  item: TurnSummaryItem,
  { archived, language }: { readonly archived: boolean; readonly language?: Language | undefined },
) =>
  h.div
    .class("group/entry px-2 text-sm text-tx-2")
    .children(
      h.div
        .class("flex items-center gap-2.5 min-h-5")
        .children(
          item.status !== "completed" && h.span(turnStatusLabel(item.status, language)),
          h.span
            .class("inline-flex items-center gap-2.5 text-xs tabular-nums", shownOnEntryHoverClass)
            .children(TurnFigures(h, item, language)),
        ),
      item.error !== null &&
        h.p.attr("role", "alert").class("mt-2 py-2 px-3 wrap-anywhere", errorNoticeClass).children(item.error),
      FilesOfTurn(h, item, archived),
    );

const ErrorNotice = <M>(h: Html.H<M>, item: ErrorNoticeItem) =>
  h.div.attr("role", "alert").class("py-2 px-3 wrap-anywhere", errorNoticeClass).children(item.message);

/** `div`: the agent was given the conversation again, so it may have lost some of the details. */
const SessionRebuiltNotice = <M>(h: Html.H<M>, language?: Language) =>
  h.div.class("px-2 text-sm text-tx-2").children(t(language)("thread.sessionRebuilt"));

/** `div`: a line for those that wait for the user to sign in, and one for each that failed. */
const McpServersUnavailableNotice = <M>(h: Html.H<M>, { servers }: McpServersUnavailableItem, language?: Language) => {
  const tr = t(language);
  const names = servers.filter(({ needsSignIn }) => needsSignIn).map(({ name }) => name);
  const failed = servers.filter(({ needsSignIn }) => !needsSignIn);
  return h.div.class("flex flex-col gap-1 px-2 text-sm text-tx-2 wrap-anywhere").children(
    names.length > 0 && h.p(tr("thread.mcpNeedsSignIn", { names: names.join(", ") })),
    failed.map(({ name, error }) =>
      h.p.key(name).children([tr("thread.mcpFailed", { name }), error].filter((part) => part !== null).join(": ")),
    ),
  );
};

/** `div`: a line across the column, where the agent began to go by a summary. */
const CompactedDivider = <M>(h: Html.H<M>, { beforeTokens, afterTokens }: ContextCompactedItem, language?: Language) =>
  h.div
    .class("flex items-center gap-2.5 py-1 text-xs text-tx-2")
    .children(
      h.div.attr("aria-hidden", "true").class(dividerLineClass),
      h.span(t(language)("thread.compacted")),
      afterTokens !== null &&
        h.span.class("tabular-nums").children(`${formatTokens(beforeTokens)} → ${formatTokens(afterTokens)}`),
      h.div.attr("aria-hidden", "true").class(dividerLineClass),
    );

/** `div`: a line across the column, where the agent was told to stop on account of the user's plan, or to go on. */
const UsageNoteDivider = <M>(h: Html.H<M>, { note }: UsageNoteItem, language?: Language) =>
  h.div
    .attr("data-testid", "usage-note")
    .class("flex items-center gap-2.5 px-2 py-1 text-xs", note._tag === "Reached" ? "text-or-tx" : "text-tx-2")
    .children(
      (note._tag === "Reached" ? StoppedIcon : ContinuedIcon)(h).class("shrink-0"),
      h.span(usageNoteText(note, language)),
      h.div.attr("aria-hidden", "true").class(dividerLineClass),
    );

const usageNoteText = (note: UsageNote, language?: Language): string => {
  const tr = t(language);
  switch (note._tag) {
    case "Reached":
      return tr("usageStop.reachedLine", { window: usageWindowName(note.window, language), percent: note.remaining });
    case "Reset":
      return note.window === null
        ? tr("usageStop.resetLineAny")
        : tr("usageStop.resetLine", { window: usageWindowName(note.window, language) });
    case "Continued":
      return tr("usageStop.continuedLine");
  }
};

const dividerLineClass = "flex-1 h-px bg-ui-2";
