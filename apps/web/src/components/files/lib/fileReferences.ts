import { Schema } from "effect";
import { splitPath } from "./fileTree";

/** Lines of a file, from the first to the last. */
export const LineRange = Schema.Struct({ from: Schema.Int, to: Schema.Int });
export type LineRange = typeof LineRange.Type;

/** What a message calls a file of the worktree, such as `Git.ts:15`, and what it means by that. */
export const FileReference = Schema.Struct({
  text: Schema.String,
  file: Schema.String,
  lines: Schema.NullOr(LineRange),
});
export type FileReference = typeof FileReference.Type;

/** The files of a worktree, to look up what a message calls one. */
interface FileIndex {
  readonly paths: ReadonlySet<string>;
  readonly byName: ReadonlyMap<string, ReadonlyArray<string>>;
}

const indexes = new WeakMap<ReadonlyArray<string>, FileIndex>();

const indexOf = (files: ReadonlyArray<string>): FileIndex => {
  let index = indexes.get(files);
  if (index === undefined) {
    index = { paths: new Set(files), byName: Map.groupBy(files, (file) => splitPath(file).name) };
    indexes.set(files, index);
  }
  return index;
};

/** The lines after a path: `:15`, `:15-18`, `:15:3` with a column, `#L15` or `#L15-L18`. */
const LINES = /(?::(\d+)(?:[-–](\d+)|:\d+)?|#L(\d+)(?:-L?(\d+))?)$/;

const splitReference = (text: string): { readonly path: string; readonly lines: LineRange | null } => {
  const match = LINES.exec(text);
  if (match === null) return { path: text, lines: null };
  const from = Number(match[1] ?? match[3]);
  const to = Number(match[2] ?? match[4] ?? from);
  return { path: text.slice(0, match.index), lines: from === 0 ? null : { from, to: Math.max(from, to) } };
};

/** `path` without the steps to it from `directory`, or null if it leads out of the worktree. */
const normalized = (path: string, directory: string): string | null => {
  const parts: Array<string> = [];
  for (const part of `${directory}/${path}`.split("/")) {
    if (part === "" || part === ".") continue;
    if (part !== "..") parts.push(part);
    else if (parts.pop() === undefined) return null;
  }
  return parts.join("/");
};

/** The one file that `path` can mean: with that whole path, or else the only one whose path ends so. */
const findFile = (
  path: string,
  { files, root }: Pick<Worktree, "files" | "root">,
  directory: string,
): string | null => {
  if (path === "" || path.endsWith("/")) return null;
  const { paths, byName } = indexOf(files);
  if (path.startsWith("/")) {
    const inside = path.startsWith(`${root}/`) ? path.slice(root.length + 1) : null;
    return inside !== null && paths.has(inside) ? inside : null;
  }
  for (const from of [directory, ""]) {
    const whole = normalized(path, from);
    if (whole !== null && paths.has(whole)) return whole;
  }
  const end = path.replace(/^\.\//, "");
  // A plain word is hardly the name of a file somewhere below.
  if (!/[./]/.test(end)) return null;
  const found = (byName.get(splitPath(end).name) ?? []).filter((file) => file === end || file.endsWith(`/${end}`));
  return found.length === 1 ? found[0]! : null;
};

interface Worktree {
  /** Its folder. */
  readonly root: string;
  readonly files: ReadonlyArray<string>;
}

/** The file that `text` names, if there is just one that it can mean. Relative paths start at `directory`, or at the top. */
export const findReference = (text: string, worktree: Worktree, directory = ""): FileReference | null => {
  const { path, lines } = splitReference(text);
  const file = findFile(path, worktree, directory);
  return file === null ? null : { text, file, lines };
};

/** What Markdown has as code in a line, what its links lead to, and HTML `<a href="…">` targets. */
const CANDIDATES = /`([^`\n]+)`|\]\(<?([^)\s>]+)>?|\bhref\s*=\s*(?:"([^"\n]+)"|'([^'\n]+)'|([^\s"'=<>`]+))/gi;

const decoded = (url: string): string => {
  try {
    return decodeURI(url);
  } catch {
    return url;
  }
};

/** The files that the Markdown `text` names in code and in links, once each. */
export const filesNamedIn = (text: string, worktree: Worktree, directory = ""): ReadonlyArray<FileReference> => {
  const named = new Map<string, FileReference>();
  for (const [, code, url, dblHref, sglHref, bareHref] of text.matchAll(CANDIDATES)) {
    const candidate = (code ?? url ?? dblHref ?? sglHref ?? bareHref)!.trim();
    if (named.has(candidate)) continue;
    const reference = findReference(code === undefined ? decoded(candidate) : candidate, worktree, directory);
    if (reference !== null) named.set(candidate, { ...reference, text: candidate });
  }
  return [...named.values()];
};

/** Whether a reply's Markdown `text` has anything that could name a file (replies do not parse raw HTML). */
export const mayNameFiles = (text: string): boolean => text.includes("`") || text.includes("](");
