import type { View } from "effect/ui";
import type { Html } from "effect/ui/html";
import { Button, Input, RadioGroup } from "effect/ui/kit";
import type { QuestionItem } from "../../parsers/ToolCallParser";
import { checkbox } from "../kit/Check";
import { type ApprovalCardState, DenyReasonInput } from "./ApprovalCard";
import { ApprovalCardMessage } from "./lib/ApprovalCardModel";
import { buildQuestionAnswers, emptyQuestionDraft, OTHER_OPTION, type QuestionAnswerDraft } from "./lib/questionDrafts";
import { buttonClass, codeBlockClass, inputClass } from "../kit/lib/styles";
import { arrivingCardClass } from "./lib/styles";

const questionPillClass = "font-mono text-2xs font-medium py-px px-1.5 rounded-sm bg-ui border border-ui-2 text-tx-2";
const questionOptionLabelClass = "flex items-center gap-2 cursor-pointer text-sm font-medium text-tx";

/** A round button with a dot while picked, for the kit's `RadioGroup`. */
const radioClass =
  "shrink-0 inline-grid place-items-center border border-ui rounded-full bg-bg cursor-pointer size-3.75 data-checked:border-bl focus-visible:outline-2 focus-visible:outline-bl focus-visible:outline-offset-1 data-disabled:cursor-not-allowed data-disabled:opacity-45";

type H = Html.H<ApprovalCardMessage>;

/**
 * ```
 * div question-card
 * ├─ header approval-header  "Question(s)", reason
 * ├─ QuestionFieldset (one per question)
 * └─ div approval-actions
 *    ├─ DenyReasonInput
 *    ├─ button "Submit answer(s)"
 *    └─ button "Decline"
 * ```
 */
export const QuestionCard = (h: H, state: ApprovalCardState, questions: ReadonlyArray<QuestionItem>) => {
  const { approval, resolving, disabled } = state;
  const drafts = state.model.questionDrafts;
  const { answers, allAnswered } = buildQuestionAnswers(questions, drafts);
  return h.div
    .attr("data-testid", "approval-question-card")
    .class("border border-ui-2 bg-bg-2 rounded-2xl p-3.5 flex flex-col gap-2.5", arrivingCardClass)
    .children(
      h.header
        .class("flex flex-wrap items-baseline justify-between gap-2")
        .children(
          h.span
            .class("inline-flex items-center gap-2 text-sm font-medium")
            .children(
              h.span.attr("aria-hidden", "true").class("size-1.75 rounded-full bg-bl"),
              questions.length === 1 ? "質問" : `質問 (${questions.length})`,
            ),
          approval.reason !== null && h.span.class("text-xs text-tx-2").children(approval.reason),
        ),
      questions.map((question, index) =>
        QuestionFieldset(h, {
          card: state,
          question,
          index,
          draft: drafts[String(index)] ?? emptyQuestionDraft,
          groupName: `q-${approval.requestId}-${index}`,
        }),
      ),
      h.div.class("flex flex-wrap items-center gap-2").children(
        DenyReasonInput(h, state, "または理由を添えて辞退…"),
        Button(h, {
          props: { disabled: disabled || !allAnswered },
          onPress: ApprovalCardMessage.SubmittedQuestionAnswers({ answers }),
        })
          .class(buttonClass("primary"))
          .children(resolving ? "送信中…" : "回答を送信"),
        Button(h, {
          props: { disabled },
          onPress: ApprovalCardMessage.ClickedApproval({ decision: "deny" }),
        })
          .class(buttonClass("danger"))
          .children(resolving ? "送信中…" : "辞退"),
      ),
    );
};

/** One question of a card, with the user's draft answer to it. */
interface QuestionState {
  readonly card: ApprovalCardState;
  readonly question: QuestionItem;
  readonly index: number;
  readonly draft: QuestionAnswerDraft;
  /** Names the radio group and keys the fieldset. */
  readonly groupName: string;
}

const selectedOption = (q: QuestionState, label: string, checked: boolean) =>
  ApprovalCardMessage.SelectedQuestionOption({
    questionIndex: q.index,
    label,
    multiSelect: q.question.multiSelect,
    checked,
  });

const toggledOther = (q: QuestionState, checked: boolean) =>
  ApprovalCardMessage.ToggledQuestionOther({
    questionIndex: q.index,
    multiSelect: q.question.multiSelect,
    checked,
  });

/**
 * ```
 * fieldset question-fieldset
 * ├─ legend question-legend  header pill, question, "multi-select"
 * └─ div question-options    QuestionOptions (checkboxes or a RadioGroup)
 * ```
 */
const QuestionFieldset = (h: H, q: QuestionState) =>
  h.fieldset
    .key(q.groupName)
    .class("border border-ui rounded-xl py-2 px-2.5 flex flex-col gap-1.5 bg-bg")
    .children(
      h.legend
        .class("px-1.5 flex flex-wrap items-center gap-1.5 text-sm font-semibold text-tx")
        .children(
          q.question.header !== null && h.span.class(questionPillClass).children(q.question.header),
          h.span(q.question.question),
          q.question.multiSelect && h.span.class(questionPillClass).children("複数選択可"),
        ),
      q.question.multiSelect ? CheckboxOptions(h, q) : RadioOptions(h, q),
    );

/** A multi-select question: a checkbox per option and one for "Other". */
const CheckboxOptions = (h: H, q: QuestionState) =>
  h.div.class("flex flex-col gap-1.5").children(
    QuestionOptions(h, q, (value, checked, key) =>
      checkbox(h, {
        key,
        checked,
        disabled: q.card.disabled,
        onToggle: (next) => (value === OTHER_OPTION ? toggledOther(q, next) : selectedOption(q, value, next)),
      }),
    ),
  );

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
      Picked: ({ value }) => (value === OTHER_OPTION ? toggledOther(q, true) : selectedOption(q, value, true)),
    },
    view: (radios) =>
      radios
        .root(h.div.attr("aria-label", q.question.question).class("flex flex-col gap-1.5"))
        .children(
          QuestionOptions(h, q, (value) =>
            radios
              .radio({ element: h.button.class(radioClass), value })
              .children(radios.indicator({ element: h.span.class("rounded-full bg-bl size-1.75"), value })),
          ),
        ),
  });

/** Draws an option's radio or checkbox; the cards around it are shared. */
type OptionControl = (value: string, checked: boolean, key: string) => View.Input<ApprovalCardMessage>;

/** A card per option, then the "Other" row. */
const QuestionOptions = (h: H, q: QuestionState, control: OptionControl) => [
  ...q.question.options.map((opt, optIdx) => {
    const isSelected = q.draft.selected.includes(opt.label) && (q.question.multiSelect || !q.draft.useOther);
    return h.div
      .key(`opt-${q.index}-${optIdx}`)
      .class(
        "flex flex-col gap-1 py-1.5 px-2 rounded-lg border",
        isSelected ? "border-bl bg-bl-bg-2" : "border-ui bg-bg-2",
      )
      .children(
        h.label
          .class(questionOptionLabelClass)
          .children(control(opt.label, isSelected, `${q.groupName}:${optIdx}`), h.span(opt.label)),
        (opt.description !== null || opt.preview !== null) &&
          h.div
            .class("pl-5.5 flex flex-col gap-1")
            .children(
              opt.description !== null && h.div.class("text-xs text-tx-2 wrap-anywhere").children(opt.description),
              opt.preview !== null && h.pre.class(codeBlockClass("preview")).children(h.code(opt.preview)),
            ),
      );
  }),
  OtherAnswerRow(h, q, control),
];

/** `div`: the "Other" control and its free-text answer. */
const OtherAnswerRow = (h: H, q: QuestionState, control: OptionControl) =>
  h.div
    .key(`other-${q.index}`)
    .class(
      "flex flex-wrap items-center gap-2 py-1.5 px-2 rounded-lg border",
      q.draft.useOther ? "border-bl bg-bl-bg-2" : "border-ui bg-bg-2",
    )
    .children(
      h.label
        .class(questionOptionLabelClass)
        .children(control(OTHER_OPTION, q.draft.useOther, `${q.groupName}:other`), h.span("その他")),
      Input(h, {
        props: { value: q.draft.otherText, disabled: q.card.disabled },
        onUpdate: ({ value }) =>
          ApprovalCardMessage.UpdatedQuestionOtherText({
            questionIndex: q.index,
            multiSelect: q.question.multiSelect,
            value,
          }),
      })
        .attrs({
          type: "text",
          "aria-label": `「${q.question.question}」のその他の回答`,
          placeholder: "自由入力…",
        })
        .class(inputClass(), "flex-1 min-w-45"),
    );
