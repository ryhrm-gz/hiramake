import { expect, test } from "bun:test";
import { diffRows, textDiffRows } from "../src/components/git/lib/diffRows";
import {
  type CodeLine,
  columnsOf,
  highlightLines,
  languageOf,
  MAX_HIGHLIGHT_LENGTH,
  splitLines,
} from "../src/parsers/CodeHighlighter";
import { parseUnifiedDiff } from "../src/parsers/DiffParser";

const textOf = (line: CodeLine) => line.map((token) => token.text).join("");

test("languageOf goes by the file's name, then its extension", () => {
  expect(languageOf("src/App.ts")).toBe("ts");
  expect(languageOf("deep/Makefile")).toBe("makefile");
  expect(languageOf("bun.lock")).toBe("json");
  expect(languageOf("LICENSE")).toBeNull();
  expect(languageOf("photo.unknown")).toBeNull();
  for (const name of ["constructor", "a.constructor", "a.__proto__"]) expect(languageOf(name)).toBeNull();
});

test("splitLines takes any line end and adds no line after the last one", () => {
  expect(splitLines("")).toEqual([]);
  expect(splitLines("a\r\nb\n")).toEqual(["a", "b"]);
  expect(splitLines("a\n\n")).toEqual(["a", ""]);
});

test("highlightLines keeps every line's text and carries a comment over lines", () => {
  const lines = ["/* one", "", "two */ const a = `x${1}`"];
  const highlighted = highlightLines(lines, "ts");
  expect(highlighted.map(textOf)).toEqual(lines);
  expect(highlighted[0]).toEqual([{ text: "/* one", scope: "comment" }]);
  expect(highlighted[2]![0]).toEqual({ text: "two */", scope: "comment" });
  expect(highlighted[2]).toContainEqual({ text: "const", scope: "keyword" });
});

test("highlightLines leaves unknown languages and very long code plain", () => {
  expect(highlightLines(["const a = 1"], null)).toEqual([[{ text: "const a = 1", scope: null }]]);
  const long = "const a = 1 ".repeat(MAX_HIGHLIGHT_LENGTH / 12 + 1);
  expect(highlightLines([long], "ts")).toEqual([[{ text: long, scope: null }]]);
});

test("columnsOf counts tabs to the next stop and wide characters as two", () => {
  expect(columnsOf("a\tb", 2)).toBe(3);
  expect(columnsOf("日本", 2)).toBe(4);
});

const rowsOf = (...hunks: ReadonlyArray<string>) =>
  diffRows(
    parseUnifiedDiff(["diff --git a/a.ts b/a.ts", "--- a/a.ts", "+++ b/a.ts", ...hunks, ""].join("\n")),
    "ts",
  ).map((row) => (row._tag === "Gap" ? row.text : `${row.kind} ${row.number} ${textOf(row.code)}`));

test("diffRows numbers lines by their own side and counts the unchanged ones between hunks", () => {
  expect(
    rowsOf(
      "@@ -3,3 +3,4 @@ function run() {",
      " const a = 1",
      "-const b = 2",
      "+const b = 3",
      "+const c = 4",
      " return a",
      "@@ -10,1 +11,1 @@",
      "-old",
      "+new",
    ),
  ).toEqual([
    "2 unchanged lines · function run() {",
    "context 3 const a = 1",
    "delete 4 const b = 2",
    "add 4 const b = 3",
    "add 5 const c = 4",
    "context 6 return a",
    "4 unchanged lines",
    "delete 10 old",
    "add 11 new",
  ]);
});

test("diffRows counts right when a hunk has no lines on one side", () => {
  // Line 5 is deleted, then line 9 of the old file (8 of the new) is changed
  expect(rowsOf("@@ -5 +4,0 @@", "-gone", "@@ -9 +8 @@", "-old", "+new")).toEqual([
    "4 unchanged lines",
    "delete 5 gone",
    "3 unchanged lines",
    "delete 9 old",
    "add 8 new",
  ]);
  expect(rowsOf("@@ -0,0 +1 @@", "+only")).toEqual(["add 1 only"]);
});

test("textDiffRows highlights an edit and marks what changed in a line, also within a word of the code", () => {
  const line = (kind: "add" | "delete", parts: ReadonlyArray<readonly [text: string, changed: boolean]>) => ({
    _tag: "Line" as const,
    kind,
    text: parts.map(([text]) => text).join(""),
    segments: parts.map(([text, changed]) => ({ text, changed })),
  });
  const rows = textDiffRows(
    [
      { _tag: "Collapsed", count: 3 },
      line("delete", [
        ["const limit = 1", false],
        ["0", true],
        [";", false],
      ]),
      line("add", [
        ["const limit = 1", false],
        ["25", true],
        [";", false],
      ]),
    ],
    "ts",
  );
  const changedIn = (row: (typeof rows)[number]) =>
    row._tag === "Gap" ? row.text : row.code.filter(({ changed }) => changed).map(({ text }) => text);
  expect(rows.map(changedIn)).toEqual(["3 unchanged lines", ["0"], ["25"]]);
  const [, , added] = rows;
  if (added?._tag !== "Line") throw new Error("no line");
  expect(added).toMatchObject({ number: null, sign: "+" });
  expect(textOf(added.code)).toBe("const limit = 125;");
  expect(added.code[0]).toMatchObject({ text: "const", scope: "keyword" });
});
