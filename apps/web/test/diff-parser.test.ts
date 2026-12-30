import { expect, test } from "bun:test";
import { parseUnifiedDiff } from "../src/parsers/DiffParser";

test("parseUnifiedDiff handles empty patches", () => {
  expect(parseUnifiedDiff("")).toEqual({
    headers: [],
    hunks: [],
    isBinary: false,
  });
});

test("parseUnifiedDiff parses multi-hunk unified diffs with line numbers and no-newline markers", () => {
  const patch = [
    "diff --git a/src/app.ts b/src/app.ts",
    "index 1111111..2222222 100644",
    "--- a/src/app.ts",
    "+++ b/src/app.ts",
    "@@ -1,3 +1,4 @@ export function run() {",
    " const a = 1",
    "-const b = 2",
    "+const b = 20",
    "+const c = 3",
    " return a + b",
    "@@ -10 +11 @@ export function tail() {",
    "-  return 1",
    "+  return 2",
    "\\ No newline at end of file",
    "",
  ].join("\n");

  const parsed = parseUnifiedDiff(patch);
  expect(parsed.isBinary).toBe(false);
  expect(parsed.headers).toEqual([
    "diff --git a/src/app.ts b/src/app.ts",
    "index 1111111..2222222 100644",
    "--- a/src/app.ts",
    "+++ b/src/app.ts",
  ]);
  expect(parsed.hunks).toHaveLength(2);

  expect(parsed.hunks[0]).toEqual({
    header: "@@ -1,3 +1,4 @@ export function run() {",
    oldStart: 1,
    oldCount: 3,
    newStart: 1,
    newCount: 4,
    combined: false,
    lines: [
      { kind: "context", text: "const a = 1", oldLine: 1, newLine: 1 },
      { kind: "delete", text: "const b = 2", oldLine: 2, newLine: null },
      { kind: "add", text: "const b = 20", oldLine: null, newLine: 2 },
      { kind: "add", text: "const c = 3", oldLine: null, newLine: 3 },
      { kind: "context", text: "return a + b", oldLine: 3, newLine: 4 },
    ],
  });

  expect(parsed.hunks[1]).toEqual({
    header: "@@ -10 +11 @@ export function tail() {",
    oldStart: 10,
    oldCount: 1,
    newStart: 11,
    newCount: 1,
    combined: false,
    lines: [
      { kind: "delete", text: "  return 1", oldLine: 10, newLine: null },
      { kind: "add", text: "  return 2", oldLine: null, newLine: 11 },
      { kind: "meta", text: "\\ No newline at end of file", oldLine: null, newLine: null },
    ],
  });
});

test("parseUnifiedDiff preserves metadata-only diffs (pure rename or mode change) with 0 hunks", () => {
  const patch = [
    "diff --git a/old.ts b/new.ts",
    "similarity index 100%",
    "rename from old.ts",
    "rename to new.ts",
    "old mode 100644",
    "new mode 100755",
    "",
  ].join("\n");

  const parsed = parseUnifiedDiff(patch);
  expect(parsed.isBinary).toBe(false);
  expect(parsed.hunks).toEqual([]);
  expect(parsed.headers).toEqual([
    "diff --git a/old.ts b/new.ts",
    "similarity index 100%",
    "rename from old.ts",
    "rename to new.ts",
    "old mode 100644",
    "new mode 100755",
  ]);
});

test("parseUnifiedDiff detects binary diffs", () => {
  const binaryDiff = [
    "diff --git a/icon.png b/icon.png",
    "index 111..222 100644",
    "Binary files a/icon.png and b/icon.png differ",
    "",
  ].join("\n");
  expect(parseUnifiedDiff(binaryDiff).isBinary).toBe(true);

  const gitBinaryPatch = [
    "diff --git a/icon.png b/icon.png",
    "GIT binary patch",
    "literal 4",
    "LcmZQz0000100001",
    "",
  ].join("\n");
  expect(parseUnifiedDiff(gitBinaryPatch).isBinary).toBe(true);
});

test("parseUnifiedDiff parses combined merge-conflict hunks and normalizes CRLF", () => {
  const patch = [
    "diff --cc conflict.txt",
    "index aaa,bbb..ccc",
    "--- a/conflict.txt",
    "+++ b/conflict.txt",
    "@@@ -1,1 -1,1 +1,5 @@@",
    "++<<<<<<< HEAD",
    "+ main line",
    "++=======",
    " +branch line",
    "++>>>>>>> feat",
    "\\ No newline at end of file",
    "",
  ].join("\r\n");

  const parsed = parseUnifiedDiff(patch);
  expect(parsed.isBinary).toBe(false);
  expect(parsed.hunks).toHaveLength(1);
  expect(parsed.hunks[0]).toEqual({
    header: "@@@ -1,1 -1,1 +1,5 @@@",
    oldStart: null,
    oldCount: null,
    newStart: null,
    newCount: null,
    combined: true,
    lines: [
      { kind: "add", text: "++<<<<<<< HEAD", oldLine: null, newLine: null },
      { kind: "add", text: "+ main line", oldLine: null, newLine: null },
      { kind: "add", text: "++=======", oldLine: null, newLine: null },
      { kind: "add", text: " +branch line", oldLine: null, newLine: null },
      { kind: "add", text: "++>>>>>>> feat", oldLine: null, newLine: null },
      { kind: "meta", text: "\\ No newline at end of file", oldLine: null, newLine: null },
    ],
  });
});

test("parseUnifiedDiff finds the next file of a patch without git's own lines", () => {
  const file = (name: string) => [`--- a/${name}`, `+++ b/${name}`, "@@ -1 +1 @@", "-a", "+b"];
  const { headers, hunks } = parseUnifiedDiff([...file("x"), ...file("y")].join("\n"));
  expect(headers).toEqual(["--- a/x", "+++ b/x", "--- a/y", "+++ b/y"]);
  expect(hunks.map(({ lines }) => lines.map(({ text }) => text))).toEqual([
    ["a", "b"],
    ["a", "b"],
  ]);
  // Before the hunk has all of its lines, they are lines of it.
  const { hunks: sql } = parseUnifiedDiff(["@@ -1,2 +1,2 @@", "--- old", "+++ new", " c"].join("\n"));
  expect(sql[0]?.lines.map(({ kind, text }) => `${kind} ${text}`)).toEqual([
    "delete -- old",
    "add ++ new",
    "context c",
  ]);
});
