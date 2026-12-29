import { Schema } from "effect";
import type { ElicitationContent, ElicitationField, ElicitationInput, ElicitationTextFormat } from "@hiramake/protocol";

/**
 * What the user has put in the fields, by their index: the text of one to type in, and the values picked in the others,
 * with "true" and "false" for a yes or no. A field they have not touched is not there.
 */
export const ElicitationDrafts = Schema.Record(Schema.String, Schema.Array(Schema.String));
export type ElicitationDrafts = typeof ElicitationDrafts.Type;

/** What a field has in it, which at first is what the MCP server suggests. */
export const fieldValues = ({ input }: ElicitationField, index: number, drafts: ElicitationDrafts) =>
  drafts[String(index)] ?? initialValues(input);

const initialValues = (input: ElicitationInput): ReadonlyArray<string> => {
  switch (input._tag) {
    case "Choices":
      return input.initial;
    case "Text":
      return input.initial === null ? [] : [toInputText(input.initial, input.format)];
    default:
      return input.initial === null ? [] : [String(input.initial)];
  }
};

/** A time as the browser's own input has it: the user's local one, to the minute. Empty if it is none. */
const toInputText = (text: string, format: ElicitationTextFormat | null): string => {
  if (format === "date") return isDate(text) ? text : "";
  if (format !== "date-time") return text;
  const time = new Date(text);
  if (Number.isNaN(time.getTime())) return "";
  return new Date(time.getTime() - time.getTimezoneOffset() * 60_000).toISOString().slice(0, 16);
};

const isDate = (text: string): boolean => /^\d{4}-\d{2}-\d{2}$/.test(text) && !Number.isNaN(Date.parse(text));

/** What a field's values come to for the MCP server. */
type FieldAnswer =
  | { readonly _tag: "Empty" }
  | { readonly _tag: "Invalid" }
  | { readonly _tag: "Answer"; readonly value: ElicitationContent[string] };

const answer = (value: ElicitationContent[string]): FieldAnswer => ({ _tag: "Answer", value });
const empty: FieldAnswer = { _tag: "Empty" };
const invalid: FieldAnswer = { _tag: "Invalid" };

const isWithin = (value: number, min: number | null, max: number | null): boolean =>
  (min === null || value >= min) && (max === null || value <= max);

export const fieldAnswer = (input: ElicitationInput, values: ReadonlyArray<string>): FieldAnswer => {
  if (input._tag === "Choices") {
    if (values.length === 0 && (input.minItems ?? 0) > 0) return empty;
    return isWithin(values.length, input.minItems, input.maxItems) ? answer(values) : invalid;
  }
  const text = (values[0] ?? "").trim();
  if (text === "") return empty;
  switch (input._tag) {
    case "Text": {
      if (!isWithin([...text].length, input.minLength, input.maxLength)) return invalid;
      const formatted = toFormat(text, input.format);
      return formatted === null ? invalid : answer(formatted);
    }
    case "Number": {
      const value = Number(text);
      const isNumber = input.integer ? Number.isSafeInteger(value) : Number.isFinite(value);
      return isNumber && isWithin(value, input.minimum, input.maximum) ? answer(value) : invalid;
    }
    case "YesNo":
      return answer(text === "true");
    case "Choice":
      // Not the trimmed one, as the MCP server knows it as it is.
      return answer(values[0]!);
  }
};

/** Null if it is not in the format. */
const toFormat = (text: string, format: ElicitationTextFormat | null): string | null => {
  switch (format) {
    case null:
      return text;
    case "email":
      return /^[^\s@]+@[^\s@]+$/.test(text) ? text : null;
    case "uri":
      return URL.canParse(text) ? text : null;
    case "date":
      return isDate(text) ? text : null;
    case "date-time": {
      const time = new Date(text);
      return Number.isNaN(time.getTime()) ? null : time.toISOString();
    }
  }
};

/** The answers to send, and whether they can be: all that is filled in is valid, and what is required is there. */
export const buildElicitationContent = (
  fields: ReadonlyArray<ElicitationField>,
  drafts: ElicitationDrafts,
): { readonly content: ElicitationContent; readonly isComplete: boolean } => {
  const answers = fields.map((field, index) => ({
    field,
    answer: fieldAnswer(field.input, fieldValues(field, index, drafts)),
  }));
  return {
    content: Object.fromEntries(
      answers.flatMap(({ field, answer }) => (answer._tag === "Answer" ? [[field.name, answer.value] as const] : [])),
    ),
    isComplete: answers.every(
      ({ field, answer }) => answer._tag === "Answer" || (answer._tag === "Empty" && !field.required),
    ),
  };
};
