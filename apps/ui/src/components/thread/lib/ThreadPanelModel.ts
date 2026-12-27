import { Schema } from "effect";
import { UiSchema } from "effect/ui";

export const ThreadPanelModel = Schema.Struct({
  error: Schema.NullOr(Schema.String),
  /** Whether the steps of a plan are shown, for each plan to come too. */
  planOpen: Schema.Boolean,
});
export type ThreadPanelModel = typeof ThreadPanelModel.Type;

export const ThreadPanelMessage = UiSchema.TaggedEnum({
  FailedAction: { message: Schema.String },
  DismissedError: {},
  ToggledPlan: { open: Schema.Boolean },
});
export type ThreadPanelMessage = typeof ThreadPanelMessage.Type;
