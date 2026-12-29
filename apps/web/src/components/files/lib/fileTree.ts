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
      readonly depth: number;
      readonly open: boolean;
    }
  | { readonly _tag: "File"; readonly path: string; readonly name: string; readonly depth: number; readonly item: A };

interface MutableFolder<A> {
  readonly path: string;
  readonly name: string;
  readonly folders: Map<string, MutableFolder<A>>;
  readonly files: Array<TreeFile<A>>;
}

const collator = new Intl.Collator("en", { numeric: true, sensitivity: "base" });
const byName = (a: { readonly name: string }, b: { readonly name: string }) => collator.compare(a.name, b.name);

/** The folders and files `items` are in, each level sorted by name. */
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
    folder.files.push({ path, name: path.slice(start), item });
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

/** The rows to draw: folders before files, and only what is in open folders. */
export const treeRows = <A>(root: TreeFolder<A>, isOpen: (path: string) => boolean): ReadonlyArray<TreeRow<A>> => {
  const rows: Array<TreeRow<A>> = [];
  const visit = (folder: TreeFolder<A>, depth: number): void => {
    for (const child of folder.folders) {
      let last = child;
      const names = [child.name];
      while (last.files.length === 0 && last.folders.length === 1) {
        last = last.folders[0]!;
        names.push(last.name);
      }
      const open = isOpen(last.path);
      rows.push({ _tag: "Folder", path: last.path, label: names.join(" / "), depth, open });
      if (open) visit(last, depth + 1);
    }
    for (const file of folder.files) rows.push({ _tag: "File", ...file, depth });
  };
  visit(root, 0);
  return rows;
};

/** Whether what is typed in a tree's filter leaves anything out. */
export const isFiltered = (filter: string): boolean => filter.trim() !== "";

/** Adds `path` to the list, or takes it out. */
export const togglePath = (paths: ReadonlyArray<string>, path: string): ReadonlyArray<string> =>
  paths.includes(path) ? paths.filter((item) => item !== path) : [...paths, path];

/** A path's last part, and the folder it is in ("" at the top). */
export const splitPath = (path: string): { readonly name: string; readonly directory: string } => {
  const slash = path.lastIndexOf("/");
  return { name: path.slice(slash + 1), directory: slash < 0 ? "" : path.slice(0, slash) };
};
