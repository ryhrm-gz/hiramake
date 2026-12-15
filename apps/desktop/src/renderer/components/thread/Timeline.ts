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
import { badgeClass, codeBlockClass } from "../kit/lib/styles"

const msgHeaderClass = "flex items-center gap-2 mb-1"
const msgRoleClass = "text-2xs font-bold uppercase tracking-[0.04em] text-tx-2"
const errorNoticeClass = "mt-1.5 py-2 px-3 rounded-md bg-re-bg border border-re-ui text-re-tx text-sm"

/** Indents what a subagent did, behind a purple bar. */
const subagentClass = "ml-5 border-l-3 border-l-pu"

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
 * ├─ TimelineItemView (one per item) | div timeline-empty
 * └─ div timeline-end  TimelineEnd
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
    h.div.class("flex-1 min-h-0 overflow-y-auto py-4.5 px-5 flex flex-col gap-3").children(
      h.props.items.length === 0
        ? h.div.class("text-tx-2 py-6").children(
          "Send a message below to start working in this directory.",
        )
        : h.props.items.map((item) =>
          TimelineItemView(h, {
            key: item.id,
            props: { item, provider: h.props.provider, cwd: h.props.cwd },
          })
        ),
      h.div.ref(TimelineEnd).class("h-px shrink-0"),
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

/** `article`: "You" and the text. */
const UserMessage = <M>(h: Html.H<M>, item: UserMessageItem) =>
  h.article.class("rounded-[10px] py-2.5 px-3.5 border border-ui-2 bg-ui self-end max-w-[82%]").children(
    h.header.class(msgHeaderClass).children(
      h.span.attr("data-testid", "msg-role").class(msgRoleClass).children("You"),
    ),
    h.div.class("whitespace-pre-wrap wrap-anywhere").children(item.text),
  )

/** `details`: collapsed reasoning, marked while it streams. */
const ThinkingCard = <M>(h: Html.H<M>, item: ThinkingItem) => {
  const isSubagent = item.parentToolUseId !== null
  return h.details
    .class("border border-dashed border-ui rounded-lg py-2 px-3", isSubagent && subagentClass)
    .children(
      h.summary.class("flex items-center justify-between gap-2 cursor-pointer text-xs text-tx-2").children(
        h.span(isSubagent ? "Subagent thinking" : "Thinking"),
        item.streaming &&
          h.span.class(badgeClass("running")).children("streaming"),
      ),
      h.div.class("mt-2 text-sm text-tx-2 whitespace-pre-wrap wrap-anywhere").children(item.text || "…"),
    )
}

/** `article`: the agent's (or a subagent's) reply as Markdown. */
const AssistantMessage = <M>(h: Html.H<M>, item: AssistantMessageItem, provider: ProviderKind) => {
  const isSubagent = item.parentToolUseId !== null
  return h.article
    .class("rounded-[10px] py-2.5 px-3.5 border border-ui bg-bg-2 max-w-[92%]", isSubagent && subagentClass)
    .children(
      h.header.class(msgHeaderClass).children(
        h.span
          .attr("data-testid", "msg-role")
          .class(msgRoleClass)
          .children(isSubagent ? "Subagent" : ProviderName(h, provider)),
        item.streaming &&
          h.span.class(badgeClass("running")).children("streaming"),
      ),
      item.text !== ""
        ? renderMarkdown(h, item.text)
        : h.div.class("whitespace-pre-wrap wrap-anywhere").children(item.streaming ? "…" : ""),
    )
}

/**
 * ```
 * details tool-card
 * ├─ summary tool-summary  ToolCallSummary
 * └─ div tool-body
 *    ├─ input (renderToolInput)
 *    └─ ToolCallOutput
 * ```
 */
const ToolCallCard = <M>(h: Html.H<M>, item: ToolCallItem, cwd: string) => {
  const isSubagent = item.parentToolUseId !== null
  const parsed = parseToolInput(item.name, item.inputJson)
  return h.details
    .class("bg-bg-2 border border-ui rounded-lg py-2 px-3", isSubagent && subagentClass)
    .children(
      ToolCallSummary(h, item, summarizeToolInput(parsed, cwd), isSubagent),
      h.div.class("mt-2 flex flex-col gap-2").children(
        parsed._tag === "Raw" && h.div.class("text-2xs text-tx-2 mb-0.5").children("Input"),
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
  h.summary.class("flex items-center justify-between gap-2 cursor-pointer font-mono text-xs").children(
    h.span.class("flex items-center gap-2 min-w-0 flex-1").children(
      isSubagent &&
        h.span
          .attr("data-testid", "badge-subagent")
          .class(badgeClass("subagent"))
          .children("subagent"),
      h.span.class("font-semibold shrink-0").children(item.name),
      summary.subtitle !== null &&
        h.span
          .attr("data-testid", "tool-summary-preview")
          .attr("title", summary.subtitle)
          .class("min-w-0 text-tx-2 font-normal truncate")
          .children(summary.subtitle),
    ),
    h.span.class("flex items-center gap-1.5 shrink-0").children(
      summary.additions !== null &&
        summary.additions > 0 &&
        h.span.class("text-gr-tx text-2xs font-semibold").children(`+${summary.additions}`),
      summary.deletions !== null &&
        summary.deletions > 0 &&
        h.span.class("text-re-tx text-2xs font-semibold").children(`-${summary.deletions}`),
      h.span
        .class(badgeClass(item.status))
        .children(item.status === "completed" ? "done" : item.status),
    ),
  )

const ToolCallOutput = <M>(h: Html.H<M>, output: string, isError: boolean) =>
  h.div.children(
    h.div
      .class("text-2xs text-tx-2 mb-0.5")
      .children(isError ? "Error output" : "Output"),
    h.pre
      .class(codeBlockClass(isError ? "error" : "card"))
      .children(h.code(output)),
  )

/** `div`: status · duration · cost, and the turn's error. */
const TurnSummary = <M>(h: Html.H<M>, item: TurnSummaryItem) => {
  const parts: Array<string> = [item.status]
  if (item.durationMs !== null) parts.push(`${(item.durationMs / 1000).toFixed(1)}s`)
  if (item.costUsd !== null) parts.push(`$${item.costUsd.toFixed(4)}`)
  return h.div.class("text-xs text-tx-2 py-0.5 px-1").children(
    h.span(parts.join(" · ")),
    item.error !== null && h.p.attr("role", "alert").class(errorNoticeClass).children(item.error),
  )
}

const ErrorNotice = <M>(h: Html.H<M>, item: ErrorNoticeItem) =>
  h.div
    .attr("role", "alert")
    .class(errorNoticeClass)
    .children(item.message)
