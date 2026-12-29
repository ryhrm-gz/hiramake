import { Schema } from "effect";
import { UiSchema } from "effect/ui";

/** A memo, as the list of them shows it. */
export const MemoRow = Schema.Struct({
  memoId: Schema.String,
  title: Schema.String,
  version: Schema.Int,
  updatedAt: Schema.String,
  /** The thread whose agent wrote it last; null for the user. */
  updatedBy: Schema.NullOr(Schema.String),
});
export type MemoRow = typeof MemoRow.Type;

/** What the user writes. */
export const MemoDraft = Schema.Struct({
  /** Null for a new one. */
  memoId: Schema.NullOr(Schema.String),
  title: Schema.String,
  text: Schema.String,
  /** The version it changes; null for a new one. */
  base: Schema.NullOr(Schema.Int),
});
export type MemoDraft = typeof MemoDraft.Type;

export const ProjectMemosModel = Schema.Struct({
  /** The memo that is shown in place of the list. */
  open: Schema.NullOr(Schema.String),
  /** Null for its newest version. */
  version: Schema.NullOr(Schema.Int),
  draft: Schema.NullOr(MemoDraft),
  /** It, or an earlier version, is on its way. */
  saving: Schema.Boolean,
  error: Schema.NullOr(Schema.String),
});
export type ProjectMemosModel = typeof ProjectMemosModel.Type;

export const ProjectMemosMessage = UiSchema.TaggedEnum({
  ClickedMemo: { memoId: Schema.String },
  ClickedBack: {},
  ClickedNew: {},
  ClickedEdit: { draft: MemoDraft },
  UpdatedTitle: { title: Schema.String },
  UpdatedText: { text: Schema.String },
  ClickedCancel: {},
  ClickedSave: {},
  PickedVersion: { version: Schema.NullOr(Schema.Int) },
  ClickedRestore: { draft: MemoDraft },
  SucceededSave: { memoId: Schema.String },
  /** Someone else has saved it meanwhile. */
  FoundOutdated: {},
  FailedChange: { message: Schema.String },
  ClickedDelete: { memoId: Schema.String, title: Schema.String },
  CompletedConfirmDelete: { memoId: Schema.String, confirmed: Schema.Boolean },
  SucceededDelete: {},
  ClickedRetry: {},
});
export type ProjectMemosMessage = typeof ProjectMemosMessage.Type;
