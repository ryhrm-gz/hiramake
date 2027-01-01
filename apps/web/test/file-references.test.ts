import { expect, test } from "bun:test";
import { filesNamedIn, findReference, mayNameFiles } from "../src/components/files/lib/fileReferences";

const root = "/Users/me/repo";
const files = [
  "README.md",
  "Makefile",
  "docs/guide.md",
  "docs/README.md",
  "src/git/Git.ts",
  "src/lib/panes.ts",
  "test/panes.ts",
];
const worktree = { root, files };
const found = (text: string, directory?: string) => {
  const hit = findReference(text, worktree, directory);
  return hit === null ? null : [hit.file, hit.lines === null ? null : [hit.lines.from, hit.lines.to]];
};

test("findReference finds a file by its path, by the end of it, and by its whole path on the disk", () => {
  expect(found("src/git/Git.ts")).toEqual(["src/git/Git.ts", null]);
  expect(found("./src/git/Git.ts")).toEqual(["src/git/Git.ts", null]);
  expect(found("Git.ts")).toEqual(["src/git/Git.ts", null]);
  expect(found("git/Git.ts")).toEqual(["src/git/Git.ts", null]);
  expect(found(`${root}/src/git/Git.ts`)).toEqual(["src/git/Git.ts", null]);
  expect(found("Makefile")).toEqual(["Makefile", null]);
});

test("findReference reads the lines after a path", () => {
  expect(found("Git.ts:15")).toEqual(["src/git/Git.ts", [15, 15]]);
  expect(found("Git.ts:15-18")).toEqual(["src/git/Git.ts", [15, 18]]);
  expect(found("Git.ts:15:3")).toEqual(["src/git/Git.ts", [15, 15]]);
  expect(found("src/git/Git.ts#L15-L18")).toEqual(["src/git/Git.ts", [15, 18]]);
  expect(found("Git.ts:18-15")).toEqual(["src/git/Git.ts", [18, 18]]);
});

test("findReference leaves what is no file, or could be several, or is elsewhere", () => {
  for (const text of ["panes.ts", "git", "src/git/", "Gone.ts", "/etc/README.md", "../README.md", "it.ts", ""]) {
    expect(found(text)).toBeNull();
  }
  expect(found("lib/panes.ts")).toEqual(["src/lib/panes.ts", null]);
});

test("a relative path starts at the folder of the file that has it, before the top", () => {
  expect(found("README.md", "docs")).toEqual(["docs/README.md", null]);
  expect(found("../README.md", "docs")).toEqual(["README.md", null]);
  expect(found("src/git/Git.ts", "docs")).toEqual(["src/git/Git.ts", null]);
});

test("filesNamedIn finds the files in the code and links of a text, once each", () => {
  const text = "`Git.ts:3` と [案内](docs/guide.md)、もう一度 `Git.ts:3`。`bun test` は別、README.md は素の文。";
  expect(filesNamedIn(text, worktree)).toEqual([
    { text: "Git.ts:3", file: "src/git/Git.ts", lines: { from: 3, to: 3 } },
    { text: "docs/guide.md", file: "docs/guide.md", lines: null },
  ]);
  expect(mayNameFiles("ただの文")).toBe(false);
  expect(mayNameFiles(text)).toBe(true);
});

test("filesNamedIn finds files named in HTML anchor href attributes, while mayNameFiles ignores raw HTML", () => {
  const html =
    '<p align="center"> English | <a href="docs/guide.md">Guide</a> | <a href=README.md>Root</a> | <a href="https://example.com">Web</a> </p>';
  expect(mayNameFiles(html)).toBe(false);
  expect(filesNamedIn(html, worktree)).toEqual([
    { text: "docs/guide.md", file: "docs/guide.md", lines: null },
    { text: "README.md", file: "README.md", lines: null },
  ]);

  const spacedWorktree = { root, files: ["docs/my guide.md"] };
  expect(filesNamedIn('<a href="docs/my guide.md">Spaced</a>', spacedWorktree)).toEqual([
    { text: "docs/my guide.md", file: "docs/my guide.md", lines: null },
  ]);
});
