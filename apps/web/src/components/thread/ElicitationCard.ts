import type { View } from "effect/ui";
import type { Html } from "effect/ui/html";
import { Button, Input, RadioGroup } from "effect/ui/kit";
import type { Language } from "@hiramake/i18n";
import type {
  Elicitation,
  ElicitationField,
  ElicitationInput,
  ElicitationOption,
  ElicitationTextFormat,
} from "@hiramake/protocol";
import { t } from "../../services/AppLanguage";
import { askActionsClass, askCardClass, AskHeader, askInsetClass, askNoteClass } from "../kit/AskCard";
import { checkbox } from "../kit/Check";
import { buttonClass, inputClass } from "../kit/lib/styles";
import { AllowButton, AnswerButton, type ApprovalCardState, DeclineButton } from "./ApprovalActions";
import { ApprovalCardMessage } from "./lib/ApprovalCardModel";
import { buildElicitationContent, fieldAnswer, fieldValues } from "./lib/elicitationDrafts";
import { optionClass, optionLabelClass, optionsClass, radioClass } from "./lib/styles";

type H = Html.H<ApprovalCardMessage>;

/**
 * What an MCP server of the user's asks. Its words are shown as they are, without Markdown, as they are not the
 * agent's.
 *
 * ```
 * div elicitation-card
 * ├─ AskHeader  the MCP server
 * ├─ p          its message
 * ├─ p          the whole address of the page to open, or
 * ├─ FieldView (one per field)
 * └─ div        DeclineButton, then OpenPageLink | SubmitButton | AllowButton
 * ```
 */
export const ElicitationCard = (h: H, state: ApprovalCardState, { server, message, fields, url }: Elicitation) => {
  const tr = t(state.language);
  return h.div
    .attr("data-testid", "elicitation-card")
    .class(askCardClass)
    .children(
      AskHeader(h, { title: tr("elicitation.title", { server }), waits: true }),
      message.trim() !== "" &&
        h.p
          .class("max-h-65 overflow-y-auto text-sm whitespace-pre-wrap wrap-anywhere", askInsetClass)
          .children(message),
      url !== null && h.p.class("font-mono text-xs text-tx-2 wrap-anywhere", askInsetClass).children(url),
      fields.map((field, index) => FieldView(h, fieldState(state, field, index))),
      h.div
        .class(askActionsClass, askInsetClass)
        .children(
          DeclineButton(h, state, { label: tr("approval.deny") }),
          url !== null
            ? OpenPageLink(h, state, url)
            : fields.length > 0
              ? SubmitButton(h, state, fields)
              : AllowButton(h, state),
        ),
    );
};

/** `a`: opening the page is the answer. The MCP server hears from the page how it went on there. */
const OpenPageLink = (h: H, state: ApprovalCardState, url: string) => {
  const label = t(state.language)("elicitation.openPage", { host: URL.parse(url)?.host ?? url });
  return state.disabled
    ? Button(h, { props: { disabled: true } })
        .key("open")
        .class(buttonClass("primary", "sm"))
        .children(label)
    : h.a
        .key("open")
        .attrs({ href: url, target: "_blank", rel: "noopener noreferrer" })
        .on("click", ApprovalCardMessage.ClickedApproval({ decision: "allow" }))
        // A link is never `enabled`, which the hover of a button asks for.
        .class(buttonClass("primary", "sm"), "hover:opacity-85")
        .children(label);
};

const SubmitButton = (h: H, state: ApprovalCardState, fields: ReadonlyArray<ElicitationField>) => {
  const { content, isComplete } = buildElicitationContent(fields, state.model.elicitationDrafts);
  return AnswerButton(h, state, {
    key: "submit",
    label: t(state.language)("question.submit"),
    tone: "primary",
    incomplete: !isComplete,
    onPress: ApprovalCardMessage.SubmittedElicitation({ content }),
  });
};

/** One field of a card, with what the user has put in it. */
interface FieldState {
  readonly card: ApprovalCardState;
  readonly field: ElicitationField;
  readonly index: number;
  readonly values: ReadonlyArray<string>;
  /** Names the radio group and keys the fieldset. */
  readonly groupName: string;
}

const fieldState = (card: ApprovalCardState, field: ElicitationField, index: number): FieldState => ({
  card,
  field,
  index,
  values: fieldValues(field, index, card.model.elicitationDrafts),
  groupName: `e-${card.approval.requestId}-${index}`,
});

const updated = ({ index }: FieldState, values: ReadonlyArray<string>) =>
  ApprovalCardMessage.UpdatedElicitationField({ index, values });

/**
 * ```
 * fieldset elicitation-field
 * ├─ legend  label, whether it may be left empty
 * ├─ div     description
 * ├─ FieldControl
 * └─ div     what can be put in it, in red while something else is
 * ```
 */
const FieldView = (h: H, f: FieldState) => {
  const { label, description, required, input } = f.field;
  const hints = fieldHints(input, f.card.language);
  const isInvalid = fieldAnswer(input, f.values)._tag === "Invalid";
  return h.fieldset
    .key(f.groupName)
    .class("min-w-0 mt-2 flex flex-col gap-1")
    .children(
      h.legend
        .class("w-full mb-1 text-sm font-medium wrap-anywhere", askInsetClass)
        .children(
          label,
          !required &&
            h.span.class("ml-2 text-xs font-normal text-tx-2").children(t(f.card.language)("elicitation.optional")),
        ),
      description !== null && h.div.class("whitespace-pre-wrap", askInsetClass, askNoteClass).children(description),
      FieldControl(h, f),
      hints.length > 0 &&
        h.div.class("text-xs", askInsetClass, isInvalid ? "text-re-tx" : "text-tx-2").children(hints.join(" · ")),
    );
};

const FieldControl = (h: H, f: FieldState) => {
  const { input } = f.field;
  switch (input._tag) {
    case "Text":
      return TypedInput(h, f, { type: input.format === null ? "text" : INPUT_TYPES[input.format] });
    case "Number":
      return TypedInput(h, f, { type: "text", inputmode: input.integer ? "numeric" : "decimal" });
    case "YesNo":
      return RadioOptions(h, f, yesNoOptions(f.card.language));
    case "Choice":
      return RadioOptions(h, f, input.options);
    case "Choices":
      return CheckboxOptions(h, f, input.options);
  }
};

/** The browser's own inputs, by the format of the text. */
const INPUT_TYPES: Record<ElicitationTextFormat, string> = {
  email: "email",
  uri: "url",
  date: "date",
  "date-time": "datetime-local",
};

const TypedInput = (h: H, f: FieldState, attrs: { readonly type: string; readonly inputmode?: string }) =>
  h.div.class(askInsetClass).children(
    Input(h, {
      props: { value: f.values[0] ?? "", disabled: f.card.disabled },
      onUpdate: ({ value }) => updated(f, [value]),
    })
      .attrs({ ...attrs, "aria-label": f.field.label })
      .class(inputClass),
  );

const yesNoOptions = (language?: Language): ReadonlyArray<ElicitationOption> => [
  { value: "true", label: t(language)("elicitation.yes") },
  { value: "false", label: t(language)("elicitation.no") },
];

const RadioOptions = (h: H, f: FieldState, options: ReadonlyArray<ElicitationOption>) =>
  RadioGroup(h, {
    key: f.groupName,
    props: { value: f.values[0] ?? null, items: options.map(({ value }) => ({ value })), disabled: f.card.disabled },
    onEmit: { Picked: ({ value }) => updated(f, [value]) },
    view: (radios) =>
      radios
        .root(h.div.attr("aria-label", f.field.label).class(optionsClass))
        .children(
          options.map((option, i) =>
            OptionRow(
              h,
              f,
              option,
              i,
              radios
                .radio({ element: h.button.class(radioClass), value: option.value })
                .children(
                  radios.indicator({ element: h.span.class("rounded-full bg-cy size-1.75"), value: option.value }),
                ),
            ),
          ),
        ),
  });

const CheckboxOptions = (h: H, f: FieldState, options: ReadonlyArray<ElicitationOption>) =>
  h.div.class(optionsClass).children(
    options.map((option, i) =>
      OptionRow(
        h,
        f,
        option,
        i,
        checkbox(h, {
          key: `${f.groupName}:${i}`,
          checked: f.values.includes(option.value),
          disabled: f.card.disabled,
          onToggle: (checked) =>
            updated(f, checked ? [...f.values, option.value] : f.values.filter((value) => value !== option.value)),
        }),
      ),
    ),
  );

const OptionRow = (
  h: H,
  { groupName, values }: FieldState,
  { value, label }: ElicitationOption,
  index: number,
  control: View.Input<ApprovalCardMessage>,
) =>
  h.div
    .key(`${groupName}:option:${index}`)
    .class(optionClass(values.includes(value)))
    .children(h.label.class(optionLabelClass).children(control, h.span.class("wrap-anywhere").children(label)));

/** What can be put in the field, as far as its control does not show it. */
const fieldHints = (input: ElicitationInput, language?: Language): ReadonlyArray<string> => {
  const tr = t(language);
  switch (input._tag) {
    case "Text": {
      const { format, minLength, maxLength } = input;
      return [
        ...(format === "email" || format === "uri" ? [tr(`elicitation.${format}`)] : []),
        ...(minLength !== null && minLength > 0 ? [tr("elicitation.minLength", { count: minLength })] : []),
        ...(maxLength !== null ? [tr("elicitation.maxLength", { count: maxLength })] : []),
      ];
    }
    case "Number":
      return [
        ...(input.integer ? [tr("elicitation.integer")] : []),
        ...(input.minimum !== null ? [tr("elicitation.minimum", { value: input.minimum })] : []),
        ...(input.maximum !== null ? [tr("elicitation.maximum", { value: input.maximum })] : []),
      ];
    case "Choices": {
      const { minItems, maxItems } = input;
      return [
        ...(minItems !== null && minItems > 0 ? [tr("elicitation.minItems", { count: minItems })] : []),
        ...(maxItems !== null ? [tr("elicitation.maxItems", { count: maxItems })] : []),
      ];
    }
    case "YesNo":
    case "Choice":
      return [];
  }
};
