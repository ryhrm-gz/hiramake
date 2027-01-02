/** A folder of the tree. `path` is the whole path, without a slash at its end. */
export interface TreeFolder<A> {
  readonly path: string;
  readonly name: string;
  readonly folders: ReadonlyArray<TreeFolder<A>>;
  readonly files: ReadonlyArray<TreeFile<A>>;
}

interface TreeFile<A> {
  readonly path: string;
  readonly name: string;
  readonly item: A;
}

/** A line of the drawn tree. */
export type TreeRow<A> =
  | {
      readonly _tag: "Folder";
      readonly path: string;
      /** Its name; folders that hold nothing but one folder share a row (`apps / desktop`). */
      readonly label: string;
    }
  | { readonly _tag: "File"; readonly path: string; readonly name: string; readonly item: A };

interface MutableFolder<A> {
  readonly path: string;
  readonly name: string;
  readonly folders: Map<string, MutableFolder<A>>;
  readonly files: Array<TreeFile<A>>;
}

const collator = new Intl.Collator("en", { numeric: true, sensitivity: "base" });
const byName = (a: { readonly name: string }, b: { readonly name: string }) => collator.compare(a.name, b.name);

/** The folders and files `items` are in, each level sorted by name. A path with a slash at its end is a folder's. */
export const buildTree = <A>(items: ReadonlyArray<A>, pathOf: (item: A) => string): TreeFolder<A> => {
  const root: MutableFolder<A> = { path: "", name: "", folders: new Map(), files: [] };
  for (const item of items) {
    const path = pathOf(item);
    let folder = root;
    let start = 0;
    for (let slash = path.indexOf("/"); slash >= 0; slash = path.indexOf("/", start)) {
      const name = path.slice(start, slash);
      let next = folder.folders.get(name);
      if (next === undefined) {
        next = { path: path.slice(0, slash), name, folders: new Map(), files: [] };
        folder.folders.set(name, next);
      }
      folder = next;
      start = slash + 1;
    }
    if (start < path.length) folder.files.push({ path, name: path.slice(start), item });
  }
  const finish = (folder: MutableFolder<A>): TreeFolder<A> => ({
    path: folder.path,
    name: folder.name,
    folders: [...folder.folders.values()].sort(byName).map(finish),
    files: folder.files.sort(byName),
  });
  return finish(root);
};

/** The folder at `path`, or the last one on the way to it that is there. */
export const folderAt = <A>(root: TreeFolder<A>, path: string): TreeFolder<A> => {
  let folder = root;
  for (const name of path === "" ? [] : path.split("/")) {
    const next = folder.folders.find((child) => child.name === name);
    if (next === undefined) return folder;
    folder = next;
  }
  return folder;
};

/** The rows to draw of what is right in the folder: folders before files. */
export const treeRows = <A>(folder: TreeFolder<A>): ReadonlyArray<TreeRow<A>> => [
  ...folder.folders.map((child) => {
    let last = child;
    const names = [child.name];
    while (last.files.length === 0 && last.folders.length === 1) {
      last = last.folders[0]!;
      names.push(last.name);
    }
    return { _tag: "Folder" as const, path: last.path, label: names.join(" / ") };
  }),
  ...folder.files.map((file) => ({ _tag: "File" as const, ...file })),
];

/** Whether what is typed in a tree's filter leaves anything out. */
export const isFiltered = (filter: string): boolean => filter.trim() !== "";

/** A path's last part, and the folder it is in ("" at the top). */
export const splitPath = (path: string): { readonly name: string; readonly directory: string } => {
  const slash = path.lastIndexOf("/");
  return { name: path.slice(slash + 1), directory: slash < 0 ? "" : path.slice(0, slash) };
};
