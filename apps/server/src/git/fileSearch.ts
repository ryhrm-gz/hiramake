import type { FileEntry } from "@hiramake/protocol";

const MAX_FILE_RESULTS = 50;

/** The files and, in front of what they hold, the folders they are in. A path with a slash at its end is a folder's. */
export const withDirectories = (files: ReadonlyArray<string>): ReadonlyArray<FileEntry> => {
  const directories = new Set<string>();
  const entries: Array<FileEntry> = [];
  for (const file of files) {
    for (let slash = file.indexOf("/"); slash >= 0; slash = file.indexOf("/", slash + 1)) {
      const directory = file.slice(0, slash);
      if (directories.has(directory)) continue;
      directories.add(directory);
      entries.push({ path: directory, kind: "directory" });
    }
    if (!file.endsWith("/")) entries.push({ path: file, kind: "file" });
  }
  return entries;
};

const isSubsequence = (query: string, text: string): boolean => {
  let at = 0;
  for (const ch of query) {
    at = text.indexOf(ch, at);
    if (at < 0) return false;
    at += ch.length;
  }
  return true;
};

/** How well `entry` matches, 0 the best, or null when it doesn't. `query` is in lower case. */
const rank = (entry: FileEntry, query: string): number | null => {
  const path = entry.kind === "directory" ? `${entry.path.toLowerCase()}/` : entry.path.toLowerCase();
  if (query.includes("/")) {
    if (path.startsWith(query)) return 0;
    return path.includes(query) ? 3 : isSubsequence(query, path) ? 4 : null;
  }
  const name = entry.path.slice(entry.path.lastIndexOf("/") + 1).toLowerCase();
  if (name === query || name.startsWith(`${query}.`)) return 0;
  if (name.startsWith(query)) return 1;
  if (name.includes(query)) return 2;
  if (path.includes(query)) return 3;
  return isSubsequence(query, path) ? 4 : null;
};

const depthOf = (path: string): number => path.split("/").length;

const compareText = (a: string, b: string): number => (a < b ? -1 : a > b ? 1 : 0);

/**
 * The entries that match `rawQuery`, best first: by name, then by path, then by its letters in
 * order. An empty query lists the top of the tree, folders first.
 */
export const searchEntries = (entries: ReadonlyArray<FileEntry>, rawQuery: string): ReadonlyArray<FileEntry> => {
  const query = rawQuery.replace(/^\.\//, "").toLowerCase();
  if (query === "") {
    return entries
      .map((entry) => ({ entry, depth: depthOf(entry.path) }))
      .sort(
        (a, b) =>
          a.depth - b.depth || compareText(a.entry.kind, b.entry.kind) || compareText(a.entry.path, b.entry.path),
      )
      .slice(0, MAX_FILE_RESULTS)
      .map(({ entry }) => entry);
  }
  return entries
    .flatMap((entry) => {
      const score = rank(entry, query);
      return score === null ? [] : [{ entry, score }];
    })
    .sort(
      (a, b) =>
        a.score - b.score || a.entry.path.length - b.entry.path.length || compareText(a.entry.path, b.entry.path),
    )
    .slice(0, MAX_FILE_RESULTS)
    .map(({ entry }) => entry);
};
