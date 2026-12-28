import type { View } from "effect/ui";
import type { Html } from "effect/ui/html";
import { Button, Input, RadioGroup } from "effect/ui/kit";
import type { QuestionItem } from "../../parsers/ToolCallParser";
import { t } from "../../services/AppLanguage";
import { checkbox } from "../kit/Check";
import { approvalCardClass, type ApprovalCardState, CardHeader, DenyReasonInput } from "./ApprovalCard";
import { ApprovalCardMessage } from "./lib/ApprovalCardModel";
import { buildQuestionAnswers, emptyQuestionDraft, OTHER_OPTION, type QuestionAnswerDraft } from "./lib/questionDrafts";
import { buttonClass, codeBlockClass, focusRingClass, inputClass } from "../kit/lib/styles";
import { tagClass } from "./lib/styles";

const questionOptionLabelClass = "flex items-center gap-2 cursor-pointer text-sm font-medium text-tx";

/** A round button with a dot while picked, for the kit's `RadioGroup`. */
const radioClass = `shrink-0 inline-grid place-items-center border border-ui-2 rounded-full bg-bg cursor-pointer size-3.75 data-checked:border-cy data-disabled:cursor-not-allowed data-disabled:opacity-45 ${focusRingClass}`;

type H = Html.H<ApprovalCardMessage>;

/**
 * ```
 * div question-card
 * ├─ CardHeader  "Question(s)", reason
 * ├─ QuestionFieldset (one per question)
 * └─ div approval-actions
 *    ├─ DenyReasonInput
 *    ├─ button  sends the answers
 *    └─ button  declines
 * ```
 */
export const QuestionCard = (h: H, state: ApprovalCardState, questions: ReadonlyArray<QuestionItem>) => {
  const tr = t(state.language);
  const { approval, disabled } = state;
  const { questionDrafts: drafts, resolving } = state.model;
  const { answers, allAnswered } = buildQuestionAnswers(questions, drafts);
  return h.div
    .attr("data-testid", "approval-question-card")
    .class(approvalCardClass)
    .children(
      CardHeader(
        h,
        questions.length === 1 ? tr("question.singleTitle") : tr("question.multiTitle", { count: questions.length }),
        approval.reason,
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
        DenyReasonInput(h, state, tr("question.declineReasonPlaceholder")),
        Button(h, {
          props: { disabled: disabled || !allAnswered },
          onPress: ApprovalCardMessage.SubmittedQuestionAnswers({ answers }),
        })
          .class(buttonClass("primary"))
          .children(resolving ? tr("approval.sending") : tr("question.submit")),
        Button(h, {
          props: { disabled },
          onPress: ApprovalCardMessage.ClickedApproval({ decision: "deny" }),
        })
          .class(buttonClass("danger"))
          .children(resolving ? tr("approval.sending") : tr("question.decline")),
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
 * ├─ legend question-legend  header pill, question, whether several may be picked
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
          q.question.header !== null && h.span.class(tagClass()).children(q.question.header),
          h.span(q.question.question),
          q.question.multiSelect && h.span.class(tagClass()).children(t(q.card.language)("question.multiSelect")),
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
              .children(radios.indicator({ element: h.span.class("rounded-full bg-cy size-1.75"), value })),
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
        isSelected ? "border-ui-2 bg-ui" : "border-ui bg-bg-2",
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
const OtherAnswerRow = (h: H, q: QuestionState, control: OptionControl) => {
  const tr = t(q.card.language);
  return h.div
    .key(`other-${q.index}`)
    .class(
      "flex flex-wrap items-center gap-2 py-1.5 px-2 rounded-lg border",
      q.draft.useOther ? "border-ui-2 bg-ui" : "border-ui bg-bg-2",
    )
    .children(
      h.label
        .class(questionOptionLabelClass)
        .children(control(OTHER_OPTION, q.draft.useOther, `${q.groupName}:other`), h.span(tr("common.other"))),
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
          "aria-label": tr("question.otherInputLabel", { question: q.question.question }),
          placeholder: tr("question.otherPlaceholder"),
        })
        .class(inputClass, "flex-1 min-w-45"),
    );
};
