import { Schema } from "effect";
import { AsyncResult } from "effect/reactivity";
import { Command, UiSchema, type View } from "effect/ui";
import { Html, HtmlCommand } from "effect/ui/html";
import { ProviderKind } from "@hiramake/protocol";
import { type ParsedToolInput, parseToolInput, summarizeToolInput } from "../../parsers/ToolCallParser";
import { LiveThread } from "../../state/LiveThread";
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
import { AttachmentView } from "./AttachmentView";
import { renderMarkdown } from "./MarkdownView";
import { ToolCallOutput } from "./ToolCallOutput";
import { renderToolInput } from "./ToolCallView";
import { defineIcon, type IconView } from "../icon/Icon";
import { CenterState, LoadingState } from "../kit/CenterState";
import { badgeClass } from "../kit/lib/styles";
import { threadColumnClass } from "./lib/styles";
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

/** A `<details>` fold, whose content fades in as it opens and out as it closes. */
const foldClass =
  "group/fold details-content:transition-[opacity,content-visibility] details-content:transition-discrete details-content:duration-250 details-content:ease-smooth-out motion-reduce:details-content:transition-none not-open:details-content:opacity-0";

/** The chevron that closes a `<summary>`: shown on hover, and turned down while its `group/fold` is open. */
const foldChevronClass =
  "shrink-0 inline-flex opacity-0 transition-[opacity,rotate] duration-[150ms,250ms] ease-smooth-out motion-reduce:transition-none group-hover/fold:opacity-100 group-open/fold:opacity-100 group-open/fold:rotate-90";

/** The end of the timeline, scrolled into view when an item or approval arrives. */
export const TimelineEnd = Html.ref("TimelineEnd", "div");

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

export const TimelineListMessage = UiSchema.TaggedEnum({
  AppendedTimeline: {},
});

const scrollToEnd = Command.asNoop(HtmlCommand.ScrollIntoView.make({ ref: TimelineEnd, options: { block: "end" } }));

/**
 * The thread's items, opened at the last one and kept there as more come.
 *
 * ```
 * div timeline
 * └─ div column
 *    ├─ TimelineItemView (one per item) | div timeline-empty
 *    └─ div timeline-end  TimelineEnd
 * ```
 */
export const TimelineList = Html.component({
  name: "TimelineList",
  props: Schema.Struct({
    items: Schema.Array(TimelineItem),
    provider: ProviderKind,
    cwd: Schema.String,
    pendingApprovalsCount: Schema.Int,
  }),
  model: Schema.Null,
  message: TimelineListMessage,
}).make({
  init: ($) => ($.props.items.length === 0 ? null : $.set(null).run(scrollToEnd)),
  onPropsChange: (props, prev) =>
    props.items.length > prev.items.length || props.pendingApprovalsCount > prev.pendingApprovalsCount
      ? TimelineListMessage.AppendedTimeline()
      : undefined,
  update: {
    AppendedTimeline: ($) => $.run(scrollToEnd),
  },
  view: (h) =>
    h.div.class("flex-1 min-h-0 overflow-y-auto mask-b-from-[calc(100%-20px)]").children(
      h.div.class("flex flex-col gap-2.5 pt-3 pb-6", threadColumnClass).children(
        h.props.items.length === 0
          ? h.div
              .class("px-2 py-6 text-sm text-tx-2")
              .children("下の入力欄からメッセージを送って作業を開始してください。")
          : h.props.items.map((item) =>
              TimelineItemView(h, {
                key: item.id,
                props: { item, provider: h.props.provider, cwd: h.props.cwd },
              }),
            ),
        h.div.ref(TimelineEnd).class("h-px shrink-0"),
      ),
    ),
});

/** Follows the thread while it is on screen: `TimelineList` once its items are loaded. */
export const ThreadTimeline = Html.component({
  name: "ThreadTimeline",
  props: Schema.Struct({
    threadId: Schema.String,
    provider: ProviderKind,
    cwd: Schema.String,
    pendingApprovalsCount: Schema.Int,
  }),
  model: Schema.Null,
  message: Schema.Never,
  queries: {
    items: { query: LiveThread, args: ({ props }) => ({ threadId: props.threadId }) },
  },
}).make({
  init: () => null,
  update: ($) => $.model,
  view: (h) =>
    AsyncResult.match(h.queries.items, {
      onInitial: () => LoadingState(h, "会話を読み込み中…"),
      onFailure: () => CenterState(h, { text: "会話を読み込めませんでした。", alert: true }),
      onSuccess: ({ value: items }) =>
        TimelineList(h, {
          props: {
            items,
            provider: h.props.provider,
            cwd: h.props.cwd,
            pendingApprovalsCount: h.props.pendingApprovalsCount,
          },
        }),
    }),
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
      return UserMessage(h, item);
    case "Thinking":
      return SubagentIndent(h, item.parentToolUseId, ThinkingFold(h, item));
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
    .children(h.span.attr("aria-hidden", "true").class("size-1.5 rounded-full bg-bl motion-safe:animate-pulse"), label);

/** `article`: the user's message and its files, in a card as wide as the column. */
const UserMessage = <M>(h: Html.H<M>, item: UserMessageItem) =>
  h.article.class("mt-4 first:mt-0 mb-1 rounded-2xl py-2.5 px-4 border border-ui bg-bg-2").children(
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
              .children(AttachmentView(h, attachment, "sent")),
          ),
        ),
    item.text !== "" && h.div.class("whitespace-pre-wrap wrap-anywhere leading-[1.55]").children(item.text),
  );

/** `details`: collapsed reasoning, marked while it streams. */
const ThinkingFold = <M>(h: Html.H<M>, item: ThinkingItem) =>
  h.details
    .class(foldClass, "px-2")
    .children(
      h.summary
        .class("flex items-center gap-1.5 min-h-5 cursor-pointer text-sm text-tx-2 hover:text-tx")
        .children(
          h.span(item.parentToolUseId !== null ? "Subagent の思考" : "思考プロセス"),
          h.span.attr("aria-hidden", "true").class(foldChevronClass).children(ChevronIcon(h)),
          item.streaming && RunningMark(h, "出力中"),
        ),
      h.div
        .class("mt-1.5 text-sm leading-[1.55] text-tx-2 whitespace-pre-wrap wrap-anywhere")
        .children(item.text || "…"),
    );

/** `article`: the agent's (or a subagent's) reply as Markdown, straight on the page. */
const AssistantMessage = <M>(h: Html.H<M>, item: AssistantMessageItem, provider: ProviderKind) => {
  const isSubagent = item.parentToolUseId !== null;
  return h.article.class("px-2 py-1").children(
    h.span
      .attr("data-testid", "msg-role")
      .class(isSubagent ? "block mb-1 text-xs text-pu-tx" : "sr-only")
      .children(isSubagent ? "Subagent" : providerLabel(provider)),
    item.text !== "" && renderMarkdown(h, item.text),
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

/** Calls that change something get a frame; those that only look around stay a quiet line. */
const isFramedTool = (tag: ParsedToolInput["_tag"]): boolean => {
  switch (tag) {
    case "Bash":
    case "Edit":
    case "Patch":
    case "Write":
    case "NotebookEdit":
      return true;
    default:
      return false;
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
  const parsed = parseToolInput(item.name, item.inputJson);
  const framed = isFramedTool(parsed._tag);
  return h.details
    .attr("data-testid", "tool-call")
    .class(foldClass, framed ? "rounded-xl border border-ui" : "px-2")
    .open(open)
    .on("toggle", ({ open }) => TimelineItemMessage.ToggledToolCall({ open }))
    .children(
      ToolCallSummary(h, item, parsed, { cwd, framed }),
      open && ToolCallBody(h, item, parsed, { cwd, framed }),
    );
};

/**
 * ```
 * div tool-body
 * ├─ input (renderToolInput)
 * └─ ToolCallOutput
 * ```
 */
const ToolCallBody = <M>(
  h: Html.H<M>,
  item: ToolCallItem,
  parsed: ParsedToolInput,
  options: { readonly cwd: string; readonly framed: boolean },
) =>
  h.div.class("flex flex-col gap-2", options.framed ? "px-2.5 pb-2.5" : "pt-1.5 pb-1 pl-5.5").children(
    parsed._tag === "Raw" && h.div.class("text-2xs text-tx-2").children("入力"),
    renderToolInput(h, {
      toolName: item.name,
      inputJson: item.inputJson,
      cwd: options.cwd,
      parsed,
    }),
    item.output !== null && ToolCallOutput(h, item.output, item),
  );

/** Icon, tool name, preview and line counts, then the chevron; the status only while it runs or once it failed. */
const ToolCallSummary = <M>(
  h: Html.H<M>,
  item: ToolCallItem,
  parsed: ParsedToolInput,
  options: { readonly cwd: string; readonly framed: boolean },
) => {
  const summary = summarizeToolInput(parsed, options.cwd);
  return h.summary
    .class(
      "flex items-center gap-2 cursor-pointer text-sm text-tx-2",
      options.framed ? "h-8.5 px-2.5 rounded-xl hover:bg-bg-2" : "min-h-5 hover:text-tx",
    )
    .children(
      h.span.attr("aria-hidden", "true").class("shrink-0 inline-flex").children(toolIcon(parsed._tag)(h)),
      item.parentToolUseId !== null &&
        h.span.attr("data-testid", "badge-subagent").class("shrink-0", badgeClass("subagent")).children("subagent"),
      h.span.class("shrink-0", options.framed && "text-tx").children(item.name),
      summary.subtitle !== null &&
        h.span
          .attr("data-testid", "tool-summary-preview")
          .attr("title", summary.subtitle)
          .class("min-w-0 truncate", options.framed && "font-mono text-xs")
          .children(summary.subtitle),
      summary.additions !== null &&
        summary.additions > 0 &&
        h.span.class("shrink-0 text-gr-tx text-xs tabular-nums").children(`+${summary.additions}`),
      summary.deletions !== null &&
        summary.deletions > 0 &&
        h.span.class("shrink-0 text-re-tx text-xs tabular-nums").children(`-${summary.deletions}`),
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
