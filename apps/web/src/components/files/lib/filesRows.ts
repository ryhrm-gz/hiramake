import type { FileEntry, FileList } from "@hiramake/protocol";
import { searchFiles } from "./fileSearch";
import { buildTree, folderAt, isFiltered, treeRows } from "./fileTree";

/** A row of the list of files: a folder to go into, or a file to open. */
export type FilesRow =
  | {
      readonly _tag: "Folder";
      readonly path: string;
      /** Its name; folders that hold nothing but one folder share a row (`apps / desktop`). */
      readonly label: string;
      /** Git leaves it out. */
      readonly outside: boolean;
    }
  | {
      readonly _tag: "File";
      readonly path: string;
      /** The places in the path of what was searched for; null in the folder the file is in. */
      readonly hits: ReadonlyArray<number> | null;
      /** Git leaves it out. */
      readonly outside: boolean;
    };

const treeOf = (paths: ReadonlyArray<string>) => buildTree(paths, (path) => path);

// Going into a folder draws again, but the files are still the same list.
const indexes = new WeakMap<FileList, { tree: ReturnType<typeof treeOf>; outside: ReadonlySet<string> }>();
const indexOf = (list: FileList) => {
  let index = indexes.get(list);
  if (index === undefined) {
    index = { tree: treeOf([...list.files, ...list.outside]), outside: new Set(list.outside) };
    indexes.set(list, index);
  }
  return index;
};

/** What is right in `folder` of the tree. `isOutside` is asked by path, a folder's with a slash at its end. */
const rowsIn = (
  tree: ReturnType<typeof treeOf>,
  folder: string,
  isOutside: (path: string) => boolean,
): ReadonlyArray<FilesRow> =>
  treeRows(folderAt(tree, folder)).map((row) =>
    row._tag === "Folder"
      ? { _tag: "Folder", path: row.path, label: row.label, outside: isOutside(`${row.path}/`) }
      : { _tag: "File", path: row.path, hits: null, outside: isOutside(row.path) },
  );

/** Whether git leaves the folder out, or one that it is in. What it has in it is then not in the list. */
export const isOutside = ({ outside }: FileList, folder: string): boolean =>
  outside.some((path) => path.endsWith("/") && `${folder}/`.startsWith(path));

/** What the folder has in it, or with a filter the files of the whole worktree that match, best first. */
export const filesRows = (list: FileList, folder: string, filter: string): ReadonlyArray<FilesRow> => {
  if (isFiltered(filter)) {
    return searchFiles(list.files, filter).map(({ path, hits }) => ({ _tag: "File", path, hits, outside: false }));
  }
  const { tree, outside } = indexOf(list);
  return rowsIn(tree, folder, (path) => outside.has(path));
};

// The arrow keys draw again, but the entries are still the same.
const entryTrees = new WeakMap<ReadonlyArray<FileEntry>, ReturnType<typeof treeOf>>();

/** The same of a folder outside git, which has these `entries`. */
export const outsideRows = (entries: ReadonlyArray<FileEntry>, folder: string): ReadonlyArray<FilesRow> => {
  let tree = entryTrees.get(entries);
  if (tree === undefined) {
    tree = treeOf(entries.map(({ path, kind }) => (kind === "directory" ? `${path}/` : path)));
    entryTrees.set(entries, tree);
  }
  return rowsIn(tree, folder, () => true);
};

/** The folder that is shown for `folder`, which may be gone. */
export const shownFolder = (list: FileList, folder: string): string =>
  isOutside(list, folder) ? folder : folderAt(indexOf(list).tree, folder).path;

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
