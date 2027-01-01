import { Schema } from "effect";
import { UiSchema } from "effect/ui";
import { FileReference } from "../../files/lib/fileReferences";
import { TurnPlace } from "../../git/lib/GitDiffPanelModel";
import { ForwardedReply } from "./forwarding";

export const ThreadPanelModel = Schema.Struct({
  error: Schema.NullOr(Schema.String),
  /** Whether the steps of a plan are shown, for each plan to come too. */
  planOpen: Schema.Boolean,
  /** The delegate whose thread is shown in place of the thread's own, by its thread's id. */
  delegate: Schema.NullOr(Schema.String),
  /** The subagent whose thread is shown in place of that of the agent that started it, by the call it did so with. */
  subagent: Schema.NullOr(Schema.String),
});
export type ThreadPanelModel = typeof ThreadPanelModel.Type;

export const ThreadPanelMessage = UiSchema.TaggedEnum({
  FailedAction: { message: Schema.String },
  DismissedError: {},
  ToggledPlan: { open: Schema.Boolean },
  OpenedSubagent: { toolUseId: Schema.String },
  ClosedSubagent: {},
  OpenedDelegate: { threadId: Schema.String },
  /** Back to the thread's own timeline, from whatever is shown in its place. */
  ReturnedToThread: {},
  /** Null for all that are at work. */
  ClickedStopDelegate: { threadId: Schema.NullOr(Schema.String) },
  StoppedDelegate: {},
  ClickedThread: { threadId: Schema.String },
  ClickedFile: { reference: FileReference },
  ClickedChanges: TurnPlace.fields,
  Forwarded: ForwardedReply.fields,
  /** Back to before the turn `turnId`, which began with the message `text`. */
  ClickedRewind: { turnId: Schema.String, text: Schema.String },
  AnsweredRewind: { turnId: Schema.String, text: Schema.String, confirmed: Schema.Boolean },
  SucceededRewind: { text: Schema.String },
});
export type ThreadPanelMessage = typeof ThreadPanelMessage.Type;
