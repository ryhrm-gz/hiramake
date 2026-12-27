import { Schema } from "effect";
import { UiSchema } from "effect/ui";
import { Decision } from "@hiramake/protocol";
import { QuestionAnswerDraft } from "./questionDrafts";

export const ApprovalCardModel = Schema.Struct({
  denyReason: Schema.String,
  questionDrafts: Schema.Record(Schema.String, QuestionAnswerDraft),
  resolving: Schema.Boolean,
});
export type ApprovalCardModel = typeof ApprovalCardModel.Type;

export const ApprovalCardMessage = UiSchema.TaggedEnum({
  UpdatedDenyReason: { value: Schema.String },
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
  SucceededApproval: {},
  FailedApproval: { message: Schema.String },
});
export type ApprovalCardMessage = typeof ApprovalCardMessage.Type;

export const ApprovalCardEvents = UiSchema.TaggedEnum({
  Failed: { message: Schema.String },
  ClearedError: {},
});
export type ApprovalCardEvents = typeof ApprovalCardEvents.Type;
