import { Schema } from "effect";
import { UiSchema } from "effect/ui";
import { GitDiffScope } from "@hiramake/protocol";
import { PassageComment } from "../../../services/PassageComments";
import { DiffView, SelectedDiffFile } from "./diffEntries";

export const GitDiffPanelModel = Schema.Struct({
  view: DiffView,
  selected: Schema.NullOr(SelectedDiffFile),
  treeOpen: Schema.Boolean,
  copyError: Schema.NullOr(Schema.String),
});
export type GitDiffPanelModel = typeof GitDiffPanelModel.Type;

export const GitDiffPanelMessage = UiSchema.TaggedEnum({
  PickedView: { view: DiffView },
  SelectedFile: { file: Schema.String, scope: GitDiffScope },
  ToggledTree: {},
  ClickedRefresh: {},
  ClickedCopyFilePath: { file: Schema.String },
  SucceededCopyFilePath: { file: Schema.String },
  FailedCopyFilePath: { message: Schema.String },
  Commented: PassageComment.fields,
});
export type GitDiffPanelMessage = typeof GitDiffPanelMessage.Type;

export const GitDiffPanelEvents = UiSchema.TaggedEnum({
  /** On lines of a diff. */
  Commented: PassageComment.fields,
});
