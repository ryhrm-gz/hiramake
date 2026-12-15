import { Schema } from "effect"
import { UiSchema } from "effect/ui"
import { Decision } from "@ade/protocol"
import { QuestionAnswerDraft } from "./questionDrafts"

export const ThreadPanelModel = Schema.Struct({
  draft: Schema.String,
  denyReasons: Schema.Record(Schema.String, Schema.String),
  questionDrafts: Schema.Record(Schema.String, Schema.Record(Schema.String, QuestionAnswerDraft)),
  resolvingApprovals: Schema.Array(Schema.String),
  error: Schema.NullOr(Schema.String),
})
export type ThreadPanelModel = typeof ThreadPanelModel.Type

export const ThreadPanelMessage = UiSchema.TaggedEnum({
  UpdatedDraft: { value: Schema.String },
  SubmittedTurn: {},
  SucceededSendTurn: {},
  FailedSendTurn: { message: Schema.String },
  ClickedInterrupt: {},
  SucceededInterrupt: {},
  FailedInterrupt: { message: Schema.String },
  UpdatedDenyReason: { requestId: Schema.String, value: Schema.String },
  ClickedApproval: {
    requestId: Schema.String,
    decision: Decision,
    optionId: Schema.optional(Schema.String),
  },
  SelectedQuestionOption: {
    requestId: Schema.String,
    questionIndex: Schema.Int,
    label: Schema.String,
    multiSelect: Schema.Boolean,
    checked: Schema.Boolean,
  },
  ToggledQuestionOther: {
    requestId: Schema.String,
    questionIndex: Schema.Int,
    multiSelect: Schema.Boolean,
    checked: Schema.Boolean,
  },
  UpdatedQuestionOtherText: {
    requestId: Schema.String,
    questionIndex: Schema.Int,
    multiSelect: Schema.Boolean,
    value: Schema.String,
  },
  SubmittedQuestionAnswers: {
    requestId: Schema.String,
    answers: Schema.Record(Schema.String, Schema.String),
  },
  SucceededApproval: { requestId: Schema.String },
  FailedApproval: { requestId: Schema.String, message: Schema.String },
  ChangedModel: { model: Schema.String },
  SucceededSetModel: {},
  FailedSetModel: { message: Schema.String },
  ChangedEffort: { effort: Schema.String },
  SucceededSetEffort: {},
  FailedSetEffort: { message: Schema.String },
  DismissedError: {},
  AppendedTimeline: {},
})
export type ThreadPanelMessage = typeof ThreadPanelMessage.Type
