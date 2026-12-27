import { Schema } from "effect";
import { UiSchema } from "effect/ui";
import { MergeMethod } from "@hiramake/protocol";
import { PullRequestMerge } from "../../../services/PullRequestQueries";
import { GitOperation } from "../../git/lib/gitOperations";

export const PullRequestPanelModel = Schema.Struct({
  /** The method the user picked, instead of the one used last. */
  method: Schema.NullOr(MergeMethod),
  /** Why the last thing asked of GitHub here could not be done. */
  error: Schema.NullOr(Schema.String),
});
export type PullRequestPanelModel = typeof PullRequestPanelModel.Type;

export const PullRequestPanelMessage = UiSchema.TaggedEnum({
  ClickedRefresh: {},
  ClickedOperation: { operation: GitOperation },
  PickedMethod: { method: Schema.String },
  ClickedMerge: { merge: PullRequestMerge },
  ClickedCancelAutoMerge: { number: Schema.Int },
  ClickedMarkReady: { number: Schema.Int },
  ClickedRerun: { number: Schema.Int },
  SucceededRequest: {},
  FailedRequest: { message: Schema.String },
});
export type PullRequestPanelMessage = typeof PullRequestPanelMessage.Type;

/** What `App` does, one at a time in a worktree, as for the git button. */
export const PullRequestPanelEvents = UiSchema.TaggedEnum({
  PickedOperation: { operation: GitOperation },
  PickedMerge: { merge: PullRequestMerge },
});
