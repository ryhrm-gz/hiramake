import { type CodeLine, highlightLines } from "../../../parsers/CodeHighlighter";
import { type DiffHunk, type DiffLineKind, type ParsedDiff, signOf } from "../../../parsers/DiffParser";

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
const contextOf = (hunk: DiffHunk): string => hunk.header.replace(/^@@ .*? @@ ?/, "");

/** Unchanged lines between the end of `previous` (or the file's start) and `hunk`. */
const hiddenLines = (previous: DiffHunk | undefined, hunk: DiffHunk): number => {
  // A side with no lines in the hunk is numbered by the line before it, so count on the other one.
  const onNewSide = (hunk.newCount ?? 0) > 0;
  const start = (onNewSide ? hunk.newStart : hunk.oldStart) ?? 1;
  if (previous === undefined) return start - 1;
  const [before, count] = onNewSide
    ? [previous.newStart ?? 0, previous.newCount ?? 0]
    : [previous.oldStart ?? 0, previous.oldCount ?? 0];
  return start - (count === 0 ? before + 1 : before + count);
};

/**
 * The code of each line of a hunk. Each side is highlighted as the code it was, the added lines with
 * the new file's context and the deleted ones with the old file's.
 */
const highlightHunk = (hunk: DiffHunk, language: string | null): ReadonlyArray<CodeLine> => {
  const side = (skipped: DiffLineKind) => {
    const at = hunk.lines.flatMap((line, index) => (line.kind === skipped || line.kind === "meta" ? [] : [index]));
    const code = highlightLines(
      at.map((index) => hunk.lines[index]!.text),
      language,
    );
    return new Map(at.map((index, position) => [index, code[position]!]));
  };
  const before = side("add");
  const after = side("delete");
  return hunk.lines.map(
    (line, index) => (line.kind === "delete" ? before : after).get(index) ?? [{ text: line.text, scope: null }],
  );
};

/** The rows of a whole diff, its code highlighted as `language`. */
export const diffRows = (diff: ParsedDiff, language: string | null): ReadonlyArray<DiffRow> =>
  diff.hunks.flatMap((hunk, index) => {
    const rows: Array<DiffRow> = [];
    if (hunk.combined) {
      rows.push({ _tag: "Gap", text: hunk.header });
    } else {
      const hidden = hiddenLines(diff.hunks[index - 1], hunk);
      const context = contextOf(hunk);
      if (hidden > 0) {
        rows.push({ _tag: "Gap", text: `変更のない ${hidden} 行${context === "" ? "" : ` · ${context}`}` });
      }
    }
    // A merge conflict's diff has a sign per parent in front of each line, so it is not code to highlight.
    const code = highlightHunk(hunk, hunk.combined ? null : language);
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
