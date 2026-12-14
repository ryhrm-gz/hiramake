import { Layer, Schema } from "effect"
import { Command, Component, UiSchema, type View } from "effect/ui"
import { Html, HtmlCommand } from "effect/ui/html"
import { Button, Input, RadioGroup } from "effect/ui/kit"
import {
  AgentSettings,
  Decision,
  defaultAgentSettings,
  ProviderCatalogEntry,
  type ProviderKind,
} from "@ade/protocol"
import { AdeClient } from "../../services/AdeClient"
import { InterruptThread, RespondToApproval, SendTurn, SetEffort, SetModel } from "../../services/Commands"
import { renderMarkdown } from "./MarkdownView"
import { checkbox } from "../kit/Check"
import { selectMenu } from "../kit/SelectMenu"
import { withTip } from "../kit/Tip"
import "./ThreadPanel.css"
import { parseToolInput, type QuestionItem, summarizeToolInput } from "../../parsers/ToolCallParser"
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
} from "../../state/WorkspaceState"

const badgeToneClass = (status: "running" | "completed" | "idle" | "error") => `badge-${status}`

export const QuestionAnswerDraft = Schema.Struct({
  selected: Schema.Array(Schema.String),
  useOther: Schema.Boolean,
  otherText: Schema.String,
})
export type QuestionAnswerDraft = typeof QuestionAnswerDraft.Type

/** The radio or checkbox of a question's free-text "Other" answer. */
const OTHER_OPTION = "__other__"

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
      return h.article.key(item.id).class("thread-msg-user").children(
        h.header.class("thread-msg-header").children(
          h.span.attr("data-testid", "msg-role").class("thread-msg-role").children("You"),
        ),
        h.div.class("thread-msg-body").children(item.text),
      )
    case "Thinking": {
      const isSubagent = item.parentToolUseId !== null
      return h.details
        .key(item.id)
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
    case "AssistantMessage": {
      const isSubagent = item.parentToolUseId !== null
      return h.article
        .key(item.id)
        .class("thread-msg-assistant", isSubagent && "thread-is-subagent")
        .children(
          h.header.class("thread-msg-header").children(
            h.span
              .attr("data-testid", "msg-role")
              .class("thread-msg-role")
              .children(isSubagent ? "Subagent" : providerLabel(provider)),
            item.streaming &&
              h.span.class("badge", "badge-running").children("streaming"),
          ),
          item.text !== ""
            ? renderMarkdown(h, item.text)
            : h.div.class("thread-msg-body").children(item.streaming ? "…" : ""),
        )
    }
    case "ToolCall": {
      const isSubagent = item.parentToolUseId !== null
      const parsed = parseToolInput(item.name, item.inputJson)
      const summary = summarizeToolInput(parsed, cwd)
      return h.details
        .key(item.id)
        .class("thread-tool-card", isSubagent && "thread-is-subagent")
        .children(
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
          ),
          h.div.class("thread-tool-body").children(
            parsed._tag === "Raw" && h.div.class("thread-tool-section-label").children("Input"),
            renderToolInput(h, {
              toolName: item.name,
              inputJson: item.inputJson,
              cwd,
              parsed,
            }),
            item.output !== null &&
              h.div.children(
                h.div
                  .class("thread-tool-section-label")
                  .children(item.status === "error" ? "Error output" : "Output"),
                h.pre
                  .class("code-block", item.status === "error" && "thread-tool-error-code-block")
                  .children(h.code(item.output)),
              ),
          ),
        )
    }
    case "TurnSummary": {
      const parts: Array<string> = [item.status]
      if (item.durationMs !== null) parts.push(`${(item.durationMs / 1000).toFixed(1)}s`)
      if (item.costUsd !== null) parts.push(`$${item.costUsd.toFixed(4)}`)
      return h.div.key(item.id).class("thread-turn-summary").children(
        h.span(parts.join(" · ")),
        item.error !== null && h.p.attr("role", "alert").class("thread-error-notice").children(item.error),
      )
    }
    case "ErrorNotice":
      return h.div
        .key(item.id)
        .attr("role", "alert")
        .class("thread-error-notice")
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
    const supportedEfforts = supportedEffortsForModel(thread.model, providerCatalog)
    const effortSelect = resolveEffortSelect(thread.effort, supportedEfforts)

    return h.section.class("thread-panel").children(
      h.header.class("thread-header").children(
        h.div.class("thread-title-group").children(
          h.h2.class("thread-title").children(basenameOf(thread.cwd)),
          h.div.class("thread-subtitle").children(
            h.span(thread.cwd),
            h.span("·"),
            h.span.attr("data-testid", "thread-provider").children(providerLabel(thread.provider)),
            h.span("·"),
            h.span(modelDisplayName(thread.model, providerCatalog) ?? "initializing…"),
            thread.effort !== null && h.span("·"),
            thread.effort !== null && h.span(effortLabel(thread.effort)),
          ),
        ),
        h.div.class("thread-header-actions").children(
          h.span.class("badge", badgeToneClass(thread.status)).children(thread.status),
        ),
      ),
      h.div.class("thread-timeline").children(
        thread.items.length === 0
          ? h.div.class("thread-timeline-empty").children(
            "Send a message below to start working in this directory.",
          )
          : thread.items.map((item) => renderTimelineItem(h, item, thread.provider, thread.cwd)),
        h.div.ref(TimelineEnd).class("thread-timeline-end"),
      ),
      thread.pendingApprovals.length > 0 &&
        h.section
          .attr("aria-label", "Pending approvals")
          .class("thread-approvals-panel")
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
                  .class("thread-approval-card", "thread-question-approval-card")
                  .children(
                    h.header.class("thread-approval-header").children(
                      h.span.class("thread-question-approval-title").children(
                        parsed.questions.length === 1 ? "Question" : `Questions (${parsed.questions.length})`,
                      ),
                      approval.reason !== null &&
                        h.span.class("thread-approval-reason").children(approval.reason),
                    ),
                    parsed.questions.map((q, qIndex) => {
                      const draft = reqDrafts?.[String(qIndex)] ?? emptyQuestionDraft
                      const groupName = `q-${approval.requestId}-${qIndex}`
                      const selectOption = (label: string, checked: boolean) =>
                        ThreadPanelMessage.SelectedQuestionOption({
                          requestId: approval.requestId,
                          questionIndex: qIndex,
                          label,
                          multiSelect: q.multiSelect,
                          checked,
                        })
                      const toggleOther = (checked: boolean) =>
                        ThreadPanelMessage.ToggledQuestionOther({
                          requestId: approval.requestId,
                          questionIndex: qIndex,
                          multiSelect: q.multiSelect,
                          checked,
                        })

                      // `control` draws an option's radio or checkbox; the cards around it are shared.
                      const optionCards = (
                        control: (
                          value: string,
                          checked: boolean,
                          key: string,
                        ) => View.Input<typeof ThreadPanelMessage.Type>,
                      ) => [
                        ...q.options.map((opt, optIdx) => {
                          const isSelected = draft.selected.includes(opt.label) && (q.multiSelect || !draft.useOther)
                          return h.div
                            .key(`opt-${qIndex}-${optIdx}`)
                            .class("thread-question-option-card", isSelected && "thread-question-option-card-selected")
                            .children(
                              h.label.class("thread-question-option-label").children(
                                control(opt.label, isSelected, `${groupName}:${optIdx}`),
                                h.span(opt.label),
                              ),
                              (opt.description !== null || opt.preview !== null) &&
                                h.div.class("thread-question-option-details").children(
                                  opt.description !== null &&
                                    h.div.class("thread-question-option-desc").children(opt.description),
                                  opt.preview !== null &&
                                    h.pre
                                      .class("code-block", "thread-question-option-preview")
                                      .children(h.code(opt.preview)),
                                ),
                            )
                        }),
                        h.div
                          .key(`other-${qIndex}`)
                          .class(
                            "thread-question-other-row",
                            draft.useOther && "thread-question-option-card-selected",
                          )
                          .children(
                            h.label.class("thread-question-option-label").children(
                              control(OTHER_OPTION, draft.useOther, `${groupName}:other`),
                              h.span("Other"),
                            ),
                            Input(h, {
                              props: { value: draft.otherText, disabled },
                              onUpdate: ({ value }) =>
                                ThreadPanelMessage.UpdatedQuestionOtherText({
                                  requestId: approval.requestId,
                                  questionIndex: qIndex,
                                  multiSelect: q.multiSelect,
                                  value,
                                }),
                            })
                              .attrs({
                                type: "text",
                                "aria-label": `Other answer for ${q.question}`,
                                placeholder: "Type a custom answer…",
                              })
                              .class("input", "thread-question-other-input"),
                          ),
                      ]

                      return h.fieldset
                        .key(groupName)
                        .class("thread-question-fieldset")
                        .children(
                          h.legend.class("thread-question-legend").children(
                            q.header !== null && h.span.class("thread-question-pill").children(q.header),
                            h.span(q.question),
                            q.multiSelect && h.span.class("thread-question-pill").children("multi-select"),
                          ),
                          q.multiSelect
                            ? h.div.class("thread-question-options").children(
                              optionCards((value, checked, key) =>
                                checkbox(h, {
                                  key,
                                  checked,
                                  disabled,
                                  onToggle: (next) =>
                                    value === OTHER_OPTION ? toggleOther(next) : selectOption(value, next),
                                })
                              ),
                            )
                            : RadioGroup(h, {
                              key: groupName,
                              props: {
                                value: draft.useOther ? OTHER_OPTION : (draft.selected[0] ?? null),
                                items: [...q.options.map((opt) => ({ value: opt.label })), { value: OTHER_OPTION }],
                                disabled,
                              },
                              onEmit: {
                                Picked: ({ value }) => value === OTHER_OPTION ? toggleOther(true) : selectOption(value, true),
                              },
                              view: (radios) =>
                                radios.root(h.div.attr("aria-label", q.question).class("thread-question-options"))
                                  .children(
                                    optionCards((value) =>
                                      radios.radio({ element: h.button.class("radio"), value }).children(
                                        radios.indicator({ element: h.span.class("radio-indicator"), value }),
                                      )
                                    ),
                                  ),
                            }),
                        )
                    }),
                    h.div.class("thread-approval-actions").children(
                      Input(h, {
                        props: { value: reasonDraft, disabled },
                        onUpdate: ({ value }) =>
                          ThreadPanelMessage.UpdatedDenyReason({ requestId: approval.requestId, value }),
                      })
                        .attrs({
                          type: "text",
                          "aria-label": `Deny reason for ${approval.toolName}`,
                          placeholder: "Or decline with a note…",
                        })
                        .class("input", "thread-approval-deny-input"),
                      Button(h, {
                        props: { disabled: disabled || !allAnswered },
                        onPress: ThreadPanelMessage.SubmittedQuestionAnswers({
                          requestId: approval.requestId,
                          answers,
                        }),
                      })
                        .class("btn", "btn-primary")
                        .children(submitLabel),
                      Button(h, {
                        props: { disabled },
                        onPress: ThreadPanelMessage.ClickedApproval({ requestId: approval.requestId, decision: "deny" }),
                      })
                        .class("btn", "btn-deny")
                        .children(resolving ? "Sending…" : "Decline"),
                    ),
                  )
              }

              const optionsWithDescriptions = (approval.options ?? []).filter(
                (opt) => opt.description !== undefined && opt.description !== "",
              )

              return h.div.key(approval.requestId).class("thread-approval-card").children(
                h.header.class("thread-approval-header").children(
                  h.span.class("thread-approval-title").children(`Approval required: ${approval.toolName}`),
                  approval.reason !== null &&
                    h.span.class("thread-approval-reason").children(approval.reason),
                ),
                renderToolInput(h, {
                  toolName: approval.toolName,
                  inputJson: approval.inputJson,
                  cwd: thread.cwd,
                  parsed,
                }),
                optionsWithDescriptions.length > 0 &&
                  h.div.attr("data-testid", "approval-option-hints").class("thread-approval-hints").children(
                    optionsWithDescriptions.map((opt) =>
                      h.span.key(`hint-${opt.id}`).children(`${opt.label}: ${opt.description}`)
                    ),
                  ),
                h.div.class("thread-approval-actions").children(
                  Input(h, {
                    props: { value: reasonDraft, disabled },
                    onUpdate: ({ value }) =>
                      ThreadPanelMessage.UpdatedDenyReason({ requestId: approval.requestId, value }),
                  })
                    .attrs({
                      type: "text",
                      "aria-label": `Deny reason for ${approval.toolName}`,
                      placeholder: "Optional deny reason…",
                    })
                    .class("input", "thread-approval-deny-input"),
                  approval.options !== undefined && approval.options.length > 0
                    ? approval.options.map((opt) => {
                      const decision: Decision = opt.kind === "reject_once" || opt.kind === "reject_always"
                        ? "deny"
                        : "allow"
                      const btnTone = opt.kind === "allow_once"
                        ? "btn-allow"
                        : opt.kind === "allow_always"
                        ? "btn-allow-always"
                        : "btn-deny"
                      const button = Button(h, {
                        props: { disabled },
                        onPress: ThreadPanelMessage.ClickedApproval({
                          requestId: approval.requestId,
                          decision,
                          optionId: opt.id,
                        }),
                      })
                        .class("btn", btnTone)
                        .children(resolving ? "Sending…" : opt.label)
                      return opt.description === undefined || opt.description === ""
                        ? button.key(opt.id)
                        : withTip(h, {
                          key: `option:${approval.requestId}:${opt.id}`,
                          label: opt.description,
                          side: "top",
                          describesTrigger: true,
                          trigger: button,
                        })
                    })
                    : [
                      Button(h, {
                        props: { disabled },
                        onPress: ThreadPanelMessage.ClickedApproval({ requestId: approval.requestId, decision: "allow" }),
                      })
                        .key("allow")
                        .class("btn", "btn-allow")
                        .children(resolving ? "Sending…" : "Allow"),
                      Button(h, {
                        props: { disabled },
                        onPress: ThreadPanelMessage.ClickedApproval({ requestId: approval.requestId, decision: "deny" }),
                      })
                        .key("deny")
                        .class("btn", "btn-deny")
                        .children(resolving ? "Sending…" : "Deny"),
                    ],
                ),
              )
            }),
          ),
      model.error !== null &&
        h.div.attr("role", "alert").class("thread-panel-alert").children(
          h.span(model.error),
          Button(h, { onPress: ThreadPanelMessage.DismissedError() })
            .class("thread-btn-close")
            .attr("aria-label", "Dismiss error")
            .children("×"),
        ),
      archived
        ? h.p.attr("role", "note").class("thread-archived-notice").children(
          "This thread's worktree was deleted. Its history is read-only.",
        )
        : h.form.class("thread-composer").on("submit", ThreadPanelMessage.SubmittedTurn()).children(
        h.textarea
          .attrs({
            "aria-label": "Message",
            rows: "3",
            placeholder: thread.status === "running"
              ? "Waiting for current turn to finish…"
              : `Ask ${providerLabel(thread.provider)} to inspect, edit, or run commands… (Enter to send, Shift+Enter for newline)`,
          })
          .class("input", "thread-composer-input")
          .value(model.draft)
          .disabled(sending)
          .on("input", ({ value }) => ThreadPanelMessage.UpdatedDraft({ value }))
          .on(
            "keydown",
            ({ key, shift, composing }) =>
              key === "Enter" && !shift && !composing ? ThreadPanelMessage.SubmittedTurn() : undefined,
            { preventDefault: true },
          ),
        h.div.class("thread-composer-footer").children(
          h.div.class("thread-composer-controls").children(
            selectMenu(h, {
              key: "model",
              label: "Model",
              fieldClass: "thread-composer-model-group",
              labelClass: "thread-composer-model-label",
              triggerClass: "thread-composer-model-select",
              value: modelSelect.value,
              options: modelSelect.options.map((opt) => ({ value: opt.id, label: opt.name })),
              disabled: !connected ||
                changingModel ||
                changingEffort ||
                thread.status === "running" ||
                (modelsLoading === true && visibleModels.length === 0),
              onPick: (value) => ThreadPanelMessage.ChangedModel({ model: value }),
            }),
            effortSelect.options.length > 0 &&
              selectMenu(h, {
                key: "effort",
                label: "Effort",
                fieldClass: "thread-composer-model-group",
                labelClass: "thread-composer-model-label",
                triggerClass: "thread-composer-model-select",
                value: effortSelect.value,
                options: [
                  ...(effortSelect.value === "" ? [{ value: "", label: "Default" }] : []),
                  ...effortSelect.options.map((level) => ({ value: level, label: effortLabel(level) })),
                ],
                disabled: !connected ||
                  changingEffort ||
                  changingModel ||
                  thread.status === "running" ||
                  (modelsLoading === true && supportedEfforts.length === 0 && thread.effort === null),
                onPick: (value) => ThreadPanelMessage.ChangedEffort({ effort: value }),
              }),
          ),
          h.div.class("thread-composer-actions").children(
            thread.status === "running" &&
              Button(h, { props: { disabled: !connected || interrupting }, onPress: ThreadPanelMessage.ClickedInterrupt() })
                .class("btn", "btn-secondary")
                .children(interrupting ? "Interrupting…" : "Interrupt"),
            Button(h, { props: { type: "submit", disabled: !canSend } })
              .class("btn", "btn-primary")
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
