import type { TreeEntry } from "./Git";

/** A file that the user has looked through: what they saw it change from and to. None where there was no such file. */
export interface Reviewed {
  readonly before: TreeEntry | undefined;
  readonly seen: TreeEntry | undefined;
}

const FOLDER = "040000 ";

/**
 * The files of a tree that keeps what was looked through, each as it was then: those below `before/` as they were
 * compared from, and those below `seen/` as they were compared to.
 */
export const recordOf = (reviewed: ReadonlyMap<string, Reviewed>): ReadonlyMap<string, TreeEntry> =>
  new Map(
    Array.from(reviewed).flatMap(([file, { before, seen }]) => [
      ...(before === undefined ? [] : [[`before/${file}`, before] as const]),
      ...(seen === undefined ? [] : [[`seen/${file}`, seen] as const]),
    ]),
  );

/** What such a tree keeps, and the tree of the files as they were seen, by the files and folders in it. */
export const readRecord = (entries: ReadonlyMap<string, TreeEntry>) => {
  const reviewed = new Map<string, Reviewed>();
  for (const [path, entry] of entries) {
    const slash = path.indexOf("/");
    if (slash === -1 || entry.startsWith(FOLDER)) continue;
    const file = path.slice(slash + 1);
    const { before, seen } = reviewed.get(file) ?? { before: undefined, seen: undefined };
    reviewed.set(file, path.startsWith("seen/") ? { before, seen: entry } : { before: entry, seen });
  }
  return { reviewed: reviewed as ReadonlyMap<string, Reviewed>, seen: entries.get("seen")?.slice(FOLDER.length) };
};

/**
 * Those that still count, now that files are compared from what `before` has of them. A file that is another there was
 * committed or came with the base branch, and what the user saw of it is no longer what it changes.
 */
export const stillReviewed = (
  reviewed: ReadonlyMap<string, Reviewed>,
  before: ReadonlyMap<string, TreeEntry>,
): ReadonlyMap<string, Reviewed> =>
  new Map(Array.from(reviewed).filter(([file, review]) => review.before === before.get(file)));

/** `reviewed` with `file`, or without it. A file that was seen where the other has a folder can't be kept beside it. */
export const withReview = (
  reviewed: ReadonlyMap<string, Reviewed>,
  file: string,
  review: Reviewed | undefined,
): ReadonlyMap<string, Reviewed> => {
  const isInTheWay = (other: string) => other.startsWith(`${file}/`) || file.startsWith(`${other}/`);
  const others = Array.from(reviewed).filter(
    ([other, { seen }]) => other !== file && !(review?.seen !== undefined && seen !== undefined && isInTheWay(other)),
  );
  return new Map(review === undefined ? others : [...others, [file, review]]);
};
