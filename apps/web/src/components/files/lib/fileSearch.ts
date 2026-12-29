import { splitPath } from "./fileTree";

/** A file that a search found. `hits` are the places in its path of the characters that were typed. */
export interface FoundFile {
  readonly path: string;
  readonly hits: ReadonlyArray<number>;
}

const MAX_FOUND = 200;

/** Characters in a row, and those that a word starts with, are more likely what the user means by them. */
const FOLLOWS = 3;
const STARTS_WORD = 4;

const isLetterOrDigit = (char: string | undefined): boolean => char !== undefined && /[\p{L}\p{N}]/u.test(char);

/** Whether a word starts at `index`: after a sign, or with a capital in the middle of a name. */
const startsWord = (text: string, index: number): boolean => {
  const before = text[index - 1];
  const char = text[index]!;
  if (!isLetterOrDigit(before)) return isLetterOrDigit(char);
  return char !== char.toLowerCase() && before === before!.toLowerCase();
};

const isSubsequence = (query: string, text: string): boolean => {
  let at = 0;
  for (const char of query.split("")) {
    at = text.indexOf(char, at) + 1;
    if (at === 0) return false;
  }
  return true;
};

/** The best places for the letters of `query` in `text`, which has them in this order, and how good they are. */
const alignLetters = (query: string, text: string) => {
  const lower = text.toLowerCase();
  const worth = Array.from(text, (_, index) => (startsWord(text, index) ? STARTS_WORD : 0));
  /** The score of each letter at each place, with the place of the letter before it. */
  const rows: Array<ReadonlyArray<{ readonly score: number; readonly from: number }>> = [];
  for (const char of query.split("")) {
    const before = rows.at(-1);
    let best = { score: before === undefined ? 0 : -Infinity, from: -1 };
    rows.push(
      worth.map((start, index) => {
        const last = before?.[index - 1]?.score ?? -Infinity;
        if (last > best.score) best = { score: last, from: index - 1 };
        if (lower[index] !== char) return { score: -Infinity, from: -1 };
        return last + FOLLOWS > best.score
          ? { score: last + FOLLOWS + start, from: index - 1 }
          : { score: best.score + start, from: best.from };
      }),
    );
  }
  const ends = rows.at(-1)!;
  let at = ends.reduce((best, { score }, index) => (score > ends[best]!.score ? index : best), 0);
  const { score } = ends[at]!;
  const places: Array<number> = [];
  for (const row of rows.toReversed()) {
    places.unshift(at);
    at = row[at]!.from;
  }
  return { score, places };
};

/** How a file matches: the lower the `tier` the better, and in the same one the higher the `score`. */
interface Match {
  readonly tier: number;
  readonly score: number;
  readonly from: number;
  /** Null where the characters are all in a row. */
  readonly places: ReadonlyArray<number> | null;
}

const inARow = (tier: number, from: number): Match => ({ tier, score: 0, from, places: null });

const matchOf = (path: string, query: string): Match | null => {
  const lower = path.toLowerCase();
  const { name } = splitPath(path);
  const start = path.length - name.length;
  const isPath = query.includes("/");
  if (!isPath) {
    const at = lower.indexOf(query, start) - start;
    if (at === 0) return inARow(name.length === query.length || name[query.length] === "." ? 0 : 1, start);
    if (at > 0) return inARow(2, start + at);
  }
  const at = lower.lastIndexOf(query);
  if (at >= 0) return inARow(isPath && at === 0 ? 0 : 3, at);
  const [tier, from] = isSubsequence(query, lower.slice(start)) ? [4, start] : [5, 0];
  if (tier === 5 && !isSubsequence(query, lower)) return null;
  const { score, places } = alignLetters(query, path.slice(from));
  return { tier, score, from, places };
};

const compareText = (a: string, b: string): number => (a < b ? -1 : a > b ? 1 : 0);

/**
 * The files that match what the user typed, best first: by their name, then by their path, then by its letters in this
 * order (`gts` finds `Git.ts`). Blanks don't count.
 */
export const searchFiles = (files: ReadonlyArray<string>, typed: string): ReadonlyArray<FoundFile> => {
  const query = typed.replace(/\s+/g, "").replace(/^\.\//, "").toLowerCase();
  if (query === "") return [];
  return files
    .flatMap((path) => {
      const match = matchOf(path, query);
      return match === null ? [] : [{ path, match, nameLength: splitPath(path).name.length }];
    })
    .sort(
      (a, b) =>
        a.match.tier - b.match.tier ||
        b.match.score - a.match.score ||
        a.nameLength - b.nameLength ||
        a.path.length - b.path.length ||
        compareText(a.path, b.path),
    )
    .slice(0, MAX_FOUND)
    .map(({ path, match: { from, places } }) => ({
      path,
      hits: places === null ? Array.from(query, (_, index) => from + index) : places.map((place) => from + place),
    }));
};
