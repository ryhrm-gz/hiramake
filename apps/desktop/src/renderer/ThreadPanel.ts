import { Layer, Schema } from "effect"
import { Command, Component, UiSchema } from "effect/ui"
import { Html, HtmlCommand } from "effect/ui/html"
import { Decision, PermissionMode, type ProviderKind } from "@ade/protocol"
import { AdeClient } from "./AdeClient"
import {
  InterruptThread,
  RespondToApproval,
  ResumeThread,
  SendTurn,
  SetPermissionMode,
  StopThread,
} from "./Commands"
import { renderMarkdown } from "./MarkdownView"
import {
  basenameOf,
  parsePermissionMode,
  permissionModeOptionsFor,
  providerLabel,
  ThreadState,
  type TimelineItem,
} from "./WorkspaceState"

export const ThreadPanelMessage = UiSchema.TaggedEnum({
  UpdatedDraft: { value: Schema.String },
  SubmittedTurn: {},
  SucceededSendTurn: {},
  FailedSendTurn: { message: Schema.String },
  ClickedInterrupt: {},
  SucceededInterrupt: {},
  FailedInterrupt: { message: Schema.String },
  UpdatedDenyReason: { requestId: Schema.String, value: Schema.String },
  ClickedApproval: { requestId: Schema.String, decision: Decision },
  SucceededApproval: { requestId: Schema.String },
  FailedApproval: { requestId: Schema.String, message: Schema.String },
  ClickedStopThread: {},
  SucceededStopThread: {},
  FailedStopThread: { message: Schema.String },
  ClickedResumeThread: {},
  SucceededResumeThread: {},
  FailedResumeThread: { message: Schema.String },
  ChangedPermissionMode: { permissionMode: PermissionMode },
  SucceededSetPermissionMode: {},
  FailedSetPermissionMode: { message: Schema.String },
  DismissedError: {},
  AppendedTimeline: {},
})

const TimelineEnd = Html.ref("TimelineEnd", "div")

const omitKey = (record: Record<string, string>, key: string): Record<string, string> => {
  const next: Record<string, string> = {}
  for (const [k, v] of Object.entries(record)) {
    if (k !== key) next[k] = v
  }
  return next
}

const renderTimelineItem = (
  h: Html.H<typeof ThreadPanelMessage.Type>,
  item: TimelineItem,
  provider: ProviderKind,
) => {
  switch (item._tag) {
    case "UserMessage":
      return h.article.key(item.id).class("timeline-item", "msg-user").children(
        h.header.class("msg-header").children(h.span.class("msg-role").children("You")),
        h.div.class("msg-body").children(item.text),
      )
    case "Thinking": {
      const isSubagent = item.parentToolUseId !== null
      return h.details.key(item.id).class("timeline-item", "thinking-card", isSubagent && "is-subagent").children(
        h.summary.class("thinking-summary").children(
          h.span.class("thinking-title").children(isSubagent ? "Subagent thinking" : "Thinking"),
          item.streaming && h.span.class("badge", "badge-running").children("streaming"),
        ),
        h.div.class("thinking-body").children(item.text || "…"),
      )
    }
    case "AssistantMessage": {
      const isSubagent = item.parentToolUseId !== null
      return h.article.key(item.id).class("timeline-item", "msg-assistant", isSubagent && "is-subagent").children(
        h.header.class("msg-header").children(
          h.span.class("msg-role").children(isSubagent ? "Subagent" : providerLabel(provider)),
          item.streaming && h.span.class("badge", "badge-running").children("streaming"),
        ),
        item.text !== ""
          ? renderMarkdown(h, item.text)
          : h.div.class("msg-body").children(item.streaming ? "…" : ""),
      )
    }
    case "ToolCall": {
      const isSubagent = item.parentToolUseId !== null
      return h.details
        .key(item.id)
        .class("timeline-item", "tool-card", `tool-${item.status}`, isSubagent && "is-subagent")
        .children(
          h.summary.class("tool-summary").children(
            h.span.class("tool-summary-left").children(
              isSubagent && h.span.class("badge", "badge-subagent").children("subagent"),
              h.span.class("tool-name").children(item.name),
            ),
            h.span.class("badge", `badge-${item.status}`).children(
              item.status === "completed" ? "done" : item.status,
            ),
          ),
          h.div.class("tool-body").children(
            h.div.class("tool-section-label").children("Input"),
            h.pre.class("code-block").children(h.code(item.inputJson)),
            item.output !== null &&
              h.div.class("tool-output-wrap").children(
                h.div.class("tool-section-label").children(item.status === "error" ? "Error output" : "Output"),
                h.pre.class("code-block").children(h.code(item.output)),
              ),
          ),
        )
    }
    case "TurnSummary": {
      const parts: Array<string> = [item.status]
      if (item.durationMs !== null) parts.push(`${(item.durationMs / 1000).toFixed(1)}s`)
      if (item.costUsd !== null) parts.push(`$${item.costUsd.toFixed(4)}`)
      return h.div.key(item.id).class("timeline-item", "turn-summary", `turn-${item.status}`).children(
        h.span.class("turn-meta").children(parts.join(" · ")),
        item.error !== null && h.p.attr("role", "alert").class("turn-error").children(item.error),
      )
    }
    case "ErrorNotice":
      return h.div.key(item.id).attr("role", "alert").class("timeline-item", "error-notice").children(item.message)
  }
}

export const ThreadPanelNoDeps = Html.component({
  name: "ThreadPanel",
  props: Schema.Struct({
    thread: ThreadState,
    connected: Schema.Boolean,
  }),
  model: Schema.Struct({
    draft: Schema.String,
    denyReasons: Schema.Record(Schema.String, Schema.String),
    resolvingApprovals: Schema.Array(Schema.String),
    error: Schema.NullOr(Schema.String),
  }),
  message: ThreadPanelMessage,
}).make({
  init: () => ({
    draft: "",
    denyReasons: {},
    resolvingApprovals: [],
    error: null,
  }),
  onPropsChange: (props, prev) =>
    props.thread.items.length > prev.thread.items.length ||
      props.thread.pendingApprovals.length > prev.thread.pendingApprovals.length
      ? ThreadPanelMessage.AppendedTimeline()
      : undefined,
  update: {
    UpdatedDraft: ($, { value }) => $.evolve({ draft: value }),
    SubmittedTurn: ($) => {
      const text = $.model.draft.trim()
      if (text === "" || $.props.thread.status !== "idle" || !$.props.connected) {
        return $.model
      }
      return $.evolve({ error: null }).run(
        SendTurn.make({ threadId: $.props.thread.threadId, text }).pipe(
          Command.match({
            onSuccess: () => ThreadPanelMessage.SucceededSendTurn(),
            onFailure: (err) => ThreadPanelMessage.FailedSendTurn({ message: err.message }),
          }),
        ),
      )
    },
    SucceededSendTurn: ($) => $.evolve({ draft: "" }),
    FailedSendTurn: ($, { message }) => $.evolve({ error: message }),
    ClickedInterrupt: ($) => {
      if ($.props.thread.status !== "running" || !$.props.connected) return $.model
      return $.evolve({ error: null }).run(
        InterruptThread.make({ threadId: $.props.thread.threadId }).pipe(
          Command.match({
            onSuccess: () => ThreadPanelMessage.SucceededInterrupt(),
            onFailure: (err) => ThreadPanelMessage.FailedInterrupt({ message: err.message }),
          }),
        ),
      )
    },
    SucceededInterrupt: ($) => $.model,
    FailedInterrupt: ($, { message }) => $.evolve({ error: message }),
    UpdatedDenyReason: ($, { requestId, value }) =>
      $.evolve({ denyReasons: (prev) => ({ ...prev, [requestId]: value }) }),
    ClickedApproval: ($, { requestId, decision }) => {
      if (!$.props.connected || $.model.resolvingApprovals.includes(requestId)) {
        return $.model
      }
      const rawReason = decision === "deny" ? ($.model.denyReasons[requestId] ?? "").trim() : ""
      const message = rawReason === "" ? null : rawReason
      return $.evolve({
        error: null,
        resolvingApprovals: (prev) => [...prev, requestId],
      }).run(
        RespondToApproval.make({
          threadId: $.props.thread.threadId,
          requestId,
          decision,
          message,
        }).pipe(
          Command.match({
            onSuccess: () => ThreadPanelMessage.SucceededApproval({ requestId }),
            onFailure: (err) => ThreadPanelMessage.FailedApproval({ requestId, message: err.message }),
          }),
        ),
      )
    },
    SucceededApproval: ($, { requestId }) =>
      $.evolve({
        resolvingApprovals: (prev) => prev.filter((id) => id !== requestId),
        denyReasons: (prev) => omitKey(prev, requestId),
      }),
    FailedApproval: ($, { requestId, message }) =>
      $.evolve({
        error: message,
        resolvingApprovals: (prev) => prev.filter((id) => id !== requestId),
      }),
    ClickedStopThread: ($) => {
      if ($.props.thread.status === "stopped" || !$.props.connected) return $.model
      return $.evolve({ error: null }).run(
        StopThread.make({ threadId: $.props.thread.threadId }).pipe(
          Command.match({
            onSuccess: () => ThreadPanelMessage.SucceededStopThread(),
            onFailure: (err) => ThreadPanelMessage.FailedStopThread({ message: err.message }),
          }),
        ),
      )
    },
    SucceededStopThread: ($) => $.model,
    FailedStopThread: ($, { message }) => $.evolve({ error: message }),
    ClickedResumeThread: ($) => {
      if ($.props.thread.status !== "stopped" || !$.props.connected) return $.model
      return $.evolve({ error: null }).run(
        ResumeThread.make({ threadId: $.props.thread.threadId }).pipe(
          Command.match({
            onSuccess: () => ThreadPanelMessage.SucceededResumeThread(),
            onFailure: (err) => ThreadPanelMessage.FailedResumeThread({ message: err.message }),
          }),
        ),
      )
    },
    SucceededResumeThread: ($) => $.model,
    FailedResumeThread: ($, { message }) => $.evolve({ error: message }),
    ChangedPermissionMode: ($, { permissionMode }) => {
      if ($.props.thread.status === "stopped" || !$.props.connected) return $.model
      return $.evolve({ error: null }).run(
        SetPermissionMode.make({
          threadId: $.props.thread.threadId,
          permissionMode,
        }).pipe(
          Command.match({
            onSuccess: () => ThreadPanelMessage.SucceededSetPermissionMode(),
            onFailure: (err) => ThreadPanelMessage.FailedSetPermissionMode({ message: err.message }),
          }),
        ),
      )
    },
    SucceededSetPermissionMode: ($) => $.model,
    FailedSetPermissionMode: ($, { message }) => $.evolve({ error: message }),
    DismissedError: ($) => $.evolve({ error: null }),
    AppendedTimeline: ($) =>
      $.run(Command.asNoop(HtmlCommand.ScrollIntoView.make({ ref: TimelineEnd, options: { block: "end" } }))),
  },
  view: (h, model) => {
    const { thread, connected } = h.props
    const sending = h.isRunning(SendTurn)
    const interrupting = h.isRunning(InterruptThread)
    const stopping = h.isRunning(StopThread)
    const resuming = h.isRunning(ResumeThread)
    const changingMode = h.isRunning(SetPermissionMode)
    const canSend = connected && thread.status === "idle" && model.draft.trim() !== "" && !sending

    return h.section.class("thread-panel").children(
      h.header.class("thread-header").children(
        h.div.class("thread-title-group").children(
          h.h2.class("thread-title").children(basenameOf(thread.cwd)),
          h.div.class("thread-subtitle").children(
            h.span.class("thread-cwd").children(thread.cwd),
            h.span.class("thread-meta-sep").children("·"),
            h.span.class("thread-provider").children(providerLabel(thread.provider)),
            h.span.class("thread-meta-sep").children("·"),
            h.span.class("thread-model").children(thread.model ?? "initializing…"),
          ),
        ),
        h.div.class("thread-header-actions").children(
          h.select
            .attr("aria-label", "Permission mode")
            .class("select", "thread-mode-select")
            .value(thread.permissionMode)
            .disabled(!connected || thread.status === "stopped" || changingMode)
            .on("change", ({ value }) =>
              ThreadPanelMessage.ChangedPermissionMode({ permissionMode: parsePermissionMode(value) })
            )
            .children(
              permissionModeOptionsFor(thread.provider).map((opt) =>
                h.option.key(opt.value).attr("value", opt.value).children(opt.label)
              ),
            ),
          h.span.class("badge", `badge-${thread.status}`).children(thread.status),
          thread.status === "stopped"
            ? h.button
              .attr("type", "button")
              .class("btn", "btn-primary")
              .disabled(!connected || resuming)
              .on("click", ThreadPanelMessage.ClickedResumeThread())
              .children(resuming ? "Resuming…" : "Resume Thread")
            : h.button
              .attr("type", "button")
              .class("btn", "btn-danger-ghost")
              .disabled(!connected || stopping)
              .on("click", ThreadPanelMessage.ClickedStopThread())
              .children(stopping ? "Stopping…" : "Stop Thread"),
        ),
      ),
      h.div.class("timeline").children(
        thread.items.length === 0
          ? h.div.class("timeline-empty").children(
            "Send a message below to start working in this directory.",
          )
          : thread.items.map((item) => renderTimelineItem(h, item, thread.provider)),
        h.div.ref(TimelineEnd).class("timeline-end"),
      ),
      thread.pendingApprovals.length > 0 &&
        h.section.attr("aria-label", "Pending approvals").class("approvals-panel").children(
          thread.pendingApprovals.map((approval) => {
            const resolving = model.resolvingApprovals.includes(approval.requestId)
            const reasonDraft = model.denyReasons[approval.requestId] ?? ""
            const disabled = resolving || !connected
            return h.div.key(approval.requestId).class("approval-card").children(
              h.header.class("approval-header").children(
                h.span.class("approval-title").children(`Approval required: ${approval.toolName}`),
                approval.reason !== null && h.span.class("approval-reason").children(approval.reason),
              ),
              h.pre.class("code-block").children(h.code(approval.inputJson)),
              h.div.class("approval-actions").children(
                h.input
                  .attrs({
                    type: "text",
                    "aria-label": `Deny reason for ${approval.toolName}`,
                    placeholder: "Optional deny reason…",
                  })
                  .class("input", "approval-deny-input")
                  .value(reasonDraft)
                  .disabled(disabled)
                  .on("input", ({ value }) =>
                    ThreadPanelMessage.UpdatedDenyReason({ requestId: approval.requestId, value })
                  ),
                h.button
                  .attr("type", "button")
                  .class("btn", "btn-allow")
                  .disabled(disabled)
                  .on(
                    "click",
                    ThreadPanelMessage.ClickedApproval({ requestId: approval.requestId, decision: "allow" }),
                  )
                  .children(resolving ? "Sending…" : "Allow"),
                h.button
                  .attr("type", "button")
                  .class("btn", "btn-deny")
                  .disabled(disabled)
                  .on(
                    "click",
                    ThreadPanelMessage.ClickedApproval({ requestId: approval.requestId, decision: "deny" }),
                  )
                  .children(resolving ? "Sending…" : "Deny"),
              ),
            )
          }),
        ),
      model.error !== null &&
        h.div.attr("role", "alert").class("panel-alert").children(
          h.span(model.error),
          h.button
            .attr("type", "button")
            .class("btn-close")
            .attr("aria-label", "Dismiss error")
            .on("click", ThreadPanelMessage.DismissedError())
            .children("×"),
        ),
      h.form.class("composer").on("submit", ThreadPanelMessage.SubmittedTurn()).children(
        h.textarea
          .attrs({
            "aria-label": "Message",
            rows: "3",
            placeholder: thread.status === "stopped"
              ? "Thread stopped — click Resume Thread to continue"
              : thread.status === "running"
              ? "Waiting for current turn to finish…"
              : `Ask ${providerLabel(thread.provider)} to inspect, edit, or run commands… (Enter to send, Shift+Enter for newline)`,
          })
          .class("composer-input")
          .value(model.draft)
          .disabled(thread.status === "stopped" || sending)
          .on("input", ({ value }) => ThreadPanelMessage.UpdatedDraft({ value }))
          .on(
            "keydown",
            ({ key, shift, composing }) =>
              key === "Enter" && !shift && !composing ? ThreadPanelMessage.SubmittedTurn() : undefined,
            { preventDefault: true },
          ),
        h.div.class("composer-actions").children(
          thread.status === "running" &&
            h.button
              .attr("type", "button")
              .class("btn", "btn-secondary")
              .disabled(!connected || interrupting)
              .on("click", ThreadPanelMessage.ClickedInterrupt())
              .children(interrupting ? "Interrupting…" : "Interrupt"),
          h.button
            .attr("type", "submit")
            .class("btn", "btn-primary")
            .disabled(!canSend)
            .children(sending ? "Sending…" : "Send"),
        ),
      ),
    )
  },
})

export const ThreadPanel = ThreadPanelNoDeps.pipe(
  Component.provide(
    Layer.mergeAll(
      SendTurn.layer,
      InterruptThread.layer,
      RespondToApproval.layer,
      StopThread.layer,
      ResumeThread.layer,
      SetPermissionMode.layer,
    ).pipe(Layer.provide(AdeClient.layer)),
  ),
)
