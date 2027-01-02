import type { GitFileToPutBack, GitLineChange, GitSpan } from "@hiramake/protocol";
import type { Discard } from "./GitDiffPanelModel";
import type { ChangesSection, ShownFile } from "./shownChanges";

/** What a file goes back to as the user throws away what is shown of it. */
export type DiscardsTo =
  | { readonly _tag: "LastCommit" }
  /** To where the branch left its base branch. */
  | { readonly _tag: "Base"; readonly baseBranch: string }
  | { readonly _tag: "Review" };

/** What is seen in a file of what the user threw away of it. */
export interface FileDiscards {
  /** All that was new since the review. It is told at the file's heading, as the file is there with its other changes. */
  readonly sinceReview: Discard | null;
  /** Changes that are gone from its lines, each told where it was. */
  readonly lines: ReadonlyArray<Discard>;
  /** Changes that are only about to go. */
  readonly underway: ReadonlyArray<GitLineChange>;
}

export const nothingDiscarded: FileDiscards = { sinceReview: null, lines: [], underway: [] };

/** A file with nothing left of its changes, in whose place the user can have them again. */
export interface DiscardedFile {
  readonly key: string;
  readonly path: string;
  readonly origPath: string | null;
  readonly discard: Discard;
}

/** Those of the section, as long as it is what it was. */
export const discardsOf = (
  { key, span }: Pick<ChangesSection, "key" | "span">,
  discards: ReadonlyArray<Discard>,
): ReadonlyArray<Discard> => discards.filter(({ section, from }) => section === key && from === span.from);

type Place = "file" | "sinceReview" | "lines" | "underway";

type SeenFile = Pick<ShownFile, "review" | "onlyNew" | "span">;

/** Where it is seen: `file` is in the place of the whole file. Null for nowhere. */
const placeOf = (
  { state, seen, lines, onlyNew }: Discard,
  /** Undefined where the file is not among those with changes, which were compared until `to`. */
  file: SeenFile | undefined,
  to: string,
): Place | null => {
  if (file === undefined) return state === "returned" && to !== seen ? null : "file";
  const isSeen = file.span.to === seen;
  if (state === "returned" && !isSeen) return null;
  if (state === "discarding" || (state === "discarded" && isSeen)) {
    return lines !== null ? "underway" : onlyNew ? "sinceReview" : "file";
  }
  if (onlyNew && file.review === "reviewed") return "sinceReview";
  return lines !== null && file.onlyNew === onlyNew ? "lines" : null;
};

/** What is seen of `discards`, which are all of one file. The last one says what stands in the place of the file. */
export const seenDiscards = (
  discards: ReadonlyArray<Discard>,
  file: SeenFile | undefined,
  to: string,
): FileDiscards & { readonly file: Discard | null } => {
  const at = (place: Place) => discards.filter((discard) => placeOf(discard, file, to) === place);
  return {
    file: at("file").at(-1) ?? null,
    sinceReview: at("sinceReview").at(-1) ?? null,
    lines: at("lines"),
    underway: at("underway").flatMap(({ lines }) => (lines === null ? [] : [lines])),
  };
};

/** Whether the file has other changes than those that were thrown away, or has them again, so nothing is to be told. */
export const isOver = (discard: Discard, file: SeenFile | undefined, to: string): boolean =>
  (discard.lines === null || discard.state === "returned") && placeOf(discard, file, to) === null;

/** The old line that one of the `lines` is told of after. */
export const lastLineBefore = ({ from }: GitLineChange): number => from.start + from.count - 1;

/** What to ask for to have them all again, those that went at once together. */
export const undoRequests = (
  discards: ReadonlyArray<Discard>,
): ReadonlyArray<{
  readonly ids: ReadonlyArray<number>;
  readonly span: GitSpan;
  readonly files: ReadonlyArray<GitFileToPutBack> | null;
}> => {
  const requests = new Map<string, { readonly span: GitSpan; readonly of: Array<Discard> }>();
  for (const discard of discards) {
    if (discard.undo === null) continue;
    const key = `${discard.undo.from}..${discard.undo.to}`;
    const request = requests.get(key) ?? { span: discard.undo, of: [] };
    requests.set(key, request);
    request.of.push(discard);
  }
  return Array.from(requests.values(), ({ span, of }) => ({
    ids: of.map(({ id }) => id),
    span,
    // There may have been more files than were listed.
    files: of.every(({ withAll }) => withAll) ? null : of.map(filePutBack),
  }));
};

/** The whole file, as it is to be again. */
export const filePutBack = ({ path, origPath }: Discard): GitFileToPutBack => ({ path, origPath, lines: null });
