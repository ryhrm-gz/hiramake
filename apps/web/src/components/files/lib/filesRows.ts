import { searchFiles } from "./fileSearch";
import { buildTree, folderAt, isFiltered, treeRows } from "./fileTree";

/** A row of the list of files: a folder to go into, or a file to open. */
export type FilesRow =
  | {
      readonly _tag: "Folder";
      readonly path: string;
      /** Its name; folders that hold nothing but one folder share a row (`apps / desktop`). */
      readonly label: string;
    }
  | {
      readonly _tag: "File";
      readonly path: string;
      /** The places in the path of what was searched for; null in the folder the file is in. */
      readonly hits: ReadonlyArray<number> | null;
    };

const treeOf = (files: ReadonlyArray<string>) => buildTree(files, (file) => file);

// Going into a folder draws again, but the files are still the same list.
const trees = new WeakMap<ReadonlyArray<string>, ReturnType<typeof treeOf>>();
const cachedTreeOf = (files: ReadonlyArray<string>) => {
  let tree = trees.get(files);
  if (tree === undefined) trees.set(files, (tree = treeOf(files)));
  return tree;
};

/** What the folder has in it, or with a filter the files of the whole worktree that match, best first. */
export const filesRows = (files: ReadonlyArray<string>, folder: string, filter: string): ReadonlyArray<FilesRow> =>
  isFiltered(filter)
    ? searchFiles(files, filter).map(({ path, hits }) => ({ _tag: "File", path, hits }))
    : treeRows(folderAt(cachedTreeOf(files), folder), () => false).map((row) =>
        row._tag === "Folder"
          ? { _tag: "Folder", path: row.path, label: row.label }
          : { _tag: "File", path: row.path, hits: null },
      );

/** The folder that is shown for `folder`, which may be gone. */
export const shownFolder = (files: ReadonlyArray<string>, folder: string): string =>
  folderAt(cachedTreeOf(files), folder).path;

/** Where the user is among the rows, or -1. What a search finds is best first, so they begin at the first of that. */
export const cursorIndex = (rows: ReadonlyArray<FilesRow>, cursor: string | null, filter: string): number => {
  const index = cursor === null ? -1 : rows.findIndex(({ path }) => path === cursor);
  if (index >= 0) return index;
  if (isFiltered(filter)) return rows.length > 0 ? 0 : -1;
  // The user may have been in a folder further down, or in one that shares its row with the only folder in it.
  return cursor === null
    ? -1
    : rows.findIndex(({ path }) => cursor.startsWith(`${path}/`) || path.startsWith(`${cursor}/`));
};
