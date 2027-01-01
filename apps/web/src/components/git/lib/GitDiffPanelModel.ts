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
