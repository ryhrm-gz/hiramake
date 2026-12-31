import { Schema } from "effect";
import { UiSchema } from "effect/ui";
import { Decision, ElicitationContent } from "@hiramake/protocol";
import { ElicitationDrafts } from "./elicitationDrafts";
import { QuestionAnswerDraft } from "./questionDrafts";

export const ApprovalCardModel = Schema.Struct({
  denyReason: Schema.String,
  /** The reason to decline with stands in the answers' place. */
  writingReason: Schema.Boolean,
  /** The JSON of the tool's input is shown too. */
  showsRaw: Schema.Boolean,
  questionDrafts: Schema.Record(Schema.String, QuestionAnswerDraft),
  elicitationDrafts: ElicitationDrafts,
  resolving: Schema.Boolean,
  highlighted: Schema.Int,
});
export type ApprovalCardModel = typeof ApprovalCardModel.Type;

export const ApprovalCardMessage = UiSchema.TaggedEnum({
  ClickedWriteReason: {},
  UpdatedDenyReason: { value: Schema.String },
  ClickedCancelReason: {},
  ToggledRaw: {},
  ClickedApproval: {
    decision: Decision,
    optionId: Schema.optional(Schema.String),
  },
  SelectedQuestionOption: {
    questionIndex: Schema.Int,
    label: Schema.String,
    multiSelect: Schema.Boolean,
    checked: Schema.Boolean,
  },
  ToggledQuestionOther: {
    questionIndex: Schema.Int,
    multiSelect: Schema.Boolean,
    checked: Schema.Boolean,
  },
  UpdatedQuestionOtherText: {
    questionIndex: Schema.Int,
    multiSelect: Schema.Boolean,
    value: Schema.String,
  },
  SubmittedQuestionAnswers: {
    answers: Schema.Record(Schema.String, Schema.String),
  },
  UpdatedElicitationField: {
    index: Schema.Int,
    values: Schema.Array(Schema.String),
  },
  SubmittedElicitation: { content: ElicitationContent },
  SucceededApproval: {},
  FailedApproval: { message: Schema.String },
  Highlighted: { highlighted: Schema.Int },
});
export type ApprovalCardMessage = typeof ApprovalCardMessage.Type;

export const ApprovalCardEvents = UiSchema.TaggedEnum({
  Failed: { message: Schema.String },
  ClearedError: {},
});
export type ApprovalCardEvents = typeof ApprovalCardEvents.Type;
