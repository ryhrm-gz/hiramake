import { Schema } from "effect"
import { Command } from "effect/ui"
import type { Html as HtmlNS } from "effect/ui/html"
import { Html } from "effect/ui/html"
import { Button, Input } from "effect/ui/kit"
import type { Decision } from "@ade/protocol"
import { type ParsedToolInput, parseToolInput } from "../../parsers/ToolCallParser"
import { RespondToApproval } from "../../services/Commands"
import { PendingApproval } from "../../state/WorkspaceState"
import { withTip } from "../kit/Tip"
import { ApprovalCardEvents, ApprovalCardMessage, ApprovalCardModel } from "./lib/ApprovalCardModel"
import { updateQuestionDraft } from "./lib/questionDrafts"
import { QuestionCard } from "./QuestionCard"
import { renderToolInput } from "./ToolCallView"

export { ApprovalCardEvents, ApprovalCardMessage, ApprovalCardModel }

type H = HtmlNS.H<ApprovalCardMessage>

/** What a pending approval's card reads. */
export interface ApprovalCardState {
  readonly approval: PendingApproval
  readonly model: ApprovalCardModel
  /** Its answer is being sent. */
  readonly resolving: boolean
  /** Its controls are disabled: resolving, or offline. */
  readonly disabled: boolean
}

/** The note sent with a decline. */
export const DenyReasonInput = (h: H, state: ApprovalCardState, placeholder: string) =>
  Input(h, {
    props: { value: state.model.denyReason, disabled: state.disabled },
    onUpdate: ({ value }) => ApprovalCardMessage.UpdatedDenyReason({ value }),
  })
    .attrs({
      type: "text",
      "aria-label": `Deny reason for ${state.approval.toolName}`,
      placeholder,
    })
    .class("input", "thread-approval-deny-input")

/**
 * Isolated component for a single pending approval so editing a deny reason or
 * question draft does not re-render the timeline, composer, or sibling cards.
 */
export const ApprovalCardNoDeps = Html.component({
  name: "ApprovalCard",
  props: Schema.Struct({
    threadId: Schema.String,
    cwd: Schema.String,
    approval: PendingApproval,
    connected: Schema.Boolean,
  }),
  model: ApprovalCardModel,
  message: ApprovalCardMessage,
  events: ApprovalCardEvents,
}).make({
  init: () => ({
    denyReason: "",
    questionDrafts: {},
    resolving: false,
  }),
  update: {
    UpdatedDenyReason: ($, { value }) => $.evolve({ denyReason: value }),
    ClickedApproval: ($, { decision, optionId }) => {
      if (!$.props.connected || $.model.resolving) return $.model
      const rawReason = decision === "deny" ? $.model.denyReason.trim() : ""
      const message = rawReason === "" ? null : rawReason
      return $.evolve({ resolving: true })
        .emit(ApprovalCardEvents.ClearedError())
        .run(
          RespondToApproval.make({
            threadId: $.props.threadId,
            requestId: $.props.approval.requestId,
            decision,
            message,
            ...(optionId !== undefined ? { optionId } : {}),
          }).pipe(
            Command.match({
              onSuccess: () => ApprovalCardMessage.SucceededApproval(),
              onFailure: (err) => ApprovalCardMessage.FailedApproval({ message: err.message }),
            }),
          ),
        )
    },
    SelectedQuestionOption: ($, { questionIndex, label, multiSelect, checked }) =>
      $.evolve({
        questionDrafts: (prev) =>
          updateQuestionDraft(prev, questionIndex, (cur) =>
            multiSelect
              ? {
                ...cur,
                selected: checked
                  ? (cur.selected.includes(label) ? cur.selected : [...cur.selected, label])
                  : cur.selected.filter((l) => l !== label),
              }
              : { ...cur, selected: [label], useOther: false }),
      }),
    ToggledQuestionOther: ($, { questionIndex, multiSelect, checked }) =>
      $.evolve({
        questionDrafts: (prev) =>
          updateQuestionDraft(prev, questionIndex, (cur) =>
            multiSelect
              ? { ...cur, useOther: checked }
              : { ...cur, selected: [], useOther: true }),
      }),
    UpdatedQuestionOtherText: ($, { questionIndex, multiSelect, value }) =>
      $.evolve({
        questionDrafts: (prev) =>
          updateQuestionDraft(prev, questionIndex, (cur) =>
            multiSelect
              ? { ...cur, otherText: value, useOther: value.trim() !== "" ? true : cur.useOther }
              : { ...cur, selected: [], useOther: true, otherText: value }),
      }),
    SubmittedQuestionAnswers: ($, { answers }) => {
      if (!$.props.connected || $.model.resolving) return $.model
      return $.evolve({ resolving: true })
        .emit(ApprovalCardEvents.ClearedError())
        .run(
          RespondToApproval.make({
            threadId: $.props.threadId,
            requestId: $.props.approval.requestId,
            decision: "allow",
            message: null,
            answers,
          }).pipe(
            Command.match({
              onSuccess: () => ApprovalCardMessage.SucceededApproval(),
              onFailure: (err) => ApprovalCardMessage.FailedApproval({ message: err.message }),
            }),
          ),
        )
    },
    SucceededApproval: ($) => $.evolve({ denyReason: "", questionDrafts: {}, resolving: false }),
    FailedApproval: ($, { message }) =>
      $.evolve({ resolving: false }).emit(ApprovalCardEvents.Failed({ message })),
  },
  view: (h, model) => {
    const { approval, connected, cwd } = h.props
    const resolving = model.resolving
    const state: ApprovalCardState = {
      approval,
      model,
      resolving,
      disabled: resolving || !connected,
    }
    const parsed = parseToolInput(approval.toolName, approval.inputJson)
    return parsed._tag === "AskQuestion"
      ? QuestionCard(h, state, parsed.questions)
      : ToolApprovalCard(h, state, parsed, cwd)
  },
})

/**
 * ```
 * div.thread-approval-card
 * ├─ header.thread-approval-header  tool name, reason
 * ├─ input (renderToolInput)
 * ├─ div.thread-approval-hints      what each option means
 * └─ div.thread-approval-actions
 *    ├─ DenyReasonInput
 *    └─ ApprovalOptionButtons | AllowDenyButtons
 * ```
 */
const ToolApprovalCard = (h: H, state: ApprovalCardState, parsed: ParsedToolInput, cwd: string) => {
  const { approval } = state
  const options = approval.options ?? []
  const optionsWithDescriptions = options.filter((opt) => opt.description !== undefined && opt.description !== "")
  return h.div.class("thread-approval-card").children(
    h.header.class("thread-approval-header").children(
      h.span.class("thread-approval-title").children(`Approval required: ${approval.toolName}`),
      approval.reason !== null &&
        h.span.class("thread-approval-reason").children(approval.reason),
    ),
    renderToolInput(h, {
      toolName: approval.toolName,
      inputJson: approval.inputJson,
      cwd,
      parsed,
    }),
    optionsWithDescriptions.length > 0 &&
      h.div.attr("data-testid", "approval-option-hints").class("thread-approval-hints").children(
        optionsWithDescriptions.map((opt) =>
          h.span.key(`hint-${opt.id}`).children(`${opt.label}: ${opt.description}`)
        ),
      ),
    h.div.class("thread-approval-actions").children(
      DenyReasonInput(h, state, "Optional deny reason…"),
      options.length > 0 ? ApprovalOptionButtons(h, state) : AllowDenyButtons(h, state),
    ),
  )
}

/** One button per option the agent offers, with its description as a tooltip. */
const ApprovalOptionButtons = (h: H, state: ApprovalCardState) => {
  const { approval, resolving, disabled } = state
  return (approval.options ?? []).map((opt) => {
    const decision: Decision = opt.kind === "reject_once" || opt.kind === "reject_always" ? "deny" : "allow"
    const btnTone = opt.kind === "allow_once"
      ? "btn-allow"
      : opt.kind === "allow_always"
      ? "btn-allow-always"
      : "btn-deny"
    const button = Button(h, {
      props: { disabled },
      onPress: ApprovalCardMessage.ClickedApproval({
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
}

/** Allow and Deny, for an approval that offers no options of its own. */
const AllowDenyButtons = (h: H, state: ApprovalCardState) => {
  const { resolving, disabled } = state
  return [
    Button(h, {
      props: { disabled },
      onPress: ApprovalCardMessage.ClickedApproval({ decision: "allow" }),
    })
      .key("allow")
      .class("btn", "btn-allow")
      .children(resolving ? "Sending…" : "Allow"),
    Button(h, {
      props: { disabled },
      onPress: ApprovalCardMessage.ClickedApproval({ decision: "deny" }),
    })
      .key("deny")
      .class("btn", "btn-deny")
      .children(resolving ? "Sending…" : "Deny"),
  ]
}
