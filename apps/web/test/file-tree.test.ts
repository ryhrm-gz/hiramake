import { expect, test } from "bun:test";
import { buildTree, folderAt, splitPath, treeRows } from "../src/components/files/lib/fileTree";

const rowsIn = (files: ReadonlyArray<string>, folder = "") =>
  treeRows(
    folderAt(
      buildTree(files, (file) => file),
      folder,
    ),
  ).map((row) => (row._tag === "Folder" ? `${row.label}/` : row.name));

test("treeRows puts folders before files, sorted by name", () => {
  const files = ["b.ts", "src/z.ts", "src/file10.ts", "src/file2.ts", "A.ts", "src/lib/x.ts"];
  expect(rowsIn(files)).toEqual(["src/", "A.ts", "b.ts"]);
  expect(rowsIn(files, "src")).toEqual(["lib/", "file2.ts", "file10.ts", "z.ts"]);
});

test("treeRows joins folders that hold nothing but one folder, under the innermost one's path", () => {
  const files = ["apps/desktop/src/App.ts", "apps/desktop/src/lib/tabs.ts"];
  expect(rowsIn(files)).toEqual(["apps / desktop / src/"]);
  expect(rowsIn(files, "apps/desktop/src")).toEqual(["lib/", "App.ts"]);
});

test("buildTree takes a path with a slash at its end for a folder, also where others are in it", () => {
  const paths = ["src/a.ts", "dist/", "logs/", "logs/today.log"];
  expect(rowsIn(paths)).toEqual(["dist/", "logs/", "src/"]);
  expect(rowsIn(paths, "dist")).toEqual([]);
  expect(rowsIn(paths, "logs")).toEqual(["today.log"]);
});

test("splitPath parts a path", () => {
  expect(splitPath("a/b/c.ts")).toEqual({ name: "c.ts", directory: "a/b" });
  expect(splitPath("c.ts")).toEqual({ name: "c.ts", directory: "" });
});
