import { expect, test } from "bun:test";
import { parseFileMentions } from "@hiramake/protocol";
import { searchEntries, withDirectories } from "../src/git/fileSearch";

const entries = withDirectories([
  "README.md",
  "apps/server/src/Git.ts",
  "apps/server/src/GitService.ts",
  "apps/server/test/git.test.ts",
  "apps/web/src/legit.ts",
  "github/actions.yml",
]);
const search = (query: string) => searchEntries(entries, query).map((entry) => entry.path);

test("withDirectories lists each folder once, before what it holds", () => {
  expect(withDirectories(["a/b/c.ts", "a/d.ts"])).toEqual([
    { path: "a", kind: "directory" },
    { path: "a/b", kind: "directory" },
    { path: "a/b/c.ts", kind: "file" },
    { path: "a/d.ts", kind: "file" },
  ]);
});

test("withDirectories has a path with a slash at its end, such as another repository's, once and as a folder", () => {
  expect(withDirectories(["lib/nested/", "a.ts"])).toEqual([
    { path: "lib", kind: "directory" },
    { path: "lib/nested", kind: "directory" },
    { path: "a.ts", kind: "file" },
  ]);
});

test("searchEntries ranks by name, then path, then letters in order", () => {
  expect(search("git")).toEqual([
    "apps/server/src/Git.ts",
    "apps/server/test/git.test.ts",
    "github",
    "apps/server/src/GitService.ts",
    "apps/web/src/legit.ts",
    "github/actions.yml",
  ]);
  expect(search("gts")).toContain("apps/server/src/Git.ts");
  expect(search("zzz")).toEqual([]);
});

test("searchEntries matches a typed path from its start first, and a trailing slash opens a folder", () => {
  expect(search("apps/server/")).toEqual([
    "apps/server",
    "apps/server/src",
    "apps/server/test",
    "apps/server/src/Git.ts",
    "apps/server/test/git.test.ts",
    "apps/server/src/GitService.ts",
  ]);
  expect(search("./github/")[0]).toBe("github");
});

test("searchEntries lists the top of the tree, folders first, without a query", () => {
  expect(search("").slice(0, 4)).toEqual(["apps", "github", "README.md", "apps/server"]);
});

test("parseFileMentions reads the paths after an @, quoted ones too", () => {
  const paths = ["src/a.ts", "docs/design notes.md", "src/", "日本語.md"];
  expect(parseFileMentions('@src/a.ts @"docs/design notes.md" @src/ @日本語.md')).toEqual(paths);
  expect(parseFileMentions("me@example.com と @a.ts\n@a.ts")).toEqual(["a.ts"]);
  expect(parseFileMentions("no mention")).toEqual([]);
});
