import type { View } from "effect/ui";
import type { Html } from "effect/ui/html";
import { Input, RadioGroup } from "effect/ui/kit";
import type { QuestionItem } from "../../parsers/ToolCallParser";
import { t } from "../../services/AppLanguage";
import { askCardClass, askInsetClass, AskMark, askNoteClass, askTitleClass } from "../kit/AskCard";
import { checkbox } from "../kit/Check";
import { AnswerButton, ApprovalActions, type ApprovalCardState } from "./ApprovalActions";
import { ApprovalCardMessage } from "./lib/ApprovalCardModel";
import { buildQuestionAnswers, emptyQuestionDraft, OTHER_OPTION, type QuestionAnswerDraft } from "./lib/questionDrafts";
import { optionClass, optionLabelClass, optionsClass, radioClass } from "./lib/styles";

type H = Html.H<ApprovalCardMessage>;

/**
 * ```
 * div question-card
 * ├─ QuestionFieldset (one per question; the first one is the card's title)
 * ├─ p  the agent's reason
 * └─ ApprovalActions
 * ```
 */
export const QuestionCard = (h: H, state: ApprovalCardState, questions: ReadonlyArray<QuestionItem>) => {
  const tr = t(state.language);
  const { approval } = state;
  const { questionDrafts: drafts } = state.model;
  const { answers, allAnswered } = buildQuestionAnswers(questions, drafts);
  return h.div
    .attr("data-testid", "approval-question-card")
    .class(askCardClass)
    .children(
      questions.map((question, index) =>
        QuestionFieldset(h, {
          card: state,
          question,
          index,
          draft: drafts[String(index)] ?? emptyQuestionDraft,
          groupName: `q-${approval.requestId}-${index}`,
        }),
      ),
      approval.reason !== null && h.p.class(askInsetClass, askNoteClass).children(approval.reason),
      ApprovalActions(h, state, {
        declines: [{ label: tr("question.decline") }],
        answers: AnswerButton(h, state, {
          key: "submit",
          label: tr("question.submit"),
          tone: "primary",
          incomplete: !allAnswered,
          onPress: ApprovalCardMessage.SubmittedQuestionAnswers({ answers }),
        }),
        words: { open: tr("question.withReason"), placeholder: tr("question.declineReasonPlaceholder") },
      }),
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
 * ├─ legend  AskMark (the first one), question, whether several may be picked
 * └─ div question-options    QuestionOptions (checkboxes or a RadioGroup)
 * ```
 */
const QuestionFieldset = (h: H, q: QuestionState) => {
  const isFirst = q.index === 0;
  return h.fieldset
    .key(q.groupName)
    .class("min-w-0", !isFirst && "mt-3")
    .children(
      h.legend
        .class("w-full mb-1", isFirst ? askTitleClass : `text-sm font-medium ${askInsetClass}`)
        .children(
          isFirst && AskMark(h, true),
          h.span
            .class("min-w-0 wrap-anywhere")
            .children(
              q.question.question,
              q.question.multiSelect &&
                h.span.class("ml-2 text-xs font-normal text-tx-2").children(t(q.card.language)("question.multiSelect")),
            ),
        ),
      q.question.multiSelect ? CheckboxOptions(h, q) : RadioOptions(h, q),
    );
};

/** A multi-select question: a checkbox per option and one for "Other". */
const CheckboxOptions = (h: H, q: QuestionState) =>
  h.div.class(optionsClass).children(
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
        .root(h.div.attr("aria-label", q.question.question).class(optionsClass))
        .children(
          QuestionOptions(h, q, (value) =>
            radios
              .radio({ element: h.button.class(radioClass), value })
              .children(radios.indicator({ element: h.span.class("rounded-full bg-cy size-1.75"), value })),
          ),
        ),
  });

/** Draws an option's radio or checkbox; the rows around it are shared. */
type OptionControl = (value: string, checked: boolean, key: string) => View.Input<ApprovalCardMessage>;

/** A row per option, then the "Other" row. */
const QuestionOptions = (h: H, q: QuestionState, control: OptionControl) => [
  ...q.question.options.map((opt, optIdx) => {
    const isSelected = q.draft.selected.includes(opt.label) && (q.question.multiSelect || !q.draft.useOther);
    return h.div
      .key(`opt-${q.index}-${optIdx}`)
      .class(optionClass(isSelected))
      .children(
        h.label.class(optionLabelClass).children(
          control(opt.label, isSelected, `${q.groupName}:${optIdx}`),
          // What it means goes on the same line where there is room, and below it otherwise.
          h.span
            .class("flex-1 min-w-0 flex flex-wrap items-baseline gap-x-2.25")
            .children(
              h.span.class("min-w-0 wrap-anywhere").children(opt.label),
              opt.description !== null && h.span.class("min-w-0", askNoteClass).children(opt.description),
            ),
        ),
        opt.preview !== null &&
          h.pre
            .class(
              "max-h-40 overflow-y-auto pl-8 pr-2 pb-2 font-mono text-xs text-tx-2 whitespace-pre-wrap wrap-anywhere",
            )
            .children(h.code(opt.preview)),
      );
  }),
  OtherAnswerRow(h, q, control),
];

/** `div`: the "Other" control and its free-text answer, which has no frame, so the row has the ring of its focus. */
const OtherAnswerRow = (h: H, q: QuestionState, control: OptionControl) => {
  const tr = t(q.card.language);
  return h.div
    .key(`other-${q.index}`)
    .class(
      "flex items-center gap-2.25 pl-2 has-[input:focus]:outline-2 has-[input:focus]:outline-cy",
      optionClass(q.draft.useOther),
    )
    .children(
      h.label
        .class("shrink-0 inline-flex cursor-pointer")
        .children(
          control(OTHER_OPTION, q.draft.useOther, `${q.groupName}:other`),
          h.span.class("sr-only").children(tr("common.other")),
        ),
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
        .class("flex-1 min-w-0 h-8 bg-transparent pr-2 text-sm text-tx outline-none"),
    );
};
