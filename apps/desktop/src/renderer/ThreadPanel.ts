import * as stylex from "@stylexjs/stylex"
import { Layer, Schema } from "effect"
import { Command, Component, UiSchema } from "effect/ui"
import { Html, HtmlCommand } from "effect/ui/html"
import {
  AgentSettings,
  Decision,
  defaultAgentSettings,
  ProviderCatalogEntry,
  type ProviderKind,
} from "@ade/protocol"
import { AdeClient } from "./AdeClient"
import { InterruptThread, RespondToApproval, SendTurn, SetEffort, SetModel } from "./Commands"
import { renderMarkdown } from "./MarkdownView"
import { badgeToneStyle, sharedStyles } from "./sharedStyles"
import { colors, fonts } from "./tokens.stylex"
import { parseToolInput, type QuestionItem, summarizeToolInput } from "./ToolCallParser"
import { renderToolInput } from "./ToolCallView"
import {
  basenameOf,
  effortLabel,
  modelDisplayName,
  parseEffortLevel,
  providerLabel,
  resolveEffortSelect,
  resolveThreadModelSelect,
  supportedEffortsForModel,
  ThreadState,
  type TimelineItem,
  visibleModelsForProvider,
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
    flex: 1,
  },
  toolName: {
    fontWeight: 600,
    flexShrink: 0,
  },
  toolPreview: {
    minWidth: 0,
    overflow: "hidden",
    textOverflow: "ellipsis",
    whiteSpace: "nowrap",
    color: colors.textSecondary,
    fontWeight: 400,
  },
  toolSummaryRight: {
    display: "flex",
    alignItems: "center",
    gap: 6,
    flexShrink: 0,
  },
  toolStatAdd: {
    color: colors.successText,
    fontSize: 11,
    fontWeight: 600,
  },
  toolStatDel: {
    color: colors.dangerText,
    fontSize: 11,
    fontWeight: 600,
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
  toolErrorCodeBlock: {
    borderColor: colors.dangerBorderStrong,
    color: colors.dangerText,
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
    maxHeight: "55vh",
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
  questionApprovalCard: {
    borderColor: colors.borderFocus,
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
  questionApprovalTitle: {
    fontWeight: 600,
    color: colors.runningText,
  },
  approvalReason: {
    fontSize: 12,
    color: colors.textSecondary,
  },
  approvalHints: {
    display: "flex",
    flexWrap: "wrap",
    gap: 6,
    fontSize: 11,
    color: colors.textSecondary,
  },
  approvalActions: {
    display: "flex",
    flexWrap: "wrap",
    alignItems: "center",
    gap: 8,
  },
  approvalDenyInput: {
    flex: 1,
    minWidth: 160,
  },
  questionFieldset: {
    borderWidth: 1,
    borderStyle: "solid",
    borderColor: colors.border,
    borderRadius: 6,
    paddingBlock: 8,
    paddingInline: 10,
    margin: 0,
    display: "flex",
    flexDirection: "column",
    gap: 6,
    backgroundColor: colors.bgInput,
  },
  questionLegend: {
    paddingInline: 6,
    display: "flex",
    flexWrap: "wrap",
    alignItems: "center",
    gap: 6,
    fontSize: 13,
    fontWeight: 600,
    color: colors.textPrimary,
  },
  questionPill: {
    fontFamily: fonts.mono,
    fontSize: 11,
    fontWeight: 500,
    paddingBlock: 1,
    paddingInline: 6,
    borderRadius: 4,
    backgroundColor: colors.bgElevated,
    borderWidth: 1,
    borderStyle: "solid",
    borderColor: colors.border,
    color: colors.textSecondary,
  },
  questionOptionCard: {
    display: "flex",
    flexDirection: "column",
    gap: 4,
    paddingBlock: 6,
    paddingInline: 8,
    borderRadius: 6,
    borderWidth: 1,
    borderStyle: "solid",
    borderColor: colors.border,
    backgroundColor: colors.bgSurface,
  },
  questionOptionCardSelected: {
    borderColor: colors.borderFocus,
    backgroundColor: colors.runningBg,
  },
  questionOptionLabel: {
    display: "flex",
    alignItems: "center",
    gap: 8,
    cursor: "pointer",
    fontSize: 13,
    fontWeight: 500,
    color: colors.textPrimary,
  },
  questionOptionInput: {
    margin: 0,
    cursor: "pointer",
    accentColor: colors.accent,
  },
  questionOptionDetails: {
    paddingLeft: 22,
    display: "flex",
    flexDirection: "column",
    gap: 4,
  },
  questionOptionDesc: {
    fontSize: 12,
    color: colors.textSecondary,
    overflowWrap: "anywhere",
  },
  questionOptionPreview: {
    maxHeight: 160,
  },
  questionOtherRow: {
    display: "flex",
    flexWrap: "wrap",
    alignItems: "center",
    gap: 8,
    paddingBlock: 6,
    paddingInline: 8,
    borderRadius: 6,
    borderWidth: 1,
    borderStyle: "solid",
    borderColor: colors.border,
    backgroundColor: colors.bgSurface,
  },
  questionOtherInput: {
    flex: 1,
    minWidth: 180,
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
  archivedNotice: {
    paddingBlock: 14,
    paddingInline: 20,
    borderTopWidth: 1,
    borderTopStyle: "solid",
    borderTopColor: colors.border,
    backgroundColor: colors.bgSidebar,
    color: colors.textSecondary,
    fontSize: 13,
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
  composerFooter: {
    display: "flex",
    alignItems: "center",
    justifyContent: "space-between",
    flexWrap: "wrap",
    gap: 8,
  },
  composerControls: {
    display: "flex",
    alignItems: "center",
    flexWrap: "wrap",
    gap: 12,
    minWidth: 0,
  },
  composerModelGroup: {
    display: "flex",
    alignItems: "center",
    gap: 8,
    minWidth: 0,
  },
  composerModelLabel: {
    fontSize: 12,
    color: colors.textSecondary,
    flexShrink: 0,
  },
  composerModelSelect: {
    width: "auto",
    maxWidth: 260,
    paddingBlock: 5,
    paddingInline: 8,
    fontSize: 12,
  },
  composerActions: {
    display: "flex",
    justifyContent: "flex-end",
    gap: 8,
  },
})

export const QuestionAnswerDraft = Schema.Struct({
  selected: Schema.Array(Schema.String),
  useOther: Schema.Boolean,
  otherText: Schema.String,
})
export type QuestionAnswerDraft = typeof QuestionAnswerDraft.Type

const emptyQuestionDraft: QuestionAnswerDraft = {
  selected: [],
  useOther: false,
  otherText: "",
}

/** Resolves UI draft selections into `answers` keyed by question text and reports whether all questions have answers. */
export function buildQuestionAnswers(
  questions: ReadonlyArray<QuestionItem>,
  drafts: Readonly<Record<string, QuestionAnswerDraft>> | undefined,
): { readonly answers: Record<string, string>; readonly allAnswered: boolean } {
  const answers: Record<string, string> = {}
  let allAnswered = questions.length > 0

  for (let i = 0; i < questions.length; i++) {
    const q = questions[i]!
    const draft = drafts?.[String(i)] ?? emptyQuestionDraft
    let answer = ""
    if (q.multiSelect) {
      const picked = q.options.map((o) => o.label).filter((lbl) => draft.selected.includes(lbl))
      if (draft.useOther) {
        const trimmed = draft.otherText.trim()
        if (trimmed !== "") picked.push(trimmed)
      }
      answer = picked.join(", ")
    } else {
      answer = draft.useOther ? draft.otherText.trim() : (draft.selected[0] ?? "")
    }
    if (answer === "") {
      allAnswered = false
    } else {
      answers[q.question] = answer
    }
  }

  return { answers, allAnswered }
}

export const ThreadPanelMessage = UiSchema.TaggedEnum({
  UpdatedDraft: { value: Schema.String },
  SubmittedTurn: {},
  SucceededSendTurn: {},
  FailedSendTurn: { message: Schema.String },
  ClickedInterrupt: {},
  SucceededInterrupt: {},
  FailedInterrupt: { message: Schema.String },
  UpdatedDenyReason: { requestId: Schema.String, value: Schema.String },
  ClickedApproval: {
    requestId: Schema.String,
    decision: Decision,
    optionId: Schema.optional(Schema.String),
  },
  SelectedQuestionOption: {
    requestId: Schema.String,
    questionIndex: Schema.Int,
    label: Schema.String,
    multiSelect: Schema.Boolean,
    checked: Schema.Boolean,
  },
  ToggledQuestionOther: {
    requestId: Schema.String,
    questionIndex: Schema.Int,
    multiSelect: Schema.Boolean,
    checked: Schema.Boolean,
  },
  UpdatedQuestionOtherText: {
    requestId: Schema.String,
    questionIndex: Schema.Int,
    multiSelect: Schema.Boolean,
    value: Schema.String,
  },
  SubmittedQuestionAnswers: {
    requestId: Schema.String,
    answers: Schema.Record(Schema.String, Schema.String),
  },
  SucceededApproval: { requestId: Schema.String },
  FailedApproval: { requestId: Schema.String, message: Schema.String },
  ChangedModel: { model: Schema.String },
  SucceededSetModel: {},
  FailedSetModel: { message: Schema.String },
  ChangedEffort: { effort: Schema.String },
  SucceededSetEffort: {},
  FailedSetEffort: { message: Schema.String },
  DismissedError: {},
  AppendedTimeline: {},
})

const TimelineEnd = Html.ref("TimelineEnd", "div")

function omitKey<V>(record: Record<string, V>, key: string): Record<string, V> {
  const next: Record<string, V> = {}
  for (const [k, v] of Object.entries(record)) {
    if (k !== key) next[k] = v
  }
  return next
}

function updateQuestionDraft(
  prevAll: Record<string, Record<string, QuestionAnswerDraft>>,
  requestId: string,
  questionIndex: number,
  updater: (current: QuestionAnswerDraft) => QuestionAnswerDraft,
): Record<string, Record<string, QuestionAnswerDraft>> {
  const prevReq = prevAll[requestId] ?? {}
  const key = String(questionIndex)
  const current = prevReq[key] ?? emptyQuestionDraft
  return {
    ...prevAll,
    [requestId]: {
      ...prevReq,
      [key]: updater(current),
    },
  }
}

const renderTimelineItem = (
  h: Html.H<typeof ThreadPanelMessage.Type>,
  item: TimelineItem,
  provider: ProviderKind,
  cwd: string,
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
      const parsed = parseToolInput(item.name, item.inputJson)
      const summary = summarizeToolInput(parsed, cwd)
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
              h.span.attrs(stylex.attrs(styles.toolName)).children(item.name),
              summary.subtitle !== null &&
                h.span
                  .attr("data-testid", "tool-summary-preview")
                  .attr("title", summary.subtitle)
                  .attrs(stylex.attrs(styles.toolPreview))
                  .children(summary.subtitle),
            ),
            h.span.attrs(stylex.attrs(styles.toolSummaryRight)).children(
              summary.additions !== null &&
                summary.additions > 0 &&
                h.span.attrs(stylex.attrs(styles.toolStatAdd)).children(`+${summary.additions}`),
              summary.deletions !== null &&
                summary.deletions > 0 &&
                h.span.attrs(stylex.attrs(styles.toolStatDel)).children(`-${summary.deletions}`),
              h.span
                .attrs(stylex.attrs(sharedStyles.badge, badgeToneStyle(item.status)))
                .children(item.status === "completed" ? "done" : item.status),
            ),
          ),
          h.div.attrs(stylex.attrs(styles.toolBody)).children(
            parsed._tag === "Raw" && h.div.attrs(stylex.attrs(styles.toolSectionLabel)).children("Input"),
            renderToolInput(h, {
              toolName: item.name,
              inputJson: item.inputJson,
              cwd,
              parsed,
            }),
            item.output !== null &&
              h.div.children(
                h.div
                  .attrs(stylex.attrs(styles.toolSectionLabel))
                  .children(item.status === "error" ? "Error output" : "Output"),
                h.pre
                  .attrs(stylex.attrs(sharedStyles.codeBlock, item.status === "error" && styles.toolErrorCodeBlock))
                  .children(h.code(item.output)),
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
    /** Its worktree was deleted: the history stays readable, but it takes no more messages. */
    archived: Schema.optional(Schema.Boolean),
    agentSettings: Schema.optional(AgentSettings),
    providerCatalog: Schema.optional(Schema.NullOr(ProviderCatalogEntry)),
    modelsLoading: Schema.optional(Schema.Boolean),
  }),
  model: Schema.Struct({
    draft: Schema.String,
    denyReasons: Schema.Record(Schema.String, Schema.String),
    questionDrafts: Schema.Record(Schema.String, Schema.Record(Schema.String, QuestionAnswerDraft)),
    resolvingApprovals: Schema.Array(Schema.String),
    error: Schema.NullOr(Schema.String),
  }),
  message: ThreadPanelMessage,
}).make({
  init: () => ({
    draft: "",
    denyReasons: {},
    questionDrafts: {},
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
      if (text === "" || $.props.thread.status !== "idle" || !$.props.connected || $.props.archived === true) {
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
    ClickedApproval: ($, { requestId, decision, optionId }) => {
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
          ...(optionId !== undefined ? { optionId } : {}),
        }).pipe(
          Command.match({
            onSuccess: () => ThreadPanelMessage.SucceededApproval({ requestId }),
            onFailure: (err) => ThreadPanelMessage.FailedApproval({ requestId, message: err.message }),
          }),
        ),
      )
    },
    SelectedQuestionOption: ($, { requestId, questionIndex, label, multiSelect, checked }) =>
      $.evolve({
        questionDrafts: (prev) =>
          updateQuestionDraft(prev, requestId, questionIndex, (cur) =>
            multiSelect
              ? {
                ...cur,
                selected: checked
                  ? (cur.selected.includes(label) ? cur.selected : [...cur.selected, label])
                  : cur.selected.filter((l) => l !== label),
              }
              : { ...cur, selected: [label], useOther: false }),
      }),
    ToggledQuestionOther: ($, { requestId, questionIndex, multiSelect, checked }) =>
      $.evolve({
        questionDrafts: (prev) =>
          updateQuestionDraft(prev, requestId, questionIndex, (cur) =>
            multiSelect
              ? { ...cur, useOther: checked }
              : { ...cur, selected: [], useOther: true }),
      }),
    UpdatedQuestionOtherText: ($, { requestId, questionIndex, multiSelect, value }) =>
      $.evolve({
        questionDrafts: (prev) =>
          updateQuestionDraft(prev, requestId, questionIndex, (cur) =>
            multiSelect
              ? { ...cur, otherText: value, useOther: value.trim() !== "" ? true : cur.useOther }
              : { ...cur, selected: [], useOther: true, otherText: value }),
      }),
    SubmittedQuestionAnswers: ($, { requestId, answers }) => {
      if (!$.props.connected || $.model.resolvingApprovals.includes(requestId)) {
        return $.model
      }
      return $.evolve({
        error: null,
        resolvingApprovals: (prev) => [...prev, requestId],
      }).run(
        RespondToApproval.make({
          threadId: $.props.thread.threadId,
          requestId,
          decision: "allow",
          message: null,
          answers,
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
        questionDrafts: (prev) => omitKey(prev, requestId),
      }),
    FailedApproval: ($, { requestId, message }) =>
      $.evolve({
        error: message,
        resolvingApprovals: (prev) => prev.filter((id) => id !== requestId),
      }),
    ChangedModel: ($, { model }) => {
      if (
        !$.props.connected ||
        $.props.archived === true ||
        $.props.thread.status === "running" ||
        model === ""
      ) {
        return $.model
      }
      return $.evolve({ error: null }).run(
        SetModel.make({
          threadId: $.props.thread.threadId,
          model,
        }).pipe(
          Command.match({
            onSuccess: () => ThreadPanelMessage.SucceededSetModel(),
            onFailure: (err) => ThreadPanelMessage.FailedSetModel({ message: err.message }),
          }),
        ),
      )
    },
    SucceededSetModel: ($) => $.model,
    FailedSetModel: ($, { message }) => $.evolve({ error: message }),
    ChangedEffort: ($, { effort }) => {
      if (
        !$.props.connected ||
        $.props.archived === true ||
        $.props.thread.status === "running"
      ) {
        return $.model
      }
      const parsed = parseEffortLevel(effort)
      if (parsed === null || parsed === $.props.thread.effort) {
        return $.model
      }
      return $.evolve({ error: null }).run(
        SetEffort.make({
          threadId: $.props.thread.threadId,
          effort: parsed,
        }).pipe(
          Command.match({
            onSuccess: () => ThreadPanelMessage.SucceededSetEffort(),
            onFailure: (err) => ThreadPanelMessage.FailedSetEffort({ message: err.message }),
          }),
        ),
      )
    },
    SucceededSetEffort: ($) => $.model,
    FailedSetEffort: ($, { message }) => $.evolve({ error: message }),
    DismissedError: ($) => $.evolve({ error: null }),
    AppendedTimeline: ($) =>
      $.run(Command.asNoop(HtmlCommand.ScrollIntoView.make({ ref: TimelineEnd, options: { block: "end" } }))),
  },
  view: (h, model) => {
    const { thread, connected, providerCatalog, modelsLoading } = h.props
    const archived = h.props.archived === true
    const sending = h.isRunning(SendTurn)
    const interrupting = h.isRunning(InterruptThread)
    const changingModel = h.isRunning(SetModel)
    const changingEffort = h.isRunning(SetEffort)
    const canSend = connected && thread.status === "idle" && model.draft.trim() !== "" && !sending
    const agentSettings = h.props.agentSettings ?? defaultAgentSettings
    const visibleModels = visibleModelsForProvider(providerCatalog, agentSettings)
    const modelSelect = resolveThreadModelSelect(thread.model, visibleModels, providerCatalog)
    const modelSelectId = `thread-model-${thread.threadId}`
    const supportedEfforts = supportedEffortsForModel(thread.model, providerCatalog)
    const effortSelect = resolveEffortSelect(thread.effort, supportedEfforts)
    const effortSelectId = `thread-effort-${thread.threadId}`

    return h.section.attrs(stylex.attrs(styles.threadPanel)).children(
      h.header.attrs(stylex.attrs(styles.threadHeader)).children(
        h.div.attrs(stylex.attrs(styles.threadTitleGroup)).children(
          h.h2.attrs(stylex.attrs(styles.threadTitle)).children(basenameOf(thread.cwd)),
          h.div.attrs(stylex.attrs(styles.threadSubtitle)).children(
            h.span(thread.cwd),
            h.span("·"),
            h.span.attr("data-testid", "thread-provider").children(providerLabel(thread.provider)),
            h.span("·"),
            h.span(modelDisplayName(thread.model, providerCatalog) ?? "initializing…"),
            thread.effort !== null && h.span("·"),
            thread.effort !== null && h.span(effortLabel(thread.effort)),
          ),
        ),
        h.div.attrs(stylex.attrs(styles.threadHeaderActions)).children(
          h.span.attrs(stylex.attrs(sharedStyles.badge, badgeToneStyle(thread.status))).children(thread.status),
        ),
      ),
      h.div.attrs(stylex.attrs(styles.timeline)).children(
        thread.items.length === 0
          ? h.div.attrs(stylex.attrs(styles.timelineEmpty)).children(
            "Send a message below to start working in this directory.",
          )
          : thread.items.map((item) => renderTimelineItem(h, item, thread.provider, thread.cwd)),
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
              const parsed = parseToolInput(approval.toolName, approval.inputJson)

              if (parsed._tag === "AskQuestion") {
                const reqDrafts = model.questionDrafts[approval.requestId]
                const { answers, allAnswered } = buildQuestionAnswers(parsed.questions, reqDrafts)
                const submitLabel = resolving
                  ? "Sending…"
                  : parsed.questions.length === 1
                  ? "Submit answer"
                  : "Submit answers"

                return h.div
                  .key(approval.requestId)
                  .attr("data-testid", "approval-question-card")
                  .attrs(stylex.attrs(styles.approvalCard, styles.questionApprovalCard))
                  .children(
                    h.header.attrs(stylex.attrs(styles.approvalHeader)).children(
                      h.span.attrs(stylex.attrs(styles.questionApprovalTitle)).children(
                        parsed.questions.length === 1 ? "Question" : `Questions (${parsed.questions.length})`,
                      ),
                      approval.reason !== null &&
                        h.span.attrs(stylex.attrs(styles.approvalReason)).children(approval.reason),
                    ),
                    parsed.questions.map((q, qIndex) => {
                      const draft = reqDrafts?.[String(qIndex)] ?? emptyQuestionDraft
                      const inputType = q.multiSelect ? "checkbox" : "radio"
                      const groupName = `q-${approval.requestId}-${qIndex}`

                      return h.fieldset
                        .key(groupName)
                        .attrs(stylex.attrs(styles.questionFieldset))
                        .children(
                          h.legend.attrs(stylex.attrs(styles.questionLegend)).children(
                            q.header !== null && h.span.attrs(stylex.attrs(styles.questionPill)).children(q.header),
                            h.span(q.question),
                            q.multiSelect && h.span.attrs(stylex.attrs(styles.questionPill)).children("multi-select"),
                          ),
                          q.options.map((opt, optIdx) => {
                            const isSelected = draft.selected.includes(opt.label) && (q.multiSelect || !draft.useOther)
                            return h.div
                              .key(`opt-${qIndex}-${optIdx}`)
                              .attrs(stylex.attrs(styles.questionOptionCard, isSelected && styles.questionOptionCardSelected))
                              .children(
                                h.label.attrs(stylex.attrs(styles.questionOptionLabel)).children(
                                  h.input
                                    .attrs({
                                      type: inputType,
                                      ...(q.multiSelect ? {} : { name: groupName }),
                                    })
                                    .attrs(stylex.attrs(styles.questionOptionInput))
                                    .checked(isSelected)
                                    .disabled(disabled)
                                    .on("change", ({ checked }) =>
                                      ThreadPanelMessage.SelectedQuestionOption({
                                        requestId: approval.requestId,
                                        questionIndex: qIndex,
                                        label: opt.label,
                                        multiSelect: q.multiSelect,
                                        checked,
                                      })
                                    ),
                                  h.span(opt.label),
                                ),
                                (opt.description !== null || opt.preview !== null) &&
                                  h.div.attrs(stylex.attrs(styles.questionOptionDetails)).children(
                                    opt.description !== null &&
                                      h.div.attrs(stylex.attrs(styles.questionOptionDesc)).children(opt.description),
                                    opt.preview !== null &&
                                      h.pre
                                        .attrs(stylex.attrs(sharedStyles.codeBlock, styles.questionOptionPreview))
                                        .children(h.code(opt.preview)),
                                  ),
                              )
                          }),
                          h.div
                            .attrs(
                              stylex.attrs(
                                styles.questionOtherRow,
                                draft.useOther && styles.questionOptionCardSelected,
                              ),
                            )
                            .children(
                              h.label.attrs(stylex.attrs(styles.questionOptionLabel)).children(
                                h.input
                                  .attrs({
                                    type: inputType,
                                    ...(q.multiSelect ? {} : { name: groupName }),
                                  })
                                  .attrs(stylex.attrs(styles.questionOptionInput))
                                  .checked(draft.useOther)
                                  .disabled(disabled)
                                  .on("change", ({ checked }) =>
                                    ThreadPanelMessage.ToggledQuestionOther({
                                      requestId: approval.requestId,
                                      questionIndex: qIndex,
                                      multiSelect: q.multiSelect,
                                      checked,
                                    })
                                  ),
                                h.span("Other"),
                              ),
                              h.input
                                .attrs({
                                  type: "text",
                                  "aria-label": `Other answer for ${q.question}`,
                                  placeholder: "Type a custom answer…",
                                })
                                .attrs(stylex.attrs(sharedStyles.input, styles.questionOtherInput))
                                .value(draft.otherText)
                                .disabled(disabled)
                                .on("input", ({ value }) =>
                                  ThreadPanelMessage.UpdatedQuestionOtherText({
                                    requestId: approval.requestId,
                                    questionIndex: qIndex,
                                    multiSelect: q.multiSelect,
                                    value,
                                  })
                                ),
                            ),
                        )
                    }),
                    h.div.attrs(stylex.attrs(styles.approvalActions)).children(
                      h.input
                        .attrs({
                          type: "text",
                          "aria-label": `Deny reason for ${approval.toolName}`,
                          placeholder: "Or decline with a note…",
                        })
                        .attrs(stylex.attrs(sharedStyles.input, styles.approvalDenyInput))
                        .value(reasonDraft)
                        .disabled(disabled)
                        .on("input", ({ value }) =>
                          ThreadPanelMessage.UpdatedDenyReason({ requestId: approval.requestId, value })
                        ),
                      h.button
                        .attr("type", "button")
                        .attrs(stylex.attrs(sharedStyles.btn, sharedStyles.btnPrimary))
                        .disabled(disabled || !allAnswered)
                        .on(
                          "click",
                          ThreadPanelMessage.SubmittedQuestionAnswers({
                            requestId: approval.requestId,
                            answers,
                          }),
                        )
                        .children(submitLabel),
                      h.button
                        .attr("type", "button")
                        .attrs(stylex.attrs(sharedStyles.btn, sharedStyles.btnDeny))
                        .disabled(disabled)
                        .on(
                          "click",
                          ThreadPanelMessage.ClickedApproval({ requestId: approval.requestId, decision: "deny" }),
                        )
                        .children(resolving ? "Sending…" : "Decline"),
                    ),
                  )
              }

              const optionsWithDescriptions = (approval.options ?? []).filter(
                (opt) => opt.description !== undefined && opt.description !== "",
              )

              return h.div.key(approval.requestId).attrs(stylex.attrs(styles.approvalCard)).children(
                h.header.attrs(stylex.attrs(styles.approvalHeader)).children(
                  h.span.attrs(stylex.attrs(styles.approvalTitle)).children(`Approval required: ${approval.toolName}`),
                  approval.reason !== null &&
                    h.span.attrs(stylex.attrs(styles.approvalReason)).children(approval.reason),
                ),
                renderToolInput(h, {
                  toolName: approval.toolName,
                  inputJson: approval.inputJson,
                  cwd: thread.cwd,
                  parsed,
                }),
                optionsWithDescriptions.length > 0 &&
                  h.div.attr("data-testid", "approval-option-hints").attrs(stylex.attrs(styles.approvalHints)).children(
                    optionsWithDescriptions.map((opt) =>
                      h.span.key(`hint-${opt.id}`).children(`${opt.label}: ${opt.description}`)
                    ),
                  ),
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
                  approval.options !== undefined && approval.options.length > 0
                    ? approval.options.map((opt) => {
                      const decision: Decision = opt.kind === "reject_once" || opt.kind === "reject_always"
                        ? "deny"
                        : "allow"
                      const btnTone = opt.kind === "allow_once"
                        ? sharedStyles.btnAllow
                        : opt.kind === "allow_always"
                        ? sharedStyles.btnAllowAlways
                        : sharedStyles.btnDeny
                      return h.button
                        .key(opt.id)
                        .attr("type", "button")
                        .attr("title", opt.description)
                        .attrs(stylex.attrs(sharedStyles.btn, btnTone))
                        .disabled(disabled)
                        .on(
                          "click",
                          ThreadPanelMessage.ClickedApproval({
                            requestId: approval.requestId,
                            decision,
                            optionId: opt.id,
                          }),
                        )
                        .children(resolving ? "Sending…" : opt.label)
                    })
                    : [
                      h.button
                        .key("allow")
                        .attr("type", "button")
                        .attrs(stylex.attrs(sharedStyles.btn, sharedStyles.btnAllow))
                        .disabled(disabled)
                        .on(
                          "click",
                          ThreadPanelMessage.ClickedApproval({ requestId: approval.requestId, decision: "allow" }),
                        )
                        .children(resolving ? "Sending…" : "Allow"),
                      h.button
                        .key("deny")
                        .attr("type", "button")
                        .attrs(stylex.attrs(sharedStyles.btn, sharedStyles.btnDeny))
                        .disabled(disabled)
                        .on(
                          "click",
                          ThreadPanelMessage.ClickedApproval({ requestId: approval.requestId, decision: "deny" }),
                        )
                        .children(resolving ? "Sending…" : "Deny"),
                    ],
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
      archived
        ? h.p.attr("role", "note").attrs(stylex.attrs(styles.archivedNotice)).children(
          "This thread's worktree was deleted. Its history is read-only.",
        )
        : h.form.attrs(stylex.attrs(styles.composer)).on("submit", ThreadPanelMessage.SubmittedTurn()).children(
        h.textarea
          .attrs({
            "aria-label": "Message",
            rows: "3",
            placeholder: thread.status === "running"
              ? "Waiting for current turn to finish…"
              : `Ask ${providerLabel(thread.provider)} to inspect, edit, or run commands… (Enter to send, Shift+Enter for newline)`,
          })
          .attrs(stylex.attrs(sharedStyles.input, styles.composerInput))
          .value(model.draft)
          .disabled(sending)
          .on("input", ({ value }) => ThreadPanelMessage.UpdatedDraft({ value }))
          .on(
            "keydown",
            ({ key, shift, composing }) =>
              key === "Enter" && !shift && !composing ? ThreadPanelMessage.SubmittedTurn() : undefined,
            { preventDefault: true },
          ),
        h.div.attrs(stylex.attrs(styles.composerFooter)).children(
          h.div.attrs(stylex.attrs(styles.composerControls)).children(
            h.div.attrs(stylex.attrs(styles.composerModelGroup)).children(
              h.label.attr("for", modelSelectId).attrs(stylex.attrs(styles.composerModelLabel)).children("Model"),
              h.select
                .attr("id", modelSelectId)
                .attrs(stylex.attrs(sharedStyles.select, styles.composerModelSelect))
                .value(modelSelect.value)
                .disabled(
                  !connected ||
                    changingModel ||
                    changingEffort ||
                    thread.status === "running" ||
                    (modelsLoading === true && visibleModels.length === 0),
                )
                .on("change", ({ value }) => ThreadPanelMessage.ChangedModel({ model: value }))
                .children(
                  modelSelect.options.map((opt) =>
                    h.option.key(opt.id === "" ? "__default__" : opt.id).attr("value", opt.id).children(opt.name)
                  ),
                ),
            ),
            effortSelect.options.length > 0 &&
              h.div.attrs(stylex.attrs(styles.composerModelGroup)).children(
                h.label.attr("for", effortSelectId).attrs(stylex.attrs(styles.composerModelLabel)).children("Effort"),
                h.select
                  .attr("id", effortSelectId)
                  .attrs(stylex.attrs(sharedStyles.select, styles.composerModelSelect))
                  .value(effortSelect.value)
                  .disabled(
                    !connected ||
                      changingEffort ||
                      changingModel ||
                      thread.status === "running" ||
                      (modelsLoading === true && supportedEfforts.length === 0 && thread.effort === null),
                  )
                  .on("change", ({ value }) => ThreadPanelMessage.ChangedEffort({ effort: value }))
                  .children(
                    effortSelect.value === "" &&
                      h.option.key("__default__").attr("value", "").children("Default"),
                    effortSelect.options.map((level) =>
                      h.option.key(level).attr("value", level).children(effortLabel(level))
                    ),
                  ),
              ),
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
      SetModel.layer,
      SetEffort.layer,
    ).pipe(Layer.provide(AdeClient.layer)),
  ),
)
