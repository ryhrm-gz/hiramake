import { Schema } from "effect";
import { UiSchema } from "effect/ui";
import { VirtualListScrollTo } from "effect/ui/kit";
import { PassageComment } from "../../../services/PassageComments";
import { RowPlace } from "../../kit/VirtualRows";
import { LineRange } from "./fileReferences";

/** Lines that the panel is to go to. `count` tells one press on the same reference from the next. */
export const FileTarget = Schema.Struct({ ...LineRange.fields, count: Schema.Int });
export type FileTarget = typeof FileTarget.Type;

export const FilePanelModel = Schema.Struct({
  /** Whether a file that can be drawn as more than its text is shown as its text. */
  sourceShown: Schema.Boolean,
  picked: Schema.NullOr(LineRange),
  /** The line from which Shift picks up to another. */
  anchor: Schema.NullOr(Schema.Int),
  /** Whether the user is actively dragging a line range in the gutter. */
  dragging: Schema.Boolean,
  /** Whether the native comment popover for `picked` lines is currently open. */
  commenting: Schema.Boolean,
  /** True when `commenting` was opened directly from the gutter `+` (dismissing clears `picked`). */
  autoComment: Schema.Boolean,
  /** Where the lines were last scrolled to, which they come back to from another tab. */
  place: RowPlace,
  scrollTo: Schema.NullOr(VirtualListScrollTo),
  /** The pixel scroll of a drawn Markdown file; null once the source view has moved elsewhere. */
  previewTop: Schema.NullOr(Schema.Finite),
  copyError: Schema.NullOr(Schema.String),
});
export type FilePanelModel = typeof FilePanelModel.Type;

export const FilePanelMessage = UiSchema.TaggedEnum({
  ToggledSource: {},
  /** With `extend`, all lines up to it from the one that was picked before. */
  PickedLine: { line: Schema.Int, extend: Schema.Boolean },
  /** Gutter `+` trigger pressed on a single line, opening the comment form immediately. */
  CommentedLine: { line: Schema.Int },
  DraggedLines: { from: Schema.Int, to: Schema.Int },
  FinishedLineDrag: { from: Schema.Int, to: Schema.Int, comment: Schema.Boolean },
  CancelledLineDrag: {},
  OpenedLinesComment: {},
  ClosedLinesComment: {},
  ClearedLines: {},
  PressedCode: {},
  /** The lines came to rest there. */
  ScrolledLines: { place: RowPlace },
  ScrolledPreview: { top: Schema.Finite, line: Schema.Int },
  ReceivedTarget: { target: FileTarget },
  LeftScreen: {},
  ClickedRefresh: {},
  ClickedShowInList: {},
  ClickedCopyPath: {},
  SucceededCopyPath: { file: Schema.String },
  FailedCopyPath: { message: Schema.String },
  ClickedReference: { file: Schema.String, lines: Schema.NullOr(LineRange) },
  Commented: PassageComment.fields,
});
export type FilePanelMessage = typeof FilePanelMessage.Type;

export const FilePanelEvents = UiSchema.TaggedEnum({
  Commented: PassageComment.fields,
  /** Another file, which this one names. */
  OpenedFile: { file: Schema.String, lines: Schema.NullOr(LineRange) },
  /** The file's folder is to be shown in the list of files. */
  ShownInList: {},
});
