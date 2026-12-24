import { Schema } from "effect";
import { UiSchema, type View } from "effect/ui";
import { Html } from "effect/ui/html";
import { parseQuotes, ProviderKind } from "@hiramake/protocol";
import { type ParsedToolInput, summarizeToolInput } from "../../parsers/ToolCallParser";
import {
  type AssistantMessageItem,
  type ErrorNoticeItem,
  type ThinkingItem,
  TimelineItem,
  type ToolCallItem,
  toolCallStatusLabel,
  type TurnSummaryItem,
  turnStatusLabel,
  type UserMessageItem,
} from "../../state/Timeline";
import { providerLabel } from "../../state/WorkspaceState";
import { COMMENTABLE } from "../comment/lib/commentable";
import { AttachmentView } from "./AttachmentView";
import { GitActionMessage } from "./GitActionMessage";
import { renderMarkdown } from "./MarkdownView";
import { ToolCallOutput } from "./ToolCallOutput";
import { renderToolInput } from "./ToolCallView";
import { defineIcon, type IconView } from "../icon/Icon";
import { badgeClass } from "../kit/lib/styles";
import { parsedToolCall, toolSources, toolSubject, toolVerb } from "./lib/activity";
import {
  foldChevronMotionClass,
  foldContentClass,
  quoteClass,
  runningDotClass,
  userCardClass,
} from "./lib/styles";
import brainSvg from "@tabler/icons/outline/brain.svg" with { type: "text" };
import questionSvg from "@tabler/icons/outline/message-question.svg" with { type: "text" };
import pencilSvg from "@tabler/icons/outline/pencil.svg" with { type: "text" };
import worldSvg from "@tabler/icons/outline/world.svg" with { type: "text" };
import chevronRightSvg from "@tabler/icons/outline/chevron-right.svg" with { type: "text" };
import fileSvg from "@tabler/icons/outline/file.svg" with { type: "text" };
import searchSvg from "@tabler/icons/outline/search.svg" with { type: "text" };
import sparklesSvg from "@tabler/icons/outline/sparkles.svg" with { type: "text" };
import listCheckSvg from "@tabler/icons/outline/list-check.svg" with { type: "text" };
import terminal2Svg from "@tabler/icons/outline/terminal-2.svg" with { type: "text" };
import toolSvg from "@tabler/icons/outline/tool.svg" with { type: "text" };

const ChevronIcon = defineIcon(chevronRightSvg, { size: 12, strokeWidth: 2 });
const ThoughtIcon = defineIcon(brainSvg, { size: 14 });
const CommandIcon = defineIcon(terminal2Svg, { size: 14 });
const EditIcon = defineIcon(pencilSvg, { size: 14 });
const ReadIcon = defineIcon(fileSvg, { size: 14 });
const SearchIcon = defineIcon(searchSvg, { size: 14 });
const WebIcon = defineIcon(worldSvg, { size: 14 });
const AgentIcon = defineIcon(sparklesSvg, { size: 14 });
const TodoIcon = defineIcon(listCheckSvg, { size: 14 });
const QuestionIcon = defineIcon(questionSvg, { size: 14 });
const ToolIcon = defineIcon(toolSvg, { size: 14 });

const errorNoticeClass = "py-2 px-3 rounded-xl bg-re-bg border border-re-ui text-re-tx text-sm wrap-anywhere";

/** The chevron that closes a tool call's `<summary>`: shown on hover, and turned down while its `group/fold` is open. */
const foldChevronClass = `${foldChevronMotionClass} group-hover/fold:opacity-100 group-open/fold:opacity-100 group-open/fold:rotate-90`;

export const TimelineItemMessage = UiSchema.TaggedEnum({
  ToggledToolCall: { open: Schema.Boolean },
});
export type TimelineItemMessage = typeof TimelineItemMessage.Type;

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
  }),
  model: Schema.Struct({ toolCallOpen: Schema.Boolean }),
  message: TimelineItemMessage,
}).make({
  init: () => ({ toolCallOpen: false }),
  update: {
    ToggledToolCall: ($, { open }) => $.evolve({ toolCallOpen: open }),
  },
  view: (h, { toolCallOpen }) => TimelineEntry(h, h.props.item, h.props.provider, h.props.cwd, toolCallOpen),
});

const TimelineEntry = (
  h: Html.H<TimelineItemMessage>,
  item: TimelineItem,
  provider: ProviderKind,
  cwd: string,
  toolCallOpen: boolean,
) => {
  switch (item._tag) {
    case "UserMessage":
      return item.gitAction !== undefined
        ? GitActionMessage(h, { props: { action: item.gitAction, prompt: item.text } })
        : UserMessage(h, item);
    case "Thinking":
      return SubagentIndent(h, item.parentToolUseId, Thought(h, item));
    case "AssistantMessage":
      return SubagentIndent(h, item.parentToolUseId, AssistantMessage(h, item, provider));
    case "ToolCall":
      return SubagentIndent(h, item.parentToolUseId, ToolCallFold(h, item, cwd, toolCallOpen));
    case "TurnSummary":
      return TurnSummary(h, item);
    case "ErrorNotice":
      return ErrorNotice(h, item);
    case "SessionRebuilt":
      return SessionRebuiltNotice(h);
  }
};

/** Indents what a subagent did behind a purple rule; the agent's own work stays as it is. */
const SubagentIndent = <M, E extends View.Input<M, unknown>>(
  h: Html.H<M>,
  parentToolUseId: string | null,
  content: E,
) => (parentToolUseId === null ? content : h.div.class("ml-3.5 pl-2.5 border-l border-pu-ui").children(content));

/** `span`: a pulsing dot and what is under way. */
const RunningMark = <M>(h: Html.H<M>, label: string) =>
  h.span
    .class("shrink-0 inline-flex items-center gap-1.5 text-2xs text-tx-2")
    .children(h.span.attr("aria-hidden", "true").class(runningDotClass), label);

/** `article`: the user's message and its files, in a card as wide as the column. */
const UserMessage = <M>(h: Html.H<M>, item: UserMessageItem) =>
  h.article.class(userCardClass).children(
    h.span.attr("data-testid", "msg-role").class("sr-only").children("あなた"),
    item.attachments.length > 0 &&
      h.ul
        .attr("aria-label", "添付ファイル")
        .class("flex flex-wrap items-end gap-2 pt-1 pb-1.5")
        .children(
          item.attachments.map((attachment) =>
            h.li
              .key(attachment.id)
              .class("max-w-full")
              .children(AttachmentView(h, attachment)),
          ),
        ),
    item.text !== "" && UserText(h, item.text),
  );

/** `div`: what the user wrote, with a rule beside each passage it quotes. */
const UserText = <M>(h: Html.H<M>, text: string) => {
  const parts = parseQuotes(text);
  return parts.some(({ quoted }) => quoted)
    ? h.div
        .class("flex flex-col gap-2 leading-[1.55]")
        .children(
          parts.map(({ quoted, text }) =>
            quoted
              ? h.blockquote.class("text-sm", quoteClass).children(text)
              : h.div.class("whitespace-pre-wrap wrap-anywhere").children(text),
          ),
        )
    : h.div.class("whitespace-pre-wrap wrap-anywhere leading-[1.55]").children(text);
};

/** `div`: the brain icon and the thought, marked while it streams. */
const Thought = <M>(h: Html.H<M>, item: ThinkingItem) =>
  h.div.class("flex items-start gap-2 px-2 text-sm text-tx-2").children(
    h.span.attr("aria-hidden", "true").class("shrink-0 inline-flex h-5 items-center").children(ThoughtIcon(h)),
    h.span.class("sr-only").children(item.parentToolUseId !== null ? "Subagent の思考" : "思考プロセス"),
    item.text !== "" && h.div.class("min-w-0 leading-5 whitespace-pre-wrap wrap-anywhere").children(item.text),
    item.streaming && h.span.class("ml-auto shrink-0 inline-flex h-5").children(RunningMark(h, "思考中")),
  );

/** `article`: the agent's (or a subagent's) reply as Markdown, straight on the page. */
const AssistantMessage = <M>(h: Html.H<M>, item: AssistantMessageItem, provider: ProviderKind) => {
  const isSubagent = item.parentToolUseId !== null;
  return h.article.class("px-2 py-1").children(
    h.span
      .attr("data-testid", "msg-role")
      .class(isSubagent ? "block mb-1 text-xs text-pu-tx" : "sr-only")
      .children(isSubagent ? "Subagent" : providerLabel(provider)),
    item.text !== "" && renderMarkdown(h, item.text).attr(COMMENTABLE, ""),
    item.streaming && h.div.class("mt-1.5 flex").children(RunningMark(h, "出力中")),
  );
};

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
      return TodoIcon;
    case "AskQuestion":
      return QuestionIcon;
    case "Raw":
      return ToolIcon;
  }
};

/**
 * ```
 * details tool-call
 * ├─ summary  ToolCallSummary
 * └─ ToolCallBody (while open)
 * ```
 */
const ToolCallFold = (h: Html.H<TimelineItemMessage>, item: ToolCallItem, cwd: string, open: boolean) => {
  const parsed = parsedToolCall(item);
  return h.details
    .attr("data-testid", "tool-call")
    .class("group/fold px-2", foldContentClass)
    .open(open)
    .on("toggle", ({ open }) => TimelineItemMessage.ToggledToolCall({ open }))
    .children(ToolCallSummary(h, item, parsed, cwd), open && ToolCallBody(h, item, parsed, cwd));
};

/**
 * ```
 * div tool-body
 * ├─ div input  renderToolInput
 * └─ div output  ToolCallOutput
 * ```
 */
const ToolCallBody = <M>(h: Html.H<M>, item: ToolCallItem, parsed: ParsedToolInput, cwd: string) => {
  const sources = toolSources(item, parsed, cwd);
  return h.div.class("flex flex-col gap-2 pt-1.5 pb-1 pl-5.5").children(
    parsed._tag === "Raw" && h.div.class("text-2xs text-tx-2").children("入力"),
    h.div.attr(COMMENTABLE, sources.input).children(
      renderToolInput(h, {
        toolName: item.name,
        inputJson: item.inputJson,
        cwd,
        parsed,
      }),
    ),
    item.output !== null && h.div.attr(COMMENTABLE, sources.output).children(ToolCallOutput(h, item.output, item)),
  );
};

/** Icon, what the call does and to what, line counts, then the chevron; the status only while it runs or once it failed. */
const ToolCallSummary = <M>(h: Html.H<M>, item: ToolCallItem, parsed: ParsedToolInput, cwd: string) => {
  const { additions, deletions } = summarizeToolInput(parsed, cwd);
  const subject = toolSubject(item, parsed, cwd);
  return h.summary.class("flex items-center gap-2 min-h-5 cursor-pointer text-sm text-tx-2 hover:text-tx").children(
    h.span.attr("aria-hidden", "true").class("shrink-0 inline-flex").children(toolIcon(parsed._tag)(h)),
    item.parentToolUseId !== null &&
      h.span.attr("data-testid", "badge-subagent").class("shrink-0", badgeClass("subagent")).children("subagent"),
    h.span.class("shrink-0 text-tx").children(toolVerb(parsed._tag).done),
    subject !== null &&
      h.span
        .attr("data-testid", "tool-summary-preview")
        .attr("title", subject)
        .class("min-w-0 truncate")
        .children(subject),
    additions !== null &&
      additions > 0 &&
      h.span.class("shrink-0 text-gr-tx text-xs tabular-nums").children(`+${additions}`),
    deletions !== null &&
      deletions > 0 &&
      h.span.class("shrink-0 text-re-tx text-xs tabular-nums").children(`-${deletions}`),
    h.span.attr("aria-hidden", "true").class(foldChevronClass).children(ChevronIcon(h)),
    ToolCallStatus(h, item.status),
  );
};

/** A finished call needs no mark, so its status is for screen readers only. */
const ToolCallStatus = <M>(h: Html.H<M>, status: ToolCallItem["status"]) => {
  const label = toolCallStatusLabel(status);
  switch (status) {
    case "running":
      return h.span.class("ml-auto shrink-0 inline-flex").children(RunningMark(h, label));
    case "completed":
      return h.span.class("sr-only").children(label);
    case "error":
      return h.span.class("ml-auto shrink-0 text-xs text-re-tx").children(label);
  }
};

/** `div`: status · duration · cost, and the turn's error. */
const TurnSummary = <M>(h: Html.H<M>, item: TurnSummaryItem) => {
  const parts: Array<string> = [turnStatusLabel(item.status)];
  if (item.durationMs !== null) parts.push(`${(item.durationMs / 1000).toFixed(1)}s`);
  if (item.costUsd !== null) parts.push(`$${item.costUsd.toFixed(4)}`);
  return h.div
    .class("px-2 text-sm text-tx-2 tabular-nums")
    .children(
      h.span(parts.join(" · ")),
      item.error !== null && h.p.attr("role", "alert").class("mt-2", errorNoticeClass).children(item.error),
    );
};

const ErrorNotice = <M>(h: Html.H<M>, item: ErrorNoticeItem) =>
  h.div.attr("role", "alert").class(errorNoticeClass).children(item.message);

/** `div`: the agent was given the conversation again, so it may have lost some of the details. */
const SessionRebuiltNotice = <M>(h: Html.H<M>) =>
  h.div
    .class("px-2 text-sm text-tx-2")
    .children("エージェント側に会話の記録が残っていなかったため、保存済みの履歴を渡して再開しました。");
