import { Schema } from "effect"
import { Command, UiSchema } from "effect/ui"
import { Html, HtmlCommand } from "effect/ui/html"
import { ProviderKind } from "@ade/protocol"
import { parseToolInput, summarizeToolInput } from "../../parsers/ToolCallParser"
import {
  type AssistantMessageItem,
  type ErrorNoticeItem,
  type ThinkingItem,
  TimelineItem,
  type ToolCallItem,
  type TurnSummaryItem,
  type UserMessageItem,
} from "../../state/WorkspaceState"
import { ProviderName } from "../icon/ProviderLogo"
import { renderMarkdown } from "./MarkdownView"
import { renderToolInput } from "./ToolCallView"
import "./Timeline.css"

const badgeToneClass = (status: "running" | "completed" | "idle" | "error") => `badge-${status}`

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
 * div.thread-timeline
 * ├─ TimelineItemView (one per item) | div.thread-timeline-empty
 * └─ div.thread-timeline-end  TimelineEnd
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
    h.div.class("thread-timeline").children(
      h.props.items.length === 0
        ? h.div.class("thread-timeline-empty").children(
          "Send a message below to start working in this directory.",
        )
        : h.props.items.map((item) =>
          TimelineItemView(h, {
            key: item.id,
            props: { item, provider: h.props.provider, cwd: h.props.cwd },
          })
        ),
      h.div.ref(TimelineEnd).class("thread-timeline-end"),
    ),
})

const TimelineEntry = <M>(h: Html.H<M>, item: TimelineItem, provider: ProviderKind, cwd: string) => {
  switch (item._tag) {
    case "UserMessage":
      return UserMessage(h, item)
    case "Thinking":
      return ThinkingCard(h, item)
    case "AssistantMessage":
      return AssistantMessage(h, item, provider)
    case "ToolCall":
      return ToolCallCard(h, item, cwd)
    case "TurnSummary":
      return TurnSummary(h, item)
    case "ErrorNotice":
      return ErrorNotice(h, item)
  }
}

/** `article.thread-msg-user`: "You" and the text. */
const UserMessage = <M>(h: Html.H<M>, item: UserMessageItem) =>
  h.article.class("thread-msg-user").children(
    h.header.class("thread-msg-header").children(
      h.span.attr("data-testid", "msg-role").class("thread-msg-role").children("You"),
    ),
    h.div.class("thread-msg-body").children(item.text),
  )

/** `details.thread-thinking-card`: collapsed reasoning, marked while it streams. */
const ThinkingCard = <M>(h: Html.H<M>, item: ThinkingItem) => {
  const isSubagent = item.parentToolUseId !== null
  return h.details
    .class("thread-thinking-card", isSubagent && "thread-is-subagent")
    .children(
      h.summary.class("thread-thinking-summary").children(
        h.span(isSubagent ? "Subagent thinking" : "Thinking"),
        item.streaming &&
          h.span.class("badge", "badge-running").children("streaming"),
      ),
      h.div.class("thread-thinking-body").children(item.text || "…"),
    )
}

/** `article.thread-msg-assistant`: the agent's (or a subagent's) reply as Markdown. */
const AssistantMessage = <M>(h: Html.H<M>, item: AssistantMessageItem, provider: ProviderKind) => {
  const isSubagent = item.parentToolUseId !== null
  return h.article
    .class("thread-msg-assistant", isSubagent && "thread-is-subagent")
    .children(
      h.header.class("thread-msg-header").children(
        h.span
          .attr("data-testid", "msg-role")
          .class("thread-msg-role")
          .children(isSubagent ? "Subagent" : ProviderName(h, provider)),
        item.streaming &&
          h.span.class("badge", "badge-running").children("streaming"),
      ),
      item.text !== ""
        ? renderMarkdown(h, item.text)
        : h.div.class("thread-msg-body").children(item.streaming ? "…" : ""),
    )
}

/**
 * ```
 * details.thread-tool-card
 * ├─ summary.thread-tool-summary  ToolCallSummary
 * └─ div.thread-tool-body
 *    ├─ input (renderToolInput)
 *    └─ ToolCallOutput
 * ```
 */
const ToolCallCard = <M>(h: Html.H<M>, item: ToolCallItem, cwd: string) => {
  const isSubagent = item.parentToolUseId !== null
  const parsed = parseToolInput(item.name, item.inputJson)
  return h.details
    .class("thread-tool-card", isSubagent && "thread-is-subagent")
    .children(
      ToolCallSummary(h, item, summarizeToolInput(parsed, cwd), isSubagent),
      h.div.class("thread-tool-body").children(
        parsed._tag === "Raw" && h.div.class("thread-tool-section-label").children("Input"),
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

/** Subagent badge, tool name and preview on the left; line stats and status on the right. */
const ToolCallSummary = <M>(
  h: Html.H<M>,
  item: ToolCallItem,
  summary: ReturnType<typeof summarizeToolInput>,
  isSubagent: boolean,
) =>
  h.summary.class("thread-tool-summary").children(
    h.span.class("thread-tool-summary-left").children(
      isSubagent &&
        h.span
          .attr("data-testid", "badge-subagent")
          .class("badge", "badge-subagent")
          .children("subagent"),
      h.span.class("thread-tool-name").children(item.name),
      summary.subtitle !== null &&
        h.span
          .attr("data-testid", "tool-summary-preview")
          .attr("title", summary.subtitle)
          .class("thread-tool-preview")
          .children(summary.subtitle),
    ),
    h.span.class("thread-tool-summary-right").children(
      summary.additions !== null &&
        summary.additions > 0 &&
        h.span.class("thread-tool-stat-add").children(`+${summary.additions}`),
      summary.deletions !== null &&
        summary.deletions > 0 &&
        h.span.class("thread-tool-stat-del").children(`-${summary.deletions}`),
      h.span
        .class("badge", badgeToneClass(item.status))
        .children(item.status === "completed" ? "done" : item.status),
    ),
  )

const ToolCallOutput = <M>(h: Html.H<M>, output: string, isError: boolean) =>
  h.div.children(
    h.div
      .class("thread-tool-section-label")
      .children(isError ? "Error output" : "Output"),
    h.pre
      .class("code-block", isError && "thread-tool-error-code-block")
      .children(h.code(output)),
  )

/** `div.thread-turn-summary`: status · duration · cost, and the turn's error. */
const TurnSummary = <M>(h: Html.H<M>, item: TurnSummaryItem) => {
  const parts: Array<string> = [item.status]
  if (item.durationMs !== null) parts.push(`${(item.durationMs / 1000).toFixed(1)}s`)
  if (item.costUsd !== null) parts.push(`$${item.costUsd.toFixed(4)}`)
  return h.div.class("thread-turn-summary").children(
    h.span(parts.join(" · ")),
    item.error !== null && h.p.attr("role", "alert").class("thread-error-notice").children(item.error),
  )
}

const ErrorNotice = <M>(h: Html.H<M>, item: ErrorNoticeItem) =>
  h.div
    .attr("role", "alert")
    .class("thread-error-notice")
    .children(item.message)
