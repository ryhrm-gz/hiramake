import { GitLineChange, GitSpan } from "@hiramake/protocol";
import { Schema } from "effect";
import { UiSchema } from "effect/ui";
import { VirtualListScrollTo } from "effect/ui/kit";
import { PassageComment } from "../../../services/PassageComments";

/**
 * What the changes are told by: all since the branch left its base branch, each turn of the worktree's threads, or each
 * commit.
 */
export const ChangesView = Schema.Literals(["all", "turns", "commits"]);
export type ChangesView = typeof ChangesView.Type;

/** Where a list is scrolled to: its first row in view, by its key, and how far that one is out of view. */
export const ChangesPlace = Schema.Struct({ key: Schema.String, offset: Schema.Finite });
export type ChangesPlace = typeof ChangesPlace.Type;

const PlaceOrTop = Schema.NullOr(ChangesPlace);

/** What a turn changed, or one file of it. */
export const TurnPlace = Schema.Struct({ turnId: Schema.String, file: Schema.NullOr(Schema.String) });
export type TurnPlace = typeof TurnPlace.Type;

/** What the panel is to go to, of a turn of the thread. `count` tells one press on the same file from the next. */
export const ChangesTarget = Schema.Struct({ threadId: Schema.String, ...TurnPlace.fields, count: Schema.Int });
export type ChangesTarget = typeof ChangesTarget.Type;

/**
 * What the user threw away here, of a file or of one change in it, and can take back. It is there until they leave the
 * panel or a turn begins; the server keeps what it was for longer.
 */
export const Discard = Schema.Struct({
  id: Schema.Int,
  /** The key of the section it was in, and what that one changed from: once it is another, this is over. */
  section: Schema.String,
  from: Schema.String,
  path: Schema.String,
  /** Where a file that was moved is again. */
  origPath: Schema.NullOr(Schema.String),
  /** Null for all that was shown of the file. */
  lines: Schema.NullOr(GitLineChange),
  /** Only what had changed since the file was reviewed was shown, and has gone. */
  onlyNew: Schema.Boolean,
  /** It went with all that was not committed. */
  withAll: Schema.Boolean,
  state: Schema.Literals(["discarding", "discarded", "returning", "returned"]),
  /** Until when the file was shown as that was done. As long as it still is, the change is not seen in it yet. */
  seen: Schema.String,
  /** What to put back to have it again. Null until it is gone. */
  undo: Schema.NullOr(GitSpan),
});
export type Discard = typeof Discard.Type;

export const GitDiffPanelModel = Schema.Struct({
  view: ChangesView,
  /** The turns and commits, by their keys, that are not as they are at first (`isSectionOpen`). */
  sections: Schema.Record(Schema.String, Schema.Boolean),
  /** The same of the files in them, and of those among all changes (`isFileOpen`). */
  files: Schema.Record(Schema.String, Schema.Boolean),
  /** The keys of the gaps whose lines are shown. */
  gaps: Schema.Array(Schema.String),
  /** The files that changed after they were reviewed, and of which all changes are shown all the same. */
  whole: Schema.Array(Schema.String),
  /** The oldest first. */
  discards: Schema.Array(Discard),
  /** The id of the last one there was. */
  lastDiscard: Schema.Int,
  places: Schema.Struct({ all: PlaceOrTop, turns: PlaceOrTop, commits: PlaceOrTop }),
  scrollTo: Schema.NullOr(VirtualListScrollTo),
  /** Where the list is to go once that is read. */
  target: Schema.NullOr(ChangesTarget),
  /** The key of the last turn, as far as it is read. */
  lastTurn: Schema.NullOr(Schema.String),
  /** Null only until the clock first ticks, right after the start. */
  now: Schema.NullOr(Schema.String),
  /** Bumped as the highlight worker finishes visible diff blocks. */
  highlighted: Schema.Int,
});
export type GitDiffPanelModel = typeof GitDiffPanelModel.Type;

export const GitDiffPanelMessage = UiSchema.TaggedEnum({
  PickedView: { view: ChangesView },
  ReceivedTarget: { target: ChangesTarget },
  Ticked: { now: Schema.String },
  Highlighted: { highlighted: Schema.Int },
  /** The turns were read. */
  ReceivedTurns: {},
  /** A comparison was read. */
  ReceivedComparison: {},
  ToggledSection: { key: Schema.String },
  ToggledAllSections: { open: Schema.Boolean },
  ToggledFile: { key: Schema.String },
  ToggledReview: { key: Schema.String, reviewed: Schema.Boolean },
  FailedReview: { message: Schema.String },
  /** Shows all changes of a file that changed after it was reviewed, or only what is new. */
  ToggledWhole: { file: Schema.String },
  OpenedGap: { key: Schema.String },
  /** Throws away what is shown of a file, or one change in it. */
  ClickedDiscard: { key: Schema.String, lines: Schema.NullOr(GitLineChange) },
  /** All that is not committed. */
  ClickedDiscardAll: {},
  ConfirmedDiscardAll: { confirmed: Schema.Boolean },
  SucceededDiscard: { ids: Schema.Array(Schema.Int), undo: GitSpan },
  FailedDiscard: { ids: Schema.Array(Schema.Int), message: Schema.String },
  ClickedUndoDiscard: { id: Schema.Int },
  ClickedUndoDiscardAll: {},
  /** `to` is what the folder is now. */
  SucceededUndoDiscard: { ids: Schema.Array(Schema.Int), to: Schema.String },
  FailedUndoDiscard: { ids: Schema.Array(Schema.Int), message: Schema.String },
  /** A turn began in the worktree. */
  AgentStarted: {},
  Scrolled: { place: ChangesPlace },
  LeftScreen: {},
  ClickedRefresh: {},
  ClickedCopyPath: { file: Schema.String },
  SucceededCopyPath: { file: Schema.String },
  FailedCopyPath: { message: Schema.String },
  Commented: PassageComment.fields,
});
export type GitDiffPanelMessage = typeof GitDiffPanelMessage.Type;

export const GitDiffPanelEvents = UiSchema.TaggedEnum({
  /** On lines of a diff. */
  Commented: PassageComment.fields,
});
