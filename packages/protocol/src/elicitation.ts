/**
 * What an MCP server of the user's asks them in the middle of a call of one of its tools: MCP's elicitation. The server
 * reads it from what the agent passes on, and the UI shows it as a card. Only the user answers it, never an agent.
 */
import { Schema } from "effect";

export const ElicitationOption = Schema.Struct({
  /** What the MCP server gets. */
  value: Schema.String,
  label: Schema.String,
});
export type ElicitationOption = typeof ElicitationOption.Type;

export const ElicitationTextFormat = Schema.Literals(["email", "uri", "date", "date-time"]);
export type ElicitationTextFormat = typeof ElicitationTextFormat.Type;

/** What can be put in a field. Null is no limit, and for `initial` nothing. */
export const ElicitationInput = Schema.Union([
  Schema.TaggedStruct("Text", {
    format: Schema.NullOr(ElicitationTextFormat),
    minLength: Schema.NullOr(Schema.Finite),
    maxLength: Schema.NullOr(Schema.Finite),
    initial: Schema.NullOr(Schema.String),
  }),
  Schema.TaggedStruct("Number", {
    integer: Schema.Boolean,
    minimum: Schema.NullOr(Schema.Finite),
    maximum: Schema.NullOr(Schema.Finite),
    initial: Schema.NullOr(Schema.Finite),
  }),
  Schema.TaggedStruct("YesNo", { initial: Schema.NullOr(Schema.Boolean) }),
  Schema.TaggedStruct("Choice", { options: Schema.Array(ElicitationOption), initial: Schema.NullOr(Schema.String) }),
  Schema.TaggedStruct("Choices", {
    options: Schema.Array(ElicitationOption),
    minItems: Schema.NullOr(Schema.Finite),
    maxItems: Schema.NullOr(Schema.Finite),
    initial: Schema.Array(Schema.String),
  }),
]);
export type ElicitationInput = typeof ElicitationInput.Type;

export const ElicitationField = Schema.Struct({
  /** What the answer goes by. */
  name: Schema.String,
  label: Schema.String,
  description: Schema.NullOr(Schema.String),
  required: Schema.Boolean,
  input: ElicitationInput,
});
export type ElicitationField = typeof ElicitationField.Type;

export const Elicitation = Schema.Struct({
  /** What the user's own settings call the MCP server, and not what it calls itself. */
  server: Schema.String,
  /** The MCP server's words, which are not to be trusted. */
  message: Schema.String,
  /** None if it only asks whether to go on. */
  fields: Schema.Array(ElicitationField),
  /** The page it wants the user to open, with http or https. It then has no fields. */
  url: Schema.NullOr(Schema.String),
});
export type Elicitation = typeof Elicitation.Type;

/** The user's answers, by the names of the fields. One that was left empty is not there. */
export const ElicitationContent = Schema.Record(
  Schema.String,
  Schema.Union([Schema.String, Schema.Finite, Schema.Boolean, Schema.Array(Schema.String)]),
);
export type ElicitationContent = typeof ElicitationContent.Type;
