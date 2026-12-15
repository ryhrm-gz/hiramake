import type { View } from "effect/ui"
import type { Html } from "effect/ui/html"
import { Button, Input, RadioGroup } from "effect/ui/kit"
import type { QuestionItem } from "../../parsers/ToolCallParser"
import { checkbox } from "../kit/Check"
import { type ApprovalCardState, DenyReasonInput } from "./ApprovalCard"
import { buildQuestionAnswers, emptyQuestionDraft, OTHER_OPTION, type QuestionAnswerDraft } from "./lib/questionDrafts"
import { ThreadPanelMessage } from "./lib/ThreadPanelModel"
import "./QuestionCard.css"

type H = Html.H<ThreadPanelMessage>

/**
 * ```
 * div.thread-approval-card.thread-question-approval-card
 * ├─ header.thread-approval-header  "Question(s)", reason
 * ├─ QuestionFieldset (one per question)
 * └─ div.thread-approval-actions
 *    ├─ DenyReasonInput
 *    ├─ button "Submit answer(s)"
 *    └─ button "Decline"
 * ```
 */
export const QuestionCard = (h: H, state: ApprovalCardState, questions: ReadonlyArray<QuestionItem>) => {
  const { approval, resolving, disabled } = state
  const drafts = state.model.questionDrafts[approval.requestId]
  const { answers, allAnswered } = buildQuestionAnswers(questions, drafts)
  return h.div
    .key(approval.requestId)
    .attr("data-testid", "approval-question-card")
    .class("thread-approval-card", "thread-question-approval-card")
    .children(
      h.header.class("thread-approval-header").children(
        h.span.class("thread-question-approval-title").children(
          questions.length === 1 ? "Question" : `Questions (${questions.length})`,
        ),
        approval.reason !== null &&
          h.span.class("thread-approval-reason").children(approval.reason),
      ),
      questions.map((question, index) =>
        QuestionFieldset(h, {
          card: state,
          question,
          index,
          draft: drafts?.[String(index)] ?? emptyQuestionDraft,
          groupName: `q-${approval.requestId}-${index}`,
        })
      ),
      h.div.class("thread-approval-actions").children(
        DenyReasonInput(h, state, "Or decline with a note…"),
        Button(h, {
          props: { disabled: disabled || !allAnswered },
          onPress: ThreadPanelMessage.SubmittedQuestionAnswers({ requestId: approval.requestId, answers }),
        })
          .class("btn", "btn-primary")
          .children(resolving ? "Sending…" : questions.length === 1 ? "Submit answer" : "Submit answers"),
        Button(h, {
          props: { disabled },
          onPress: ThreadPanelMessage.ClickedApproval({ requestId: approval.requestId, decision: "deny" }),
        })
          .class("btn", "btn-deny")
          .children(resolving ? "Sending…" : "Decline"),
      ),
    )
}

/** One question of a card, with the user's draft answer to it. */
interface QuestionState {
  readonly card: ApprovalCardState
  readonly question: QuestionItem
  readonly index: number
  readonly draft: QuestionAnswerDraft
  /** Names the radio group and keys the fieldset. */
  readonly groupName: string
}

const selectedOption = (q: QuestionState, label: string, checked: boolean) =>
  ThreadPanelMessage.SelectedQuestionOption({
    requestId: q.card.approval.requestId,
    questionIndex: q.index,
    label,
    multiSelect: q.question.multiSelect,
    checked,
  })

const toggledOther = (q: QuestionState, checked: boolean) =>
  ThreadPanelMessage.ToggledQuestionOther({
    requestId: q.card.approval.requestId,
    questionIndex: q.index,
    multiSelect: q.question.multiSelect,
    checked,
  })

/**
 * ```
 * fieldset.thread-question-fieldset
 * ├─ legend.thread-question-legend  header pill, question, "multi-select"
 * └─ div.thread-question-options    QuestionOptions (checkboxes or a RadioGroup)
 * ```
 */
const QuestionFieldset = (h: H, q: QuestionState) =>
  h.fieldset
    .key(q.groupName)
    .class("thread-question-fieldset")
    .children(
      h.legend.class("thread-question-legend").children(
        q.question.header !== null && h.span.class("thread-question-pill").children(q.question.header),
        h.span(q.question.question),
        q.question.multiSelect && h.span.class("thread-question-pill").children("multi-select"),
      ),
      q.question.multiSelect ? CheckboxOptions(h, q) : RadioOptions(h, q),
    )

/** A multi-select question: a checkbox per option and one for "Other". */
const CheckboxOptions = (h: H, q: QuestionState) =>
  h.div.class("thread-question-options").children(
    QuestionOptions(h, q, (value, checked, key) =>
      checkbox(h, {
        key,
        checked,
        disabled: q.card.disabled,
        onToggle: (next) => value === OTHER_OPTION ? toggledOther(q, next) : selectedOption(q, value, next),
      })),
  )

/** A single-select question: a radio per option and one for "Other". */
const RadioOptions = (h: H, q: QuestionState) =>
  RadioGroup(h, {
    key: q.groupName,
    props: {
      value: q.draft.useOther ? OTHER_OPTION : (q.draft.selected[0] ?? null),
      items: [...q.question.options.map((opt) => ({ value: opt.label })), { value: OTHER_OPTION }],
      disabled: q.card.disabled,
    },
    onEmit: {
      Picked: ({ value }) => value === OTHER_OPTION ? toggledOther(q, true) : selectedOption(q, value, true),
    },
    view: (radios) =>
      radios.root(h.div.attr("aria-label", q.question.question).class("thread-question-options"))
        .children(
          QuestionOptions(h, q, (value) =>
            radios.radio({ element: h.button.class("radio"), value }).children(
              radios.indicator({ element: h.span.class("radio-indicator"), value }),
            )),
        ),
  })

/** Draws an option's radio or checkbox; the cards around it are shared. */
type OptionControl = (value: string, checked: boolean, key: string) => View.Input<ThreadPanelMessage>

/** A card per option, then the "Other" row. */
const QuestionOptions = (h: H, q: QuestionState, control: OptionControl) => [
  ...q.question.options.map((opt, optIdx) => {
    const isSelected = q.draft.selected.includes(opt.label) && (q.question.multiSelect || !q.draft.useOther)
    return h.div
      .key(`opt-${q.index}-${optIdx}`)
      .class("thread-question-option-card", isSelected && "thread-question-option-card-selected")
      .children(
        h.label.class("thread-question-option-label").children(
          control(opt.label, isSelected, `${q.groupName}:${optIdx}`),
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
  OtherAnswerRow(h, q, control),
]

/** `div.thread-question-other-row`: the "Other" control and its free-text answer. */
const OtherAnswerRow = (h: H, q: QuestionState, control: OptionControl) =>
  h.div
    .key(`other-${q.index}`)
    .class("thread-question-other-row", q.draft.useOther && "thread-question-option-card-selected")
    .children(
      h.label.class("thread-question-option-label").children(
        control(OTHER_OPTION, q.draft.useOther, `${q.groupName}:other`),
        h.span("Other"),
      ),
      Input(h, {
        props: { value: q.draft.otherText, disabled: q.card.disabled },
        onUpdate: ({ value }) =>
          ThreadPanelMessage.UpdatedQuestionOtherText({
            requestId: q.card.approval.requestId,
            questionIndex: q.index,
            multiSelect: q.question.multiSelect,
            value,
          }),
      })
        .attrs({
          type: "text",
          "aria-label": `Other answer for ${q.question.question}`,
          placeholder: "Type a custom answer…",
        })
        .class("input", "thread-question-other-input"),
    )
