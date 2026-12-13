import * as stylex from "@stylexjs/stylex"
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
import { badgeToneStyle, sharedStyles } from "./sharedStyles"
import { colors, fonts } from "./tokens.stylex"
import {
  basenameOf,
  parsePermissionMode,
  permissionModeOptionsFor,
  providerLabel,
  ThreadState,
  type TimelineItem,
} from "./WorkspaceState"

const styles = stylex.create({
  threadPanel: {
    flex: 1,
    minHeight: 0,
    display: "flex",
    flexDirection: "column",
  },
  threadHeader: {
    display: "flex",
    alignItems: "center",
    justifyContent: "space-between",
    gap: 16,
    paddingBlock: 12,
    paddingInline: 20,
    borderBottomWidth: 1,
    borderBottomStyle: "solid",
    borderBottomColor: colors.border,
    backgroundColor: colors.bgSidebar,
  },
  threadTitleGroup: {
    minWidth: 0,
  },
  threadTitle: {
    margin: 0,
    fontSize: 15,
    fontWeight: 600,
  },
  threadSubtitle: {
    display: "flex",
    alignItems: "center",
    gap: 6,
    fontSize: 12,
    color: colors.textSecondary,
    overflow: "hidden",
    textOverflow: "ellipsis",
    whiteSpace: "nowrap",
  },
  threadHeaderActions: {
    display: "flex",
    alignItems: "center",
    gap: 10,
    flexShrink: 0,
  },
  threadModeSelect: {
    width: "auto",
    paddingBlock: 5,
    paddingInline: 8,
    fontSize: 12,
  },
  timeline: {
    flex: 1,
    minHeight: 0,
    overflowY: "auto",
    paddingBlock: 18,
    paddingInline: 20,
    display: "flex",
    flexDirection: "column",
    gap: 12,
  },
  timelineEmpty: {
    color: colors.textMuted,
    paddingBlock: 24,
    paddingInline: 0,
  },
  timelineEnd: {
    height: 1,
    flexShrink: 0,
  },
  msgUser: {
    borderRadius: 10,
    paddingBlock: 10,
    paddingInline: 14,
    borderWidth: 1,
    borderStyle: "solid",
    borderColor: colors.border,
    backgroundColor: colors.bgElevated,
    alignSelf: "flex-end",
    maxWidth: "82%",
  },
  msgAssistant: {
    borderRadius: 10,
    paddingBlock: 10,
    paddingInline: 14,
    borderWidth: 1,
    borderStyle: "solid",
    borderColor: colors.border,
    backgroundColor: colors.bgSurface,
    maxWidth: "92%",
  },
  msgHeader: {
    display: "flex",
    alignItems: "center",
    gap: 8,
    marginBottom: 4,
  },
  msgRole: {
    fontSize: 11,
    fontWeight: 700,
    textTransform: "uppercase",
    letterSpacing: "0.04em",
    color: colors.textSecondary,
  },
  msgBody: {
    whiteSpace: "pre-wrap",
    overflowWrap: "anywhere",
  },
  thinkingCard: {
    backgroundColor: colors.thinkingBg,
    borderWidth: 1,
    borderStyle: "dashed",
    borderColor: colors.border,
    borderRadius: 8,
    paddingBlock: 8,
    paddingInline: 12,
  },
  thinkingSummary: {
    display: "flex",
    alignItems: "center",
    justifyContent: "space-between",
    gap: 8,
    cursor: "pointer",
    fontSize: 12,
    color: colors.textSecondary,
  },
  thinkingBody: {
    marginTop: 8,
    fontSize: 13,
    color: colors.textSecondary,
    whiteSpace: "pre-wrap",
    overflowWrap: "anywhere",
  },
  toolCard: {
    backgroundColor: colors.bgSurface,
    borderWidth: 1,
    borderStyle: "solid",
    borderColor: colors.border,
    borderRadius: 8,
    paddingBlock: 8,
    paddingInline: 12,
  },
  toolSummary: {
    display: "flex",
    alignItems: "center",
    justifyContent: "space-between",
    gap: 8,
    cursor: "pointer",
    fontFamily: fonts.mono,
    fontSize: 12,
  },
  toolSummaryLeft: {
    display: "flex",
    alignItems: "center",
    gap: 8,
    minWidth: 0,
  },
  toolBody: {
    marginTop: 8,
    display: "flex",
    flexDirection: "column",
    gap: 8,
  },
  toolSectionLabel: {
    fontSize: 11,
    color: colors.textMuted,
    marginBottom: 2,
  },
  isSubagent: {
    marginLeft: 20,
    borderLeftWidth: 3,
    borderLeftStyle: "solid",
    borderLeftColor: colors.subagentBorder,
  },
  turnSummary: {
    fontSize: 12,
    color: colors.textMuted,
    paddingBlock: 2,
    paddingInline: 4,
  },
  errorNotice: {
    marginTop: 6,
    marginInline: 0,
    marginBottom: 0,
    paddingBlock: 8,
    paddingInline: 12,
    borderRadius: 6,
    backgroundColor: colors.dangerBgSoft,
    borderWidth: 1,
    borderStyle: "solid",
    borderColor: colors.dangerBorderStrong,
    color: colors.dangerText,
    fontSize: 13,
  },
  approvalsPanel: {
    paddingBlock: 10,
    paddingInline: 20,
    borderTopWidth: 1,
    borderTopStyle: "solid",
    borderTopColor: colors.border,
    backgroundColor: colors.warningBgSubtle,
    display: "flex",
    flexDirection: "column",
    gap: 10,
    maxHeight: "40vh",
    overflowY: "auto",
  },
  approvalCard: {
    borderWidth: 1,
    borderStyle: "solid",
    borderColor: colors.warningBorderStrong,
    backgroundColor: colors.bgSurface,
    borderRadius: 8,
    padding: 12,
    display: "flex",
    flexDirection: "column",
    gap: 8,
  },
  approvalHeader: {
    display: "flex",
    flexWrap: "wrap",
    alignItems: "baseline",
    justifyContent: "space-between",
    gap: 8,
  },
  approvalTitle: {
    fontWeight: 600,
    color: colors.warningText,
  },
  approvalReason: {
    fontSize: 12,
    color: colors.textSecondary,
  },
  approvalActions: {
    display: "flex",
    alignItems: "center",
    gap: 8,
  },
  approvalDenyInput: {
    flex: 1,
  },
  panelAlert: {
    marginTop: 0,
    marginInline: 20,
    marginBottom: 8,
    paddingBlock: 8,
    paddingInline: 12,
    borderRadius: 6,
    backgroundColor: colors.dangerBgSoft,
    borderWidth: 1,
    borderStyle: "solid",
    borderColor: colors.dangerBorderStrong,
    color: colors.dangerText,
    display: "flex",
    alignItems: "center",
    justifyContent: "space-between",
    gap: 12,
  },
  btnClose: {
    backgroundColor: "transparent",
    borderWidth: 0,
    borderStyle: "none",
    color: "inherit",
    fontSize: 16,
    lineHeight: 1,
    cursor: "pointer",
    paddingBlock: 0,
    paddingInline: 4,
  },
  composer: {
    paddingTop: 12,
    paddingInline: 20,
    paddingBottom: 16,
    borderTopWidth: 1,
    borderTopStyle: "solid",
    borderTopColor: colors.border,
    backgroundColor: colors.bgSidebar,
    display: "flex",
    flexDirection: "column",
    gap: 8,
  },
  composerInput: {
    resize: "vertical",
    minHeight: 68,
    maxHeight: 220,
    lineHeight: 1.45,
  },
  composerActions: {
    display: "flex",
    justifyContent: "flex-end",
    gap: 8,
  },
})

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
      return h.article.key(item.id).attrs(stylex.attrs(styles.msgUser)).children(
        h.header.attrs(stylex.attrs(styles.msgHeader)).children(
          h.span.attr("data-testid", "msg-role").attrs(stylex.attrs(styles.msgRole)).children("You"),
        ),
        h.div.attrs(stylex.attrs(styles.msgBody)).children(item.text),
      )
    case "Thinking": {
      const isSubagent = item.parentToolUseId !== null
      return h.details
        .key(item.id)
        .attrs(stylex.attrs(styles.thinkingCard, isSubagent && styles.isSubagent))
        .children(
          h.summary.attrs(stylex.attrs(styles.thinkingSummary)).children(
            h.span(isSubagent ? "Subagent thinking" : "Thinking"),
            item.streaming &&
              h.span.attrs(stylex.attrs(sharedStyles.badge, sharedStyles.badgeRunning)).children("streaming"),
          ),
          h.div.attrs(stylex.attrs(styles.thinkingBody)).children(item.text || "…"),
        )
    }
    case "AssistantMessage": {
      const isSubagent = item.parentToolUseId !== null
      return h.article
        .key(item.id)
        .attrs(stylex.attrs(styles.msgAssistant, isSubagent && styles.isSubagent))
        .children(
          h.header.attrs(stylex.attrs(styles.msgHeader)).children(
            h.span
              .attr("data-testid", "msg-role")
              .attrs(stylex.attrs(styles.msgRole))
              .children(isSubagent ? "Subagent" : providerLabel(provider)),
            item.streaming &&
              h.span.attrs(stylex.attrs(sharedStyles.badge, sharedStyles.badgeRunning)).children("streaming"),
          ),
          item.text !== ""
            ? renderMarkdown(h, item.text)
            : h.div.attrs(stylex.attrs(styles.msgBody)).children(item.streaming ? "…" : ""),
        )
    }
    case "ToolCall": {
      const isSubagent = item.parentToolUseId !== null
      return h.details
        .key(item.id)
        .attrs(stylex.attrs(styles.toolCard, isSubagent && styles.isSubagent))
        .children(
          h.summary.attrs(stylex.attrs(styles.toolSummary)).children(
            h.span.attrs(stylex.attrs(styles.toolSummaryLeft)).children(
              isSubagent &&
                h.span
                  .attr("data-testid", "badge-subagent")
                  .attrs(stylex.attrs(sharedStyles.badge, sharedStyles.badgeSubagent))
                  .children("subagent"),
              h.span(item.name),
            ),
            h.span
              .attrs(stylex.attrs(sharedStyles.badge, badgeToneStyle(item.status)))
              .children(item.status === "completed" ? "done" : item.status),
          ),
          h.div.attrs(stylex.attrs(styles.toolBody)).children(
            h.div.attrs(stylex.attrs(styles.toolSectionLabel)).children("Input"),
            h.pre.attrs(stylex.attrs(sharedStyles.codeBlock)).children(h.code(item.inputJson)),
            item.output !== null &&
              h.div.children(
                h.div
                  .attrs(stylex.attrs(styles.toolSectionLabel))
                  .children(item.status === "error" ? "Error output" : "Output"),
                h.pre.attrs(stylex.attrs(sharedStyles.codeBlock)).children(h.code(item.output)),
              ),
          ),
        )
    }
    case "TurnSummary": {
      const parts: Array<string> = [item.status]
      if (item.durationMs !== null) parts.push(`${(item.durationMs / 1000).toFixed(1)}s`)
      if (item.costUsd !== null) parts.push(`$${item.costUsd.toFixed(4)}`)
      return h.div.key(item.id).attrs(stylex.attrs(styles.turnSummary)).children(
        h.span(parts.join(" · ")),
        item.error !== null && h.p.attr("role", "alert").attrs(stylex.attrs(styles.errorNotice)).children(item.error),
      )
    }
    case "ErrorNotice":
      return h.div
        .key(item.id)
        .attr("role", "alert")
        .attrs(stylex.attrs(styles.errorNotice))
        .children(item.message)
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

    return h.section.attrs(stylex.attrs(styles.threadPanel)).children(
      h.header.attrs(stylex.attrs(styles.threadHeader)).children(
        h.div.attrs(stylex.attrs(styles.threadTitleGroup)).children(
          h.h2.attrs(stylex.attrs(styles.threadTitle)).children(basenameOf(thread.cwd)),
          h.div.attrs(stylex.attrs(styles.threadSubtitle)).children(
            h.span(thread.cwd),
            h.span("·"),
            h.span.attr("data-testid", "thread-provider").children(providerLabel(thread.provider)),
            h.span("·"),
            h.span(thread.model ?? "initializing…"),
          ),
        ),
        h.div.attrs(stylex.attrs(styles.threadHeaderActions)).children(
          h.select
            .attr("aria-label", "Permission mode")
            .attrs(stylex.attrs(sharedStyles.select, styles.threadModeSelect))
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
          h.span.attrs(stylex.attrs(sharedStyles.badge, badgeToneStyle(thread.status))).children(thread.status),
          thread.status === "stopped"
            ? h.button
              .attr("type", "button")
              .attrs(stylex.attrs(sharedStyles.btn, sharedStyles.btnPrimary))
              .disabled(!connected || resuming)
              .on("click", ThreadPanelMessage.ClickedResumeThread())
              .children(resuming ? "Resuming…" : "Resume Thread")
            : h.button
              .attr("type", "button")
              .attrs(stylex.attrs(sharedStyles.btn, sharedStyles.btnDangerGhost))
              .disabled(!connected || stopping)
              .on("click", ThreadPanelMessage.ClickedStopThread())
              .children(stopping ? "Stopping…" : "Stop Thread"),
        ),
      ),
      h.div.attrs(stylex.attrs(styles.timeline)).children(
        thread.items.length === 0
          ? h.div.attrs(stylex.attrs(styles.timelineEmpty)).children(
            "Send a message below to start working in this directory.",
          )
          : thread.items.map((item) => renderTimelineItem(h, item, thread.provider)),
        h.div.ref(TimelineEnd).attrs(stylex.attrs(styles.timelineEnd)),
      ),
      thread.pendingApprovals.length > 0 &&
        h.section
          .attr("aria-label", "Pending approvals")
          .attrs(stylex.attrs(styles.approvalsPanel))
          .children(
            thread.pendingApprovals.map((approval) => {
              const resolving = model.resolvingApprovals.includes(approval.requestId)
              const reasonDraft = model.denyReasons[approval.requestId] ?? ""
              const disabled = resolving || !connected
              return h.div.key(approval.requestId).attrs(stylex.attrs(styles.approvalCard)).children(
                h.header.attrs(stylex.attrs(styles.approvalHeader)).children(
                  h.span.attrs(stylex.attrs(styles.approvalTitle)).children(`Approval required: ${approval.toolName}`),
                  approval.reason !== null &&
                    h.span.attrs(stylex.attrs(styles.approvalReason)).children(approval.reason),
                ),
                h.pre.attrs(stylex.attrs(sharedStyles.codeBlock)).children(h.code(approval.inputJson)),
                h.div.attrs(stylex.attrs(styles.approvalActions)).children(
                  h.input
                    .attrs({
                      type: "text",
                      "aria-label": `Deny reason for ${approval.toolName}`,
                      placeholder: "Optional deny reason…",
                    })
                    .attrs(stylex.attrs(sharedStyles.input, styles.approvalDenyInput))
                    .value(reasonDraft)
                    .disabled(disabled)
                    .on("input", ({ value }) =>
                      ThreadPanelMessage.UpdatedDenyReason({ requestId: approval.requestId, value })
                    ),
                  h.button
                    .attr("type", "button")
                    .attrs(stylex.attrs(sharedStyles.btn, sharedStyles.btnAllow))
                    .disabled(disabled)
                    .on(
                      "click",
                      ThreadPanelMessage.ClickedApproval({ requestId: approval.requestId, decision: "allow" }),
                    )
                    .children(resolving ? "Sending…" : "Allow"),
                  h.button
                    .attr("type", "button")
                    .attrs(stylex.attrs(sharedStyles.btn, sharedStyles.btnDeny))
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
        h.div.attr("role", "alert").attrs(stylex.attrs(styles.panelAlert)).children(
          h.span(model.error),
          h.button
            .attr("type", "button")
            .attrs(stylex.attrs(styles.btnClose))
            .attr("aria-label", "Dismiss error")
            .on("click", ThreadPanelMessage.DismissedError())
            .children("×"),
        ),
      h.form.attrs(stylex.attrs(styles.composer)).on("submit", ThreadPanelMessage.SubmittedTurn()).children(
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
          .attrs(stylex.attrs(sharedStyles.input, styles.composerInput))
          .value(model.draft)
          .disabled(thread.status === "stopped" || sending)
          .on("input", ({ value }) => ThreadPanelMessage.UpdatedDraft({ value }))
          .on(
            "keydown",
            ({ key, shift, composing }) =>
              key === "Enter" && !shift && !composing ? ThreadPanelMessage.SubmittedTurn() : undefined,
            { preventDefault: true },
          ),
        h.div.attrs(stylex.attrs(styles.composerActions)).children(
          thread.status === "running" &&
            h.button
              .attr("type", "button")
              .attrs(stylex.attrs(sharedStyles.btn, sharedStyles.btnSecondary))
              .disabled(!connected || interrupting)
              .on("click", ThreadPanelMessage.ClickedInterrupt())
              .children(interrupting ? "Interrupting…" : "Interrupt"),
          h.button
            .attr("type", "submit")
            .attrs(stylex.attrs(sharedStyles.btn, sharedStyles.btnPrimary))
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
