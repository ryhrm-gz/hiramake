import { type Language } from "@hiramake/i18n";
import type { CodeLine, HighlightLanguage } from "../../../parsers/CodeHighlighter";
import { type DiffHunk, type DiffLineKind, type ParsedDiff, signOf } from "../../../parsers/DiffParser";
import type { TextDiffRow } from "../../../parsers/ToolCallParser";
import { currentLanguage, t } from "../../../services/AppLanguage";
import { lookupHighlightedLines } from "../../../services/CodeHighlight";

/** A line of the drawn diff: one of the file's, or a gap that stands for the unchanged lines left out. */
export type DiffRow =
  | { readonly _tag: "Gap"; readonly text: string }
  | {
      readonly _tag: "Line";
      readonly kind: DiffLineKind;
      readonly number: number | null;
      /** None for a line whose text has it. */
      readonly sign: string | undefined;
      readonly code: CodeLine;
    };

/** What git writes after a hunk's line numbers: the function or section the hunk is in. */
export const contextOf = (hunk: DiffHunk): string => hunk.header.replace(/^@@ .*? @@ ?/, "");

const gapText = (lines: number, uiLanguage: Language): string => t(uiLanguage)("diff.unchangedLines", { count: lines });

/** The hunk's first line on a side. One with no lines there is numbered by the line before it. */
const firstLine = (start: number | null, count: number | null): number => (start ?? 1) + (count === 0 ? 1 : 0);

/** Unchanged lines that a diff leaves out. */
export interface HiddenLines {
  /** The first and the last one, by their numbers in the old file; the last is before the first where there are none. */
  readonly from: number;
  readonly to: number;
  /** How much further down they are in the new file. */
  readonly shift: number;
}

/** What is left out between the end of `previous` (or the file's start) and `hunk`. */
export const hiddenBefore = (previous: DiffHunk | undefined, hunk: DiffHunk): HiddenLines => {
  const next = firstLine(hunk.oldStart, hunk.oldCount);
  return {
    from: previous === undefined ? 1 : firstLine(previous.oldStart, previous.oldCount) + (previous.oldCount ?? 0),
    to: next - 1,
    shift: firstLine(hunk.newStart, hunk.newCount) - next,
  };
};

/**
 * The code of each of the lines, which follow each other in the file. Each side is highlighted as the code it was, the
 * added lines with the new file's context and the deleted ones with the old file's.
 */
export const highlightSidesWithStatus = (
  lines: ReadonlyArray<{ readonly kind: DiffLineKind; readonly text: string }>,
  language: HighlightLanguage | null,
): { readonly lines: ReadonlyArray<CodeLine>; readonly ready: boolean } => {
  const side = (skipped: DiffLineKind) => {
    const at = lines.flatMap((line, index) => (line.kind === skipped || line.kind === "meta" ? [] : [index]));
    const result = lookupHighlightedLines(
      at.map((index) => lines[index]!.text),
      language,
    );
    return {
      ready: result.ready,
      byIndex: new Map(at.map((index, position) => [index, result.lines[position]!])),
    };
  };
  const before = side("add");
  const after = side("delete");
  return {
    ready: before.ready && after.ready,
    lines: lines.map(
      (line, index) =>
        (line.kind === "delete" ? before.byIndex : after.byIndex).get(index) ?? [{ text: line.text, scope: null }],
    ),
  };
};

export const highlightSides = (
  lines: ReadonlyArray<{ readonly kind: DiffLineKind; readonly text: string }>,
  language: HighlightLanguage | null,
): ReadonlyArray<CodeLine> => highlightSidesWithStatus(lines, language).lines;

/** The rows of a whole diff, its code highlighted as `language`. */
export const diffRows = (
  diff: ParsedDiff,
  language: HighlightLanguage | null,
  uiLanguage: Language = currentLanguage(),
): ReadonlyArray<DiffRow> =>
  diff.hunks.flatMap((hunk, index) => {
    const rows: Array<DiffRow> = [];
    if (hunk.combined) {
      rows.push({ _tag: "Gap", text: hunk.header });
    } else {
      const { from, to } = hiddenBefore(diff.hunks[index - 1], hunk);
      const hidden = to - from + 1;
      const context = contextOf(hunk);
      if (hidden > 0) {
        rows.push({ _tag: "Gap", text: `${gapText(hidden, uiLanguage)}${context === "" ? "" : ` · ${context}`}` });
      }
    }
    // A merge conflict's diff has a sign per parent in front of each line, so it is not code to highlight.
    const code = highlightSides(hunk.lines, hunk.combined ? null : language);
    hunk.lines.forEach((line, at) =>
      rows.push({
        _tag: "Line",
        kind: line.kind,
        number: line.newLine ?? line.oldLine,
        sign: signOf(hunk, line),
        code: code[at]!,
      }),
    );
    return rows;
  });

const SIGNS = { add: "+", delete: "-", context: " " } as const;

/** The rows of an edit, of which only the text that it replaces is known, not where in the file that is. */
export const textDiffRows = (
  rows: ReadonlyArray<TextDiffRow>,
  language: HighlightLanguage | null,
  uiLanguage: Language = currentLanguage(),
): ReadonlyArray<DiffRow> => {
  const out: Array<DiffRow> = [];
  let start = 0;
  while (start < rows.length) {
    const row = rows[start]!;
    if (row._tag === "Collapsed") {
      out.push({ _tag: "Gap", text: gapText(row.count, uiLanguage) });
      start++;
      continue;
    }
    // Up to the next gap the lines follow each other.
    const lines = [];
    for (let line = rows[start]; line?._tag === "Line"; line = rows[start]) {
      lines.push(line);
      start++;
    }
    const code = highlightSides(lines, language);
    lines.forEach(({ kind, segments }, index) =>
      out.push({
        _tag: "Line",
        kind,
        number: null,
        sign: SIGNS[kind],
        code: segments === undefined ? code[index]! : markChanged(code[index]!, segments),
      }),
    );
  }
  return out;
};

/** The same code, cut also where a changed part of the line begins or ends. */
const markChanged = (
  code: CodeLine,
  segments: NonNullable<Extract<TextDiffRow, { _tag: "Line" }>["segments"]>,
): CodeLine => {
  const out: Array<CodeLine[number]> = [];
  let at = 0;
  let left = segments[0]?.text.length ?? 0;
  for (const { text, scope } of code) {
    let rest = text;
    while (rest !== "") {
      while (left === 0 && at < segments.length - 1) left = segments[++at]!.text.length;
      const length = left === 0 ? rest.length : Math.min(left, rest.length);
      out.push({ text: rest.slice(0, length), scope, changed: segments[at]?.changed === true });
      rest = rest.slice(length);
      left = Math.max(0, left - length);
    }
  }
  return out;
};
