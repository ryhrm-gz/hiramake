import { Schema } from "effect"
import { Command, UiSchema, type View } from "effect/ui"
import { Html, HtmlCommand } from "effect/ui/html"
import { ProviderKind } from "@ade/protocol"
import { type ParsedToolInput, parseToolInput, summarizeToolInput } from "../../parsers/ToolCallParser"
import {
  type AssistantMessageItem,
  type ErrorNoticeItem,
  type ThinkingItem,
  TimelineItem,
  type ToolCallItem,
  providerLabel,
  toolCallStatusLabel,
  type TurnSummaryItem,
  turnStatusLabel,
  type UserMessageItem,
} from "../../state/WorkspaceState"
import { AttachmentView } from "./AttachmentView"
import { renderMarkdown } from "./MarkdownView"
import { renderToolInput } from "./ToolCallView"
import { defineIcon, type IconView } from "../icon/Icon"
import { badgeClass, codeBlockClass } from "../kit/lib/styles"
import { threadColumnClass } from "./lib/styles"
import questionSvg from "iconoir/icons/regular/chat-bubble-question.svg" with { type: "text" }
import editSvg from "iconoir/icons/regular/edit-pencil.svg" with { type: "text" }
import globeSvg from "iconoir/icons/regular/globe.svg" with { type: "text" }
import navArrowRightSvg from "iconoir/icons/regular/nav-arrow-right.svg" with { type: "text" }
import pageSvg from "iconoir/icons/regular/page.svg" with { type: "text" }
import searchSvg from "iconoir/icons/regular/search.svg" with { type: "text" }
import sparksSvg from "iconoir/icons/regular/sparks.svg" with { type: "text" }
import taskListSvg from "iconoir/icons/regular/task-list.svg" with { type: "text" }
import terminalSvg from "iconoir/icons/regular/terminal.svg" with { type: "text" }
import wrenchSvg from "iconoir/icons/regular/wrench.svg" with { type: "text" }

const ChevronIcon = defineIcon(navArrowRightSvg, { size: 12, strokeWidth: 2 })
const CommandIcon = defineIcon(terminalSvg, { size: 14 })
const EditIcon = defineIcon(editSvg, { size: 14 })
const ReadIcon = defineIcon(pageSvg, { size: 14 })
const SearchIcon = defineIcon(searchSvg, { size: 14 })
const WebIcon = defineIcon(globeSvg, { size: 14 })
const AgentIcon = defineIcon(sparksSvg, { size: 14 })
const TodoIcon = defineIcon(taskListSvg, { size: 14 })
const QuestionIcon = defineIcon(questionSvg, { size: 14 })
const ToolIcon = defineIcon(wrenchSvg, { size: 14 })

const errorNoticeClass = "py-2 px-3 rounded-xl bg-re-bg border border-re-ui text-re-tx text-sm wrap-anywhere"

/** The chevron that closes a `<summary>`: shown on hover, and turned down while its `group/fold` is open. */
const foldChevronClass =
  "shrink-0 inline-flex opacity-0 transition-transform group-hover/fold:opacity-100 group-open/fold:opacity-100 group-open/fold:rotate-90"

/** The end of the timeline, scrolled into view when an item or approval arrives. */
export const TimelineEnd = Html.ref("TimelineEnd", "div")

/** Memoized row for a single timeline item so streaming or editing other items does not re-render it. */
export const TimelineItemView = Html.component({
  name: "TimelineItemView",
  props: Schema.Struct({
    item: TimelineItem,
    provider: ProviderKind,
    cwd: Schema.String,
  }),
  model: Schema.Null,
  message: Schema.Never,
}).make({
  init: () => null,
  update: ($) => $.model,
  view: (h) => TimelineEntry(h, h.props.item, h.props.provider, h.props.cwd),
})

export const ThreadTimelineMessage = UiSchema.TaggedEnum({
  AppendedTimeline: {},
})

/**
 * ```
 * div timeline
 * └─ div column
 *    ├─ TimelineItemView (one per item) | div timeline-empty
 *    └─ div timeline-end  TimelineEnd
 * ```
 */
export const ThreadTimeline = Html.component({
  name: "ThreadTimeline",
  props: Schema.Struct({
    items: Schema.Array(TimelineItem),
    provider: ProviderKind,
    cwd: Schema.String,
    pendingApprovalsCount: Schema.Int,
  }),
  model: Schema.Null,
  message: ThreadTimelineMessage,
}).make({
  init: () => null,
  onPropsChange: (props, prev) =>
    props.items.length > prev.items.length ||
      props.pendingApprovalsCount > prev.pendingApprovalsCount
      ? ThreadTimelineMessage.AppendedTimeline()
      : undefined,
  update: {
    AppendedTimeline: ($) =>
      $.run(Command.asNoop(HtmlCommand.ScrollIntoView.make({ ref: TimelineEnd, options: { block: "end" } }))),
  },
  view: (h) =>
    h.div.class("flex-1 min-h-0 overflow-y-auto mask-b-from-[calc(100%-20px)]").children(
      h.div.class("flex flex-col gap-2.5 pt-3 pb-6", threadColumnClass).children(
        h.props.items.length === 0
          ? h.div.class("px-2 py-6 text-sm text-tx-2").children(
            "下の入力欄からメッセージを送って作業を開始してください。",
          )
          : h.props.items.map((item) =>
            TimelineItemView(h, {
              key: item.id,
              props: { item, provider: h.props.provider, cwd: h.props.cwd },
            })
          ),
        h.div.ref(TimelineEnd).class("h-px shrink-0"),
      ),
    ),
})

const TimelineEntry = <M>(h: Html.H<M>, item: TimelineItem, provider: ProviderKind, cwd: string) => {
  switch (item._tag) {
    case "UserMessage":
      return UserMessage(h, item)
    case "Thinking":
      return SubagentIndent(h, item.parentToolUseId, ThinkingFold(h, item))
    case "AssistantMessage":
      return SubagentIndent(h, item.parentToolUseId, AssistantMessage(h, item, provider))
    case "ToolCall":
      return SubagentIndent(h, item.parentToolUseId, ToolCallFold(h, item, cwd))
    case "TurnSummary":
      return TurnSummary(h, item)
    case "ErrorNotice":
      return ErrorNotice(h, item)
  }
}

/** Indents what a subagent did behind a purple rule; the agent's own work stays as it is. */
const SubagentIndent = <M, E extends View.Input<M>>(h: Html.H<M>, parentToolUseId: string | null, content: E) =>
  parentToolUseId === null ? content : h.div.class("ml-3.5 pl-2.5 border-l border-pu-ui").children(content)

/** `span`: a pulsing dot and what is under way. */
const RunningMark = <M>(h: Html.H<M>, label: string) =>
  h.span.class("shrink-0 inline-flex items-center gap-1.5 text-2xs text-tx-2").children(
    h.span.attr("aria-hidden", "true").class("size-1.5 rounded-full bg-bl motion-safe:animate-pulse"),
    label,
  )

/** `article`: the user's message and its files, in a card as wide as the column. */
const UserMessage = <M>(h: Html.H<M>, item: UserMessageItem) =>
  h.article.class("mt-4 first:mt-0 mb-1 rounded-2xl py-2.5 px-4 border border-ui bg-bg-2").children(
    h.span.attr("data-testid", "msg-role").class("sr-only").children("あなた"),
    item.attachments.length > 0 &&
      h.ul.attr("aria-label", "添付ファイル").class("flex flex-wrap items-end gap-2 pt-1 pb-1.5").children(
        item.attachments.map((attachment) =>
          h.li.key(attachment.id).class("max-w-full").children(AttachmentView(h, attachment, "sent"))
        ),
      ),
    item.text !== "" && h.div.class("whitespace-pre-wrap wrap-anywhere leading-[1.55]").children(item.text),
  )

/** `details`: collapsed reasoning, marked while it streams. */
const ThinkingFold = <M>(h: Html.H<M>, item: ThinkingItem) =>
  h.details.class("group/fold px-2").children(
    h.summary.class("flex items-center gap-1.5 min-h-5 cursor-pointer text-sm text-tx-2 hover:text-tx").children(
      h.span(item.parentToolUseId !== null ? "Subagent の思考" : "思考プロセス"),
      h.span.attr("aria-hidden", "true").class(foldChevronClass).children(ChevronIcon(h)),
      item.streaming && RunningMark(h, "出力中"),
    ),
    h.div.class("mt-1.5 text-sm leading-[1.55] text-tx-2 whitespace-pre-wrap wrap-anywhere").children(item.text || "…"),
  )

/** `article`: the agent's (or a subagent's) reply as Markdown, straight on the page. */
const AssistantMessage = <M>(h: Html.H<M>, item: AssistantMessageItem, provider: ProviderKind) => {
  const isSubagent = item.parentToolUseId !== null
  return h.article.class("px-2 py-1").children(
    h.span
      .attr("data-testid", "msg-role")
      .class(isSubagent ? "block mb-1 text-xs text-pu-tx" : "sr-only")
      .children(isSubagent ? "Subagent" : providerLabel(provider)),
    item.text !== "" && renderMarkdown(h, item.text),
    item.streaming && h.div.class("mt-1.5 flex").children(RunningMark(h, "出力中")),
  )
}

/** The icon of a tool call, by what it does. */
const toolIcon = (tag: ParsedToolInput["_tag"]): IconView => {
  switch (tag) {
    case "Bash":
      return CommandIcon
    case "Edit":
    case "Patch":
    case "Write":
    case "NotebookEdit":
      return EditIcon
    case "Read":
      return ReadIcon
    case "Grep":
    case "Glob":
      return SearchIcon
    case "WebFetch":
    case "WebSearch":
      return WebIcon
    case "Agent":
      return AgentIcon
    case "Todo":
      return TodoIcon
    case "AskQuestion":
      return QuestionIcon
    case "Raw":
      return ToolIcon
  }
}

/** Calls that change something get a frame; those that only look around stay a quiet line. */
const isFramedTool = (tag: ParsedToolInput["_tag"]): boolean => {
  switch (tag) {
    case "Bash":
    case "Edit":
    case "Patch":
    case "Write":
    case "NotebookEdit":
      return true
    default:
      return false
  }
}

/**
 * ```
 * details tool-call
 * ├─ summary  ToolCallSummary
 * └─ div tool-body
 *    ├─ input (renderToolInput)
 *    └─ ToolCallOutput
 * ```
 */
const ToolCallFold = <M>(h: Html.H<M>, item: ToolCallItem, cwd: string) => {
  const parsed = parseToolInput(item.name, item.inputJson)
  const framed = isFramedTool(parsed._tag)
  return h.details
    .class("group/fold", framed ? "rounded-xl border border-ui" : "px-2")
    .children(
      ToolCallSummary(h, item, parsed, { cwd, framed }),
      h.div.class("flex flex-col gap-2", framed ? "px-2.5 pb-2.5" : "pt-1.5 pb-1 pl-5.5").children(
        parsed._tag === "Raw" && h.div.class("text-2xs text-tx-2").children("入力"),
        renderToolInput(h, {
          toolName: item.name,
          inputJson: item.inputJson,
          cwd,
          parsed,
        }),
        item.output !== null && ToolCallOutput(h, item.output, item.status === "error"),
      ),
    )
}

/** Icon, tool name, preview and line counts, then the chevron; the status only while it runs or once it failed. */
const ToolCallSummary = <M>(
  h: Html.H<M>,
  item: ToolCallItem,
  parsed: ParsedToolInput,
  options: { readonly cwd: string; readonly framed: boolean },
) => {
  const summary = summarizeToolInput(parsed, options.cwd)
  return h.summary
    .class(
      "flex items-center gap-2 cursor-pointer text-sm text-tx-2",
      options.framed ? "h-8.5 px-2.5 rounded-xl hover:bg-bg-2" : "min-h-5 hover:text-tx",
    )
    .children(
      h.span.attr("aria-hidden", "true").class("shrink-0 inline-flex").children(toolIcon(parsed._tag)(h)),
      item.parentToolUseId !== null &&
        h.span
          .attr("data-testid", "badge-subagent")
          .class("shrink-0", badgeClass("subagent"))
          .children("subagent"),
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
    )
}

/** A finished call needs no mark, so its status is for screen readers only. */
const ToolCallStatus = <M>(h: Html.H<M>, status: ToolCallItem["status"]) => {
  const label = toolCallStatusLabel(status)
  switch (status) {
    case "running":
      return h.span.class("ml-auto shrink-0 inline-flex").children(RunningMark(h, label))
    case "completed":
      return h.span.class("sr-only").children(label)
    case "error":
      return h.span.class("ml-auto shrink-0 text-xs text-re-tx").children(label)
  }
}

const ToolCallOutput = <M>(h: Html.H<M>, output: string, isError: boolean) =>
  h.div.children(
    h.div
      .class("text-2xs text-tx-2 mb-0.5")
      .children(isError ? "エラー出力" : "出力"),
    h.pre
      .class(codeBlockClass(isError ? "error" : "card"))
      .children(h.code(output)),
  )

/** `div`: status · duration · cost, and the turn's error. */
const TurnSummary = <M>(h: Html.H<M>, item: TurnSummaryItem) => {
  const parts: Array<string> = [turnStatusLabel(item.status)]
  if (item.durationMs !== null) parts.push(`${(item.durationMs / 1000).toFixed(1)}s`)
  if (item.costUsd !== null) parts.push(`$${item.costUsd.toFixed(4)}`)
  return h.div.class("px-2 text-sm text-tx-2 tabular-nums").children(
    h.span(parts.join(" · ")),
    item.error !== null && h.p.attr("role", "alert").class("mt-2", errorNoticeClass).children(item.error),
  )
}

const ErrorNotice = <M>(h: Html.H<M>, item: ErrorNoticeItem) =>
  h.div
    .attr("role", "alert")
    .class(errorNoticeClass)
    .children(item.message)
