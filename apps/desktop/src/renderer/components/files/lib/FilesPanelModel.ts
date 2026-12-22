import { Schema } from "effect";
import { UiSchema } from "effect/ui";

export const FilesPanelModel = Schema.Struct({
  selected: Schema.NullOr(Schema.String),
  treeOpen: Schema.Boolean,
  copyError: Schema.NullOr(Schema.String),
});
export type FilesPanelModel = typeof FilesPanelModel.Type;

export const FilesPanelMessage = UiSchema.TaggedEnum({
  SelectedFile: { file: Schema.String },
  ToggledTree: {},
  ClickedRefresh: {},
  ClickedCopyPath: { file: Schema.String },
  SucceededCopyPath: { file: Schema.String },
  FailedCopyPath: { message: Schema.String },
});
export type FilesPanelMessage = typeof FilesPanelMessage.Type;
