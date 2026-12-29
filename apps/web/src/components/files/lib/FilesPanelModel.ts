import { Schema } from "effect";
import { UiSchema } from "effect/ui";
import { VirtualListScrollTo } from "effect/ui/kit";
import { RowPlace } from "../../kit/VirtualRows";

/** Where the user is in the list. */
export const FilesLocation = Schema.Struct({
  /** The folder that is shown, by its path in the worktree; empty for the worktree's own. */
  folder: Schema.String,
  /** What in it they come from: a file, or a folder that they were in; null for its top. */
  at: Schema.NullOr(Schema.String),
  /** Tells one way to the same place from the next. */
  count: Schema.Int,
});
export type FilesLocation = typeof FilesLocation.Type;

/** The worktree's own folder. */
export const filesTop: FilesLocation = { folder: "", at: null, count: 0 };

export const FilesPanelModel = Schema.Struct({
  filter: Schema.String,
  /** The path of what the user is at, with the arrow keys or as they came from there; null for nothing yet. */
  cursor: Schema.NullOr(Schema.String),
  /** Where the list was last scrolled to, which it comes back to from another tab. */
  place: RowPlace,
  scrollTo: Schema.NullOr(VirtualListScrollTo),
});
export type FilesPanelModel = typeof FilesPanelModel.Type;

/** The keys that go through the list while the user is in the search field. */
export const ListKey = Schema.Literals(["ArrowDown", "ArrowUp", "Enter", "Escape"]);

export const FilesPanelMessage = UiSchema.TaggedEnum({
  UpdatedFilter: { filter: Schema.String },
  PressedKey: { key: ListKey },
  ClickedFolder: { folder: Schema.String },
  ClickedFile: { file: Schema.String },
  ClickedRefresh: {},
  /** The list came to rest there. */
  ScrolledList: { place: RowPlace },
  Moved: { at: Schema.NullOr(Schema.String) },
  LeftScreen: {},
});
export type FilesPanelMessage = typeof FilesPanelMessage.Type;

export const FilesPanelEvents = UiSchema.TaggedEnum({
  EnteredFolder: { folder: Schema.String },
  OpenedFile: { file: Schema.String },
});
