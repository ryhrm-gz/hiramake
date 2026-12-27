import { Schema } from "effect";
import { UiSchema } from "effect/ui";

export const ThreadPanelModel = Schema.Struct({
  error: Schema.NullOr(Schema.String),
  /** Whether the steps of a plan are shown, for each plan to come too. */
  planOpen: Schema.Boolean,
  /** The subagent whose thread is shown in place of the thread's own, by the call that started it. */
  subagent: Schema.NullOr(Schema.String),
});
export type ThreadPanelModel = typeof ThreadPanelModel.Type;

export const ThreadPanelMessage = UiSchema.TaggedEnum({
  FailedAction: { message: Schema.String },
  DismissedError: {},
  ToggledPlan: { open: Schema.Boolean },
  OpenedSubagent: { toolUseId: Schema.String },
  ClosedSubagent: {},
});
export type ThreadPanelMessage = typeof ThreadPanelMessage.Type;
