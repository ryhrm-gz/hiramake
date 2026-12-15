import { Layer, Schema } from "effect"
import { Command, Component } from "effect/ui"
import { Html, HtmlCommand } from "effect/ui/html"
import { Button } from "effect/ui/kit"
import { AgentSettings, defaultAgentSettings, ProviderCatalogEntry } from "@ade/protocol"
import { AdeClient } from "../../services/AdeClient"
import { InterruptThread, RespondToApproval, SendTurn, SetEffort, SetModel } from "../../services/Commands"
import "./ThreadPanel.css"
import {
  basenameOf,
  effortLabel,
  modelDisplayName,
  parseEffortLevel,
  providerLabel,
  ThreadState,
} from "../../state/WorkspaceState"
import { ApprovalsPanel } from "./Approvals"
import { Composer } from "./Composer"
import { updateQuestionDraft } from "./lib/questionDrafts"
import { ThreadPanelMessage, ThreadPanelModel } from "./lib/ThreadPanelModel"
import { Timeline, TimelineEnd } from "./Timeline"

type H = Html.H<ThreadPanelMessage>

const badgeToneClass = (status: "running" | "completed" | "idle" | "error") => `badge-${status}`

function omitKey<V>(record: Record<string, V>, key: string): Record<string, V> {
  const next: Record<string, V> = {}
  for (const [k, v] of Object.entries(record)) {
    if (k !== key) next[k] = v
  }
  return next
}

/**
 * ```
 * section.thread-panel
 * ├─ ThreadHeader
 * ├─ Timeline
 * ├─ ApprovalsPanel (while approvals are pending)
 * ├─ ThreadAlert (while there is an error)
 * └─ Composer | ArchivedNotice
 * ```
 */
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
  model: ThreadPanelModel,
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
    const { thread, connected } = h.props
    return h.section.class("thread-panel").children(
      ThreadHeader(h, h.props),
      Timeline(h, thread),
      thread.pendingApprovals.length > 0 && ApprovalsPanel(h, { thread, model, connected }),
      model.error !== null && ThreadAlert(h, model.error),
      h.props.archived === true
        ? ArchivedNotice(h)
        : Composer(h, {
          thread,
          draft: model.draft,
          connected,
          agentSettings: h.props.agentSettings ?? defaultAgentSettings,
          providerCatalog: h.props.providerCatalog,
          modelsLoading: h.props.modelsLoading === true,
          sending: h.isRunning(SendTurn),
          interrupting: h.isRunning(InterruptThread),
          changingModel: h.isRunning(SetModel),
          changingEffort: h.isRunning(SetEffort),
        }),
    )
  },
})

/** `header.thread-header`: directory, provider · model · effort, and the status badge. */
const ThreadHeader = (h: H, props: { readonly thread: ThreadState; readonly providerCatalog?: ProviderCatalogEntry | null | undefined }) => {
  const { thread } = props
  return h.header.class("thread-header").children(
    h.div.class("thread-title-group").children(
      h.h2.class("thread-title").children(basenameOf(thread.cwd)),
      h.div.class("thread-subtitle").children(
        h.span(thread.cwd),
        h.span("·"),
        h.span.attr("data-testid", "thread-provider").children(providerLabel(thread.provider)),
        h.span("·"),
        h.span(modelDisplayName(thread.model, props.providerCatalog) ?? "initializing…"),
        thread.effort !== null && h.span("·"),
        thread.effort !== null && h.span(effortLabel(thread.effort)),
      ),
    ),
    h.div.class("thread-header-actions").children(
      h.span.class("badge", badgeToneClass(thread.status)).children(thread.status),
    ),
  )
}

/** `div.thread-panel-alert`: the last action's error, dismissable. */
const ThreadAlert = (h: H, error: string) =>
  h.div.attr("role", "alert").class("thread-panel-alert").children(
    h.span(error),
    Button(h, { onPress: ThreadPanelMessage.DismissedError() })
      .class("thread-btn-close")
      .attr("aria-label", "Dismiss error")
      .children("×"),
  )

/** Takes the composer's place once the thread's worktree is deleted. */
const ArchivedNotice = (h: H) =>
  h.p.attr("role", "note").class("thread-archived-notice").children(
    "This thread's worktree was deleted. Its history is read-only.",
  )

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
