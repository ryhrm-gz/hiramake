import { expect, test } from "bun:test";
import { searchFiles } from "../src/components/files/lib/fileSearch";
import { cursorIndex, filesRows, shownFolder } from "../src/components/files/lib/filesRows";

const files = [
  "apps/server/src/git/Git.ts",
  "apps/server/src/git/GitService.ts",
  "apps/web/src/components/git/GitDiffPanel.ts",
  "apps/web/src/components/icon/svg/git-branch.svg",
  "apps/web/src/index.ts",
  "docs/digital/notes.md",
  "README.md",
];
const found = (typed: string) => searchFiles(files, typed).map(({ path }) => path);
/** The path with what was found of it in capitals between brackets. */
const marked = (typed: string) =>
  searchFiles(files, typed).map(({ path, hits }) => hits.map((index) => path[index]).join(""));

test("searchFiles finds a file by a part of its name, or by some of its letters, the closest first", () => {
  expect(found("Git.ts")[0]).toBe("apps/server/src/git/Git.ts");
  expect(found("gts")[0]).toBe("apps/server/src/git/Git.ts");
  expect(found("gdp")).toEqual(["apps/web/src/components/git/GitDiffPanel.ts"]);
  expect(found("server/git")[0]).toBe("apps/server/src/git/Git.ts");
  expect(found("readme")).toEqual(["README.md"]);
  // A name goes before the folder that all are in
  expect(searchFiles(["apps/x.ts", "apps/web/src/App.ts"], "app").map(({ path }) => path)[0]).toBe(
    "apps/web/src/App.ts",
  );
  expect(found("zzz")).toEqual([]);
});

test("searchFiles tells where in the path it found what was typed", () => {
  for (const typed of ["Git.ts", "gts", "gdp", "readme"]) {
    for (const hit of marked(typed)) expect(hit.toLowerCase()).toBe(typed.toLowerCase());
  }
});

test("filesRows has one folder at a time, and with a filter the files of all", () => {
  const labels = (folder: string, filter = "") =>
    filesRows(files, folder, filter).map((row) => (row._tag === "Folder" ? `${row.label}/` : row.path));
  expect(labels("")).toEqual(["apps/", "docs / digital/", "README.md"]);
  expect(labels("apps")).toEqual(["server / src / git/", "web / src/"]);
  expect(labels("apps/server/src/git")).toEqual(["apps/server/src/git/Git.ts", "apps/server/src/git/GitService.ts"]);
  expect(labels("apps", "readme")).toEqual(["README.md"]);
  // A folder that is gone gives way to the last one on the way to it
  expect(shownFolder(files, "apps/web/gone/deep")).toBe("apps/web");
});

test("the user is at the folder they came out of, whatever row that is in, and at the first file that is found", () => {
  const top = filesRows(files, "", "");
  expect(cursorIndex(top, null, "")).toBe(-1);
  expect(cursorIndex(top, "README.md", "")).toBe(2);
  expect(cursorIndex(top, "docs/digital", "")).toBe(1);
  expect(cursorIndex(top, "docs", "")).toBe(1);
  expect(cursorIndex(top, "apps/web/src", "")).toBe(0);
  const matches = filesRows(files, "", "git");
  expect(cursorIndex(matches, null, "git")).toBe(0);
  expect(cursorIndex(matches, matches[1]!.path, "git")).toBe(1);
});
