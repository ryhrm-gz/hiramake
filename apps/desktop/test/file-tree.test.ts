import { expect, test } from "bun:test";
import { buildTree, splitPath, togglePath, treeRows } from "../src/renderer/components/files/lib/fileTree";

const rowsOf = (files: ReadonlyArray<string>, open: ReadonlyArray<string>) =>
  treeRows(
    buildTree(files, (file) => file),
    (path) => open.includes(path),
  ).map(
    (row) => `${"  ".repeat(row.depth)}${row._tag === "Folder" ? `${row.open ? "v" : ">"} ${row.label}` : row.name}`,
  );

test("treeRows puts folders before files, sorted by name, and shows only what is in open folders", () => {
  const files = ["b.ts", "src/z.ts", "src/file10.ts", "src/file2.ts", "A.ts", "src/lib/x.ts"];
  expect(rowsOf(files, [])).toEqual(["> src", "A.ts", "b.ts"]);
  expect(rowsOf(files, ["src"])).toEqual(["v src", "  > lib", "  file2.ts", "  file10.ts", "  z.ts", "A.ts", "b.ts"]);
});

test("treeRows joins folders that hold nothing but one folder, under the innermost one's path", () => {
  const files = ["apps/desktop/src/App.ts", "apps/desktop/src/lib/tabs.ts"];
  expect(rowsOf(files, [])).toEqual(["> apps / desktop / src"]);
  expect(rowsOf(files, ["apps/desktop/src"])).toEqual(["v apps / desktop / src", "  > lib", "  App.ts"]);
});

test("togglePath adds and removes, and splitPath parts a path", () => {
  expect(togglePath(["a"], "b")).toEqual(["a", "b"]);
  expect(togglePath(["a", "b"], "a")).toEqual(["b"]);
  expect(splitPath("a/b/c.ts")).toEqual({ name: "c.ts", directory: "a/b" });
  expect(splitPath("c.ts")).toEqual({ name: "c.ts", directory: "" });
});
