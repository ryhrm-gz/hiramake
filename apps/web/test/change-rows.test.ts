import { expect, test } from "bun:test";
import type { GitCommits, GitComparedFile } from "@hiramake/protocol";
import { AsyncResult } from "effect/reactivity";
import { changesRows, isPastTop, type RowParts, stickyTop } from "../src/components/git/lib/changeRows";
import { hiddenBefore } from "../src/components/git/lib/diffRows";
import { sectionOutOf } from "../src/components/git/lib/sectionOutOf";
import { type ChangesSection, fileKey, sectionsOf, type ShownFile } from "../src/components/git/lib/shownChanges";
import { parseUnifiedDiff } from "../src/parsers/DiffParser";
import { branchFile } from "../src/fixtures/git";

const compared = (path: string, lines: number): GitComparedFile => ({
  ...branchFile(path, "added", lines, 0),
  patch: [`@@ -0,0 +1,${lines} @@`, ...Array.from({ length: lines }, (_, i) => `+line ${i}`), ""].join("\n"),
  truncated: false,
});

const span = (name: string) => ({ from: `${name}<`, to: `${name}>` });
const totals = { files: 2, additions: 0, deletions: 0 };
const commits: GitCommits = {
  baseBranch: "main",
  remote: null,
  uncommitted: { ...span("uncommitted"), ...totals },
  commits: [{ ...span("c1"), ...totals, oid: "c1", subject: "feat: one", at: "2026-01-01T00:00:00Z" }],
  truncated: false,
};
const unread = AsyncResult.initial<never, never>(true);
const sections = sectionsOf("commits", {
  changes: unread,
  turns: unread,
  commits: AsyncResult.success(commits),
})!;

/** Two files in each section, of which those named are open. */
const rowsOf = (openFiles: ReadonlyArray<string>, isOpen: (section: ChangesSection) => boolean = () => true) => {
  const files = [compared("a.ts", 100), compared("b.ts", 3)];
  const parts: RowParts = {
    isOpen,
    comparisonOf: ({ span }) => AsyncResult.success({ ...span, files, totalFiles: 2, filesTruncated: false }),
    filesOf: (section) =>
      files.map((changes): ShownFile => {
        const key = fileKey(section, changes.path);
        return {
          ...changes,
          key,
          origPath: null,
          review: null,
          onlyNew: false,
          open: openFiles.includes(key),
          changes,
          span: section.span,
        };
      }),
    patched: ({ changes }) => AsyncResult.success(changes),
    gaps: [],
    pastFile: () => unread,
    end: { _tag: "Base", baseBranch: "main" },
  };
  return changesRows(sections, parts).rows;
};

test("a heading reaches as far as what is under it, to the next one like it", () => {
  const rows = rowsOf(["uncommitted|a.ts"]);
  expect(rows.flatMap((row) => (row._tag === "Section" ? [[row.key, row.top, row.reach]] : []))).toEqual([
    // Itself, its two files, and the hundred lines of one with the room below them.
    ["section|uncommitted", 0, 48 + 36 + 2000 + 8 + 36],
    ["section|commit:c1", 2128, 48 + 36 + 36],
  ]);
  expect(rows.flatMap((row) => (row._tag === "File" ? [[row.key, row.reach]] : []))).toEqual([
    ["file|uncommitted|a.ts", 36 + 2000 + 8],
    ["file|uncommitted|b.ts", 36],
    ["file|commit:c1|a.ts", 36],
    ["file|commit:c1|b.ts", 36],
  ]);
  expect(new Set(rows.map(({ key }) => key)).size).toBe(rows.length);
});

test("the heading of a section is drawn apart once the list has left it out", () => {
  const rows = rowsOf(["uncommitted|a.ts"]);
  const range = (from: number, to: number) => Array.from({ length: to - from }, (_, i) => from + i);
  expect(sectionOutOf(rows, range(0, 40))).toBeUndefined();
  // The list keeps the heading of the file, the second row, but none before that.
  expect(sectionOutOf(rows, [1, ...range(50, 90)])?.key).toBe("section|uncommitted");
  const second = rows.findIndex(({ key }) => key === "section|commit:c1");
  expect(sectionOutOf(rows, [1, ...range(second - 1, rows.length)])?.key).toBe("section|uncommitted");
  expect(sectionOutOf(rows, range(second, rows.length))).toBeUndefined();
  expect(sectionOutOf(rows, [])).toBeUndefined();
});

test("a heading is past the top once it is only seen as it stays there", () => {
  const rows = rowsOf(["uncommitted|a.ts"]);
  const [section, file] = rows;
  expect([stickyTop(section!, true), stickyTop(file!, true), stickyTop(file!, false)]).toEqual([0, 48, 0]);
  const isPast = (key: string, place: Parameters<typeof isPastTop>[2]) => isPastTop(rows, key, place, true);
  expect(isPast(file!.key, null)).toBe(false);
  expect(isPast(file!.key, { key: section!.key, offset: 0 })).toBe(false);
  expect(isPast(file!.key, { key: section!.key, offset: 10 })).toBe(true);
  expect(isPast(section!.key, { key: rows[20]!.key, offset: 0 })).toBe(true);
  expect(isPast("file|commit:c1|a.ts", { key: rows[20]!.key, offset: 0 })).toBe(false);
  // A place that is not there any more
  expect(isPast(file!.key, { key: "gone", offset: 0 })).toBe(false);
});

test("what a diff leaves out is numbered as in the old file, with how far it has moved", () => {
  const { hunks } = parseUnifiedDiff(
    ["@@ -3,2 +3,3 @@", " a", "+b", " c", "@@ -10,0 +12 @@", "+d", "@@ -11 +13,0 @@", "-e", ""].join("\n"),
  );
  expect(hunks.map((hunk, index) => hiddenBefore(hunks[index - 1], hunk))).toEqual([
    { from: 1, to: 2, shift: 0 },
    { from: 5, to: 10, shift: 1 },
    { from: 11, to: 10, shift: 3 },
  ]);
});
