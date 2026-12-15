import { Schema } from "effect"
import { UiSchema } from "effect/ui"
import { GitDiffScope } from "@ade/protocol"
import { SelectedDiffFile } from "./diffEntries"

export const GitDiffPanelModel = Schema.Struct({
  selected: Schema.NullOr(SelectedDiffFile),
  filter: Schema.String,
  copyError: Schema.NullOr(Schema.String),
})
export type GitDiffPanelModel = typeof GitDiffPanelModel.Type

export const GitDiffPanelMessage = UiSchema.TaggedEnum({
  SelectedFile: { file: Schema.String, scope: GitDiffScope },
  UpdatedFilter: { filter: Schema.String },
  ClickedRefresh: {},
  ClickedCopyFilePath: { file: Schema.String },
  SucceededCopyFilePath: { file: Schema.String },
  FailedCopyFilePath: { message: Schema.String },
})
export type GitDiffPanelMessage = typeof GitDiffPanelMessage.Type
