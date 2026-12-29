import type { ElicitationRequest } from "@anthropic-ai/claude-agent-sdk";
import { Array as Arr, Option, Schema } from "effect";
import {
  type Elicitation,
  type ElicitationField,
  type ElicitationInput,
  type ElicitationOption,
  ElicitationTextFormat,
} from "@hiramake/protocol";

/** A value to choose, as MCP has it since 2025-11-25. */
const Titled = Schema.Struct({ const: Schema.String, title: Schema.optional(Schema.String) });
const optionOf = ({ const: value, title }: typeof Titled.Type): ElicitationOption => ({ value, label: title ?? value });

const Limit = Schema.optional(Schema.Finite);
const about = { title: Schema.optional(Schema.String), description: Schema.optional(Schema.String) };

/** All that MCP lets a form have: flat, and only of these types. The ones to choose from come before plain text. */
const Property = Schema.Union([
  Schema.Struct({
    ...about,
    type: Schema.Literal("string"),
    enum: Schema.NonEmptyArray(Schema.String),
    /** The labels, as MCP had them before `oneOf`. */
    enumNames: Schema.optional(Schema.Array(Schema.String)),
    default: Schema.optional(Schema.String),
  }),
  Schema.Struct({
    ...about,
    type: Schema.Literal("string"),
    oneOf: Schema.NonEmptyArray(Titled),
    default: Schema.optional(Schema.String),
  }),
  Schema.Struct({
    ...about,
    type: Schema.Literal("array"),
    items: Schema.Union([
      Schema.Struct({ enum: Schema.NonEmptyArray(Schema.String) }),
      Schema.Struct({ anyOf: Schema.NonEmptyArray(Titled) }),
    ]),
    minItems: Limit,
    maxItems: Limit,
    default: Schema.optional(Schema.Array(Schema.String)),
  }),
  Schema.Struct({
    ...about,
    type: Schema.Literal("string"),
    format: Schema.optional(Schema.String),
    minLength: Limit,
    maxLength: Limit,
    default: Schema.optional(Schema.String),
  }),
  Schema.Struct({
    ...about,
    type: Schema.Literals(["number", "integer"]),
    minimum: Limit,
    maximum: Limit,
    default: Limit,
  }),
  Schema.Struct({ ...about, type: Schema.Literal("boolean"), default: Schema.optional(Schema.Boolean) }),
]);
type Property = typeof Property.Type;

const decodeForm = Schema.decodeUnknownOption(
  Schema.Struct({
    properties: Schema.optional(Schema.Record(Schema.String, Property)),
    required: Schema.optional(Schema.Array(Schema.String)),
  }),
);

const isFormat = Schema.is(ElicitationTextFormat);

/** Each value only once, as the UI tells the options apart by it. */
const unique = (options: ReadonlyArray<ElicitationOption>): ReadonlyArray<ElicitationOption> =>
  Arr.dedupeWith(options, (a, b) => a.value === b.value);

/** Only what can be chosen can be so from the start. */
const among = (options: ReadonlyArray<ElicitationOption>, value: string | undefined): string | null =>
  options.find((option) => option.value === value)?.value ?? null;

const inputOf = (property: Property): ElicitationInput => {
  if (property.type === "array") {
    const { items, minItems = null, maxItems = null, default: initial = [] } = property;
    const options = unique(
      "enum" in items ? items.enum.map((value) => ({ value, label: value })) : items.anyOf.map(optionOf),
    );
    return {
      _tag: "Choices",
      options,
      minItems,
      maxItems,
      initial: Arr.dedupe(initial).filter((value) => among(options, value) !== null),
    };
  }
  if (property.type === "boolean") return { _tag: "YesNo", initial: property.default ?? null };
  if (property.type !== "string") {
    const { type, minimum = null, maximum = null, default: initial = null } = property;
    return { _tag: "Number", integer: type === "integer", minimum, maximum, initial };
  }
  if ("enum" in property) {
    const { enum: values, enumNames = [] } = property;
    const options = unique(values.map((value, i) => ({ value, label: enumNames[i] ?? value })));
    return { _tag: "Choice", options, initial: among(options, property.default) };
  }
  if ("oneOf" in property) {
    const options = unique(property.oneOf.map(optionOf));
    return { _tag: "Choice", options, initial: among(options, property.default) };
  }
  const { format, minLength = null, maxLength = null, default: initial = null } = property;
  return { _tag: "Text", format: isFormat(format) ? format : null, minLength, maxLength, initial };
};

/** The page's address, if it is one that a browser opens and nothing else. */
const pageOf = (url: string | undefined): string | null => {
  const parsed = url === undefined ? null : URL.parse(url);
  return parsed !== null && ["http:", "https:"].includes(parsed.protocol) ? parsed.href : null;
};

/** What an MCP server asks, for the UI to show. Null if it is nothing that MCP lets a server ask. */
export const toElicitation = (request: ElicitationRequest): Elicitation | null => {
  const { serverName: server, message } = request;
  if (request.mode === "url") {
    const url = pageOf(request.url);
    return url === null ? null : { server, message, fields: [], url };
  }
  return Option.match(decodeForm(request.requestedSchema ?? {}), {
    onNone: () => null,
    onSome: ({ properties = {}, required = [] }) => ({
      server,
      message,
      fields: Object.entries(properties).map(
        ([name, property]): ElicitationField => ({
          name,
          label: property.title ?? name,
          description: property.description ?? null,
          required: required.includes(name),
          input: inputOf(property),
        }),
      ),
      url: null,
    }),
  });
};
