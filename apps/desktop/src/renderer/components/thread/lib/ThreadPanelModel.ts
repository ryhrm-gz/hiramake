import { Schema } from "effect";
import { UiSchema } from "effect/ui";

export const ThreadPanelModel = Schema.Struct({
  error: Schema.NullOr(Schema.String),
});
export type ThreadPanelModel = typeof ThreadPanelModel.Type;

export const ThreadPanelMessage = UiSchema.TaggedEnum({
  FailedAction: { message: Schema.String },
  DismissedError: {},
});
export type ThreadPanelMessage = typeof ThreadPanelMessage.Type;
