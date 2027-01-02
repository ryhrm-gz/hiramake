import { expect, test } from "bun:test";
import type { GitCommits, GitComparedFile, GitLineChange } from "@hiramake/protocol";
import { AsyncResult } from "effect/reactivity";
import {
  type ChangesRow,
  changesRows,
  isPastTop,
  type RowParts,
  stickyTop,
} from "../src/components/git/lib/changeRows";
import { hiddenBefore } from "../src/components/git/lib/diffRows";
import { nothingDiscarded } from "../src/components/git/lib/discards";
import type { Discard } from "../src/components/git/lib/GitDiffPanelModel";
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
const sections = sectionsOf({
  model: { view: "commits", sections: {}, files: {}, whole: [], discards: [] },
  queries: { changes: unread, turns: unread, commits: AsyncResult.success(commits) },
})!;

const unchanged = {
  isOpen: () => true,
  gaps: [],
  pastFile: () => unread,
  patched: ({ changes }) => AsyncResult.success(changes),
  end: null,
} satisfies Partial<RowParts>;

/** Two files in each section, of which those named are open. */
const rowsOf = (openFiles: ReadonlyArray<string>, isOpen: (section: ChangesSection) => boolean = () => true) => {
  const files = [compared("a.ts", 100), compared("b.ts", 3)];
  const parts: RowParts = {
    isOpen,
    comparisonOf: ({ span }) => AsyncResult.success({ ...span, files, totalFiles: 2, filesTruncated: false }),
    filesOf: (section) => ({
      discarded: [],
      files: files.map((changes): ShownFile => {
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
          discardsTo: null,
          discarded: nothingDiscarded,
        };
      }),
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

/** The rows of one open file with the patch, and with what the user threw away of it. */
const rowsOfPatch = (
  patch: ReadonlyArray<string>,
  file: Partial<Pick<GitComparedFile, "kind" | "truncated">> = {},
  { gone = [], underway = [] }: Partial<Record<"gone" | "underway", ReadonlyArray<GitLineChange>>> = {},
) => {
  const changes: GitComparedFile = {
    ...branchFile("a.ts", "modified", 1, 1),
    truncated: false,
    ...file,
    patch: [...patch, ""].join("\n"),
  };
  const discard = (lines: GitLineChange, index: number): Discard => ({
    id: index,
    section: "uncommitted",
    from: "uncommitted<",
    path: "a.ts",
    origPath: null,
    lines,
    onlyNew: false,
    withAll: false,
    state: "discarded",
    seen: "before",
    undo: null,
  });
  const shown: ShownFile = {
    ...changes,
    key: "uncommitted|a.ts",
    review: null,
    onlyNew: false,
    open: true,
    changes,
    span: span("uncommitted"),
    discardsTo: { _tag: "LastCommit" },
    discarded: { ...nothingDiscarded, lines: gone.map(discard), underway },
  };
  return changesRows(sections.slice(0, 1), {
    ...unchanged,
    comparisonOf: ({ span }) =>
      AsyncResult.success({ ...span, files: [changes], totalFiles: 1, filesTruncated: false }),
    filesOf: () => ({ files: [shown], discarded: [] }),
  }).rows;
};

const change = (from: readonly [number, number], to: readonly [number, number]): GitLineChange => ({
  from: { start: from[0], count: from[1] },
  to: { start: to[0], count: to[1] },
});

/** The changes that can be thrown away alone. */
const changesOf = (rows: ReadonlyArray<ChangesRow>) => [
  ...new Set(rows.flatMap((row) => (row._tag === "Line" && row.change !== null ? [row.change] : []))),
];

const PATCH = [
  "@@ -4,6 +4,7 @@",
  " four",
  "-five",
  "-six",
  "+5",
  " seven",
  "+seven and a half",
  "+nearly eight",
  " eight",
  " nine",
  "@@ -20,2 +21 @@",
  " twenty",
  "-last",
  "\\ No newline at end of file",
];

test("lines that were changed next to each other are one change, by their numbers on both sides", () => {
  expect(changesOf(rowsOfPatch(PATCH))).toEqual([
    change([5, 2], [5, 1]),
    change([8, 0], [7, 2]),
    change([21, 1], [22, 0]),
  ]);
  // What a file had no lines before begins at its first
  expect(changesOf(rowsOfPatch(["@@ -0,0 +1,2 @@", "+one", "+two"]))).toEqual([change([1, 0], [1, 2])]);
  // Nobody knows how far the last one goes in a patch that was cut
  expect(changesOf(rowsOfPatch(PATCH, { truncated: true }))).toHaveLength(2);
  expect(changesOf(rowsOfPatch([...PATCH, " more"], { truncated: true }))).toHaveLength(3);
  // A new file goes away as a whole
  expect(changesOf(rowsOfPatch(PATCH, { kind: "added" }))).toEqual([]);
});

test("a change that is about to go is still known once one above it has gone", () => {
  // It was at the ninth line as the user pressed it, and is at the seventh now.
  const rows = rowsOfPatch(PATCH, {}, { underway: [change([8, 0], [9, 2])] });
  const underway = rows.flatMap((row) =>
    row._tag === "Line" && row.underway ? [row.block.lines[row.index]!.text] : [],
  );
  expect(underway).toEqual(["seven and a half", "nearly eight"]);
});

test("a change that was thrown away is told of after the last line before it", () => {
  const around = (gone: GitLineChange) => {
    const rows = rowsOfPatch(PATCH, {}, { gone: [gone] });
    const index = rows.findIndex(({ _tag }) => _tag === "DiscardedLines");
    const text = (row: ChangesRow | undefined) => (row?._tag === "Line" ? row.block.lines[row.index]!.text : row?._tag);
    return [text(rows[index - 1]), text(rows[index + 1])];
  };
  expect(around(change([4, 1], [4, 1]))).toEqual(["four", "five"]);
  expect(around(change([9, 0], [9, 3]))).toEqual(["eight", "nine"]);
  // Before the first line, among lines that are left out, and after the last
  expect(around(change([1, 0], [1, 1]))).toEqual(["File", "Gap"]);
  expect(around(change([12, 2], [12, 2]))).toEqual(["Gap", "twenty"]);
  expect(around(change([40, 1], [40, 1]))).toEqual(["\\ No newline at end of file", "Room"]);
  // And the heading of the file still reaches to its end
  const [, file, ...under] = rowsOfPatch(PATCH, {}, { gone: [change([12, 2], [12, 2])] });
  expect(file).toMatchObject({ _tag: "File", reach: 36 + under.reduce((sum, { height }) => sum + height, 0) });
});
