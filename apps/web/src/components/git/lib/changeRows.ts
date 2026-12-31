import type { FileContent, GitComparedFile, GitComparison } from "@hiramake/protocol";
import { Cause } from "effect";
import { AsyncResult } from "effect/reactivity";
import {
  type CodeLine,
  columnsOf,
  type HighlightLanguage,
  languageOf,
  splitLines,
} from "../../../parsers/CodeHighlighter";
import { type DiffHunk, type DiffLineKind, parseUnifiedDiff, signOf } from "../../../parsers/DiffParser";
import type { CommandError } from "../../../services/Commands";
import { CODE_ROW_HEIGHT, TAB_SIZE } from "../../code/CodeRows";
import { contextOf, type DiffRow, type HiddenLines, hiddenBefore, highlightSidesWithStatus } from "./diffRows";
import type { ChangesPlace } from "./GitDiffPanelModel";
import type { ChangesSection, ShownFile } from "./shownChanges";

const SECTION_HEIGHT = 48;
const FILE_HEIGHT = 36;
const GAP_HEIGHT = 24;
const NOTE_HEIGHT = 32;
const END_HEIGHT = 64;

/** Lines of one file that follow each other, and are highlighted together. */
interface CodeBlock {
  readonly language: HighlightLanguage | null;
  readonly lines: ReadonlyArray<{
    readonly kind: DiffLineKind;
    readonly text: string;
    /** Of a deleted line that in the old file. */
    readonly number: number | null;
    readonly sign: string | undefined;
    /** Tells the line from the others of the file, also after more of them have changed. */
    readonly id: string;
  }>;
}

/** What is said in the place of a diff, or before it. */
export type ChangesNote =
  | { readonly _tag: "Loading" | "OnlyNew" | "Whole" | "Cut" | "Binary" | "NoLines" }
  | { readonly _tag: "Mode"; readonly from: string; readonly to: string }
  | { readonly _tag: "Failed"; readonly cause: Cause.Cause<CommandError> }
  | { readonly _tag: "FilesLeftOut"; readonly shown: number; readonly total: number };

/** What the list ends with. */
export type ChangesEnd =
  | { readonly _tag: "ToReview"; readonly files: number }
  /** Where the branch left the other one, or how far it is pushed. */
  | { readonly _tag: "Base"; readonly baseBranch: string }
  | { readonly _tag: "Pushed"; readonly remote: string }
  | { readonly _tag: "OlderLeftOut" };

/**
 * A row of the list. All are as high as they say, so the list knows where each is before it is drawn. The `reach` of a
 * heading is how high it is with all that is under it: that far it stays in view.
 */
export type ChangesRow = { readonly key: string; readonly height: number } & (
  | {
      readonly _tag: "Section";
      readonly section: ChangesSection;
      readonly open: boolean;
      /** How far down the list it is. */
      readonly top: number;
      readonly reach: number;
    }
  | { readonly _tag: "File"; readonly file: ShownFile; readonly reach: number }
  | { readonly _tag: "Line"; readonly path: string; readonly block: CodeBlock; readonly index: number }
  | {
      readonly _tag: "Gap";
      readonly lines: number;
      readonly context: string;
      readonly state: "closed" | "loading" | "failed";
    }
  | { readonly _tag: "Note"; readonly note: ChangesNote; readonly file: ShownFile | null }
  /** The room below a file's last line. */
  | { readonly _tag: "Room" }
  | { readonly _tag: "End"; readonly end: ChangesEnd }
);

type Part =
  | { readonly _tag: "Hidden"; readonly hidden: HiddenLines; readonly context: string }
  | { readonly _tag: "Block"; readonly block: CodeBlock };

/** A patch, as the parts its rows are made of. */
interface PatchBody {
  readonly parts: ReadonlyArray<Part>;
  readonly note: ChangesNote | null;
  /** How many columns its widest line takes, and its largest number. */
  readonly columns: number;
  readonly lastNumber: number;
}

const blockOf = (hunk: DiffHunk, language: HighlightLanguage | null): CodeBlock => ({
  language,
  lines: hunk.lines.map((line, index) => ({
    kind: line.kind,
    text: line.text,
    number: line.newLine ?? line.oldLine,
    sign: signOf(hunk, line),
    id: line.kind === "meta" ? `meta${index}` : `${line.oldLine ?? ""}+${line.newLine ?? ""}`,
  })),
});

/** What a patch without lines says. */
const noteWithoutLines = (headers: ReadonlyArray<string>): ChangesNote => {
  const mode = (name: string) => headers.find((header) => header.startsWith(name))?.slice(name.length);
  const from = mode("old mode ");
  const to = mode("new mode ");
  return from === undefined || to === undefined ? { _tag: "NoLines" } : { _tag: "Mode", from, to };
};

const readPatch = ({ path, patch, binary }: GitComparedFile): PatchBody => {
  const { hunks, headers, isBinary } = parseUnifiedDiff(patch ?? "");
  const language = languageOf(path);
  const parts: Array<Part> = [];
  let columns = 0;
  let lastNumber = 0;
  hunks.forEach((hunk, index) => {
    const hidden = hiddenBefore(hunks[index - 1], hunk);
    if (hidden.to >= hidden.from) parts.push({ _tag: "Hidden", hidden, context: contextOf(hunk) });
    const block = blockOf(hunk, language);
    parts.push({ _tag: "Block", block });
    for (const { text, number } of block.lines) {
      columns = Math.max(columns, columnsOf(text, TAB_SIZE));
      lastNumber = Math.max(lastNumber, number ?? 0);
    }
  });
  const note = binary || isBinary ? { _tag: "Binary" as const } : hunks.length === 0 ? noteWithoutLines(headers) : null;
  return { parts: binary || isBinary ? [] : parts, note, columns, lastNumber };
};

// The list is worked out again with each fold, while what was compared stays the same.
const bodies = new WeakMap<GitComparedFile, PatchBody>();
const bodyOf = (file: GitComparedFile): PatchBody => {
  let body = bodies.get(file);
  if (body === undefined) bodies.set(file, (body = readPatch(file)));
  return body;
};

const pastLines = new WeakMap<FileContent, ReadonlyArray<string>>();
const linesOf = (content: FileContent): ReadonlyArray<string> => {
  let lines = pastLines.get(content);
  if (lines === undefined) pastLines.set(content, (lines = splitLines(content.content)));
  return lines;
};

const pastBlocks = new WeakMap<HiddenLines, { readonly content: FileContent; readonly block: CodeBlock | null }>();
/** The lines that a diff left out, or null if the old file doesn't have all of them. */
const hiddenBlock = (hidden: HiddenLines, content: FileContent, path: string): CodeBlock | null => {
  const known = pastBlocks.get(hidden);
  if (known?.content === content) return known.block;
  const texts = linesOf(content).slice(hidden.from - 1, hidden.to);
  const block =
    texts.length < hidden.to - hidden.from + 1
      ? null
      : {
          language: languageOf(path),
          lines: texts.map((text, index) => {
            const oldLine = hidden.from + index;
            const number = oldLine + hidden.shift;
            return { kind: "context" as const, text, number, sign: " ", id: `${oldLine}+${number}` };
          }),
        };
  pastBlocks.set(hidden, { content, block });
  return block;
};

const highlighted = new WeakMap<CodeBlock, ReadonlyArray<CodeLine>>();
/** The line as it is drawn. Its code is highlighted only once a line of its block is in view. */
export const diffRowOf = ({ block, index }: Extract<ChangesRow, { readonly _tag: "Line" }>): DiffRow => {
  let code = highlighted.get(block);
  if (code === undefined) {
    const result = highlightSidesWithStatus(block.lines, block.language);
    code = result.lines;
    if (result.ready) highlighted.set(block, code);
  }
  const { kind, number, sign } = block.lines[index]!;
  return { _tag: "Line", kind, number, sign, code: code[index]! };
};

type Read<A> = AsyncResult.AsyncResult<A, CommandError>;

/** What the rows are made of, beside the sections themselves. */
export interface RowParts {
  readonly isOpen: (section: ChangesSection) => boolean;
  readonly comparisonOf: (section: ChangesSection) => Read<GitComparison>;
  readonly filesOf: (section: ChangesSection, comparison: GitComparison) => ReadonlyArray<ShownFile>;
  readonly patched: (file: ShownFile) => Read<GitComparedFile>;
  readonly gaps: ReadonlyArray<string>;
  /** The file before the changes, for the gaps in it that are open. */
  readonly pastFile: (file: ShownFile) => Read<FileContent>;
  readonly end: ChangesEnd | null;
}

/** The rows of the list, and how wide the code in them is. */
export interface ChangesRows {
  readonly rows: ReadonlyArray<ChangesRow>;
  readonly columns: number;
  readonly digits: number;
}

const gapKey = ({ key, onlyNew }: ShownFile, { from }: HiddenLines): string =>
  `gap|${onlyNew ? "new" : "all"}|${from}|${key}`;

/** Whether one of the open `gaps` is in the file, whose lines have to be read then. */
export const hasOpenGap = (file: ShownFile, patched: GitComparedFile, gaps: ReadonlyArray<string>): boolean =>
  bodyOf(patched).parts.some((part) => part._tag === "Hidden" && gaps.includes(gapKey(file, part.hidden)));

export const fileRowKey = (key: string): string => `file|${key}`;
export const sectionRowKey = (key: string): string => `section|${key}`;

export const changesRows = (sections: ReadonlyArray<ChangesSection>, parts: RowParts): ChangesRows => {
  const rows: Array<UnplacedRow> = [];
  let columns = 0;
  let lastNumber = 0;

  const addNote = (note: ChangesNote, key: string, file: ShownFile | null) =>
    rows.push({ _tag: "Note", key: `note|${note._tag}|${key}`, height: NOTE_HEIGHT, note, file });

  const addBlock = (block: CodeBlock, file: ShownFile) => {
    const prefix = `line|${file.key}|`;
    block.lines.forEach(({ id }, index) =>
      rows.push({ _tag: "Line", key: prefix + id, height: CODE_ROW_HEIGHT, path: file.path, block, index }),
    );
  };

  const addHidden = ({ hidden, context }: Extract<Part, { readonly _tag: "Hidden" }>, file: ShownFile) => {
    const key = gapKey(file, hidden);
    const past = parts.gaps.includes(key) ? parts.pastFile(file) : null;
    const block = past !== null && AsyncResult.isSuccess(past) ? hiddenBlock(hidden, past.value, file.path) : null;
    if (block !== null) {
      for (const { text } of block.lines) columns = Math.max(columns, columnsOf(text, TAB_SIZE));
      return addBlock(block, file);
    }
    const state = past === null ? "closed" : AsyncResult.isInitial(past) ? "loading" : "failed";
    rows.push({ _tag: "Gap", key, height: GAP_HEIGHT, lines: hidden.to - hidden.from + 1, context, state });
  };

  const addFile = (file: ShownFile) => {
    rows.push({ _tag: "File", key: fileRowKey(file.key), height: FILE_HEIGHT, file });
    if (!file.open) return;
    if (file.review === "changed") addNote({ _tag: file.onlyNew ? "OnlyNew" : "Whole" }, file.key, file);
    const patched = parts.patched(file);
    if (AsyncResult.isInitial(patched)) return addNote({ _tag: "Loading" }, file.key, file);
    if (AsyncResult.isFailure(patched)) return addNote({ _tag: "Failed", cause: patched.cause }, file.key, file);
    const body = bodyOf(patched.value);
    if (body.note !== null) addNote(body.note, file.key, file);
    for (const part of body.parts) {
      if (part._tag === "Hidden") addHidden(part, file);
      else addBlock(part.block, file);
    }
    if (patched.value.truncated) addNote({ _tag: "Cut" }, file.key, file);
    columns = Math.max(columns, body.columns);
    lastNumber = Math.max(lastNumber, body.lastNumber);
    if (body.parts.length > 0) rows.push({ _tag: "Room", key: `room|${file.key}`, height: 8 });
  };

  for (const section of sections) {
    const open = parts.isOpen(section);
    if (section.heading !== null) {
      rows.push({ _tag: "Section", key: sectionRowKey(section.key), height: SECTION_HEIGHT, section, open });
    }
    if (!open) continue;
    const comparison = parts.comparisonOf(section);
    if (AsyncResult.isInitial(comparison)) addNote({ _tag: "Loading" }, section.key, null);
    else if (AsyncResult.isFailure(comparison)) {
      addNote({ _tag: "Failed", cause: comparison.cause }, section.key, null);
    } else {
      const { files, totalFiles, filesTruncated } = comparison.value;
      if (filesTruncated) addNote({ _tag: "FilesLeftOut", shown: files.length, total: totalFiles }, section.key, null);
      parts.filesOf(section, comparison.value).forEach(addFile);
    }
  }
  if (parts.end !== null) rows.push({ _tag: "End", key: "end", height: END_HEIGHT, end: parts.end });
  return { rows: placed(rows), columns, digits: Math.max(2, String(lastNumber).length) };
};

type Heading = Extract<ChangesRow, { readonly _tag: "Section" | "File" }>;
type WithoutPlace<Row> = Row extends Heading ? Omit<Row, "top" | "reach"> : Row;
type UnplacedRow = WithoutPlace<ChangesRow>;

/** The rows, with where their headings are and how far those reach. */
const placed = (rows: ReadonlyArray<UnplacedRow>): ReadonlyArray<ChangesRow> => {
  const total = rows.reduce((sum, { height }) => sum + height, 0);
  const out: Array<ChangesRow> = [];
  /** Where the next heading that ends the reach of a file, or of a section, is. */
  let fileEnd = total;
  let sectionEnd = total;
  let top = total;
  for (const row of rows.toReversed()) {
    top -= row.height;
    if (row._tag === "Section") out.push({ ...row, top, reach: sectionEnd - top });
    else if (row._tag === "File") out.push({ ...row, reach: fileEnd - top });
    else out.push(row);
    if (row._tag === "Section" || row._tag === "End") sectionEnd = top;
    if (row._tag !== "Line" && row._tag !== "Gap" && row._tag !== "Note" && row._tag !== "Room") fileEnd = top;
  }
  return out.reverse();
};

const topOf = (rows: ReadonlyArray<ChangesRow>, key: string): number | null => {
  let top = 0;
  for (const row of rows) {
    if (row.key === key) return top;
    top += row.height;
  }
  return null;
};

/** How far below the list's top a heading stays while what is under it goes by. */
export const stickyTop = (row: ChangesRow, hasSections: boolean): number =>
  row._tag === "File" && hasSections ? SECTION_HEIGHT : 0;

/** Whether the row has gone past the top, so that it is only seen as headings stay there. */
export const isPastTop = (
  rows: ReadonlyArray<ChangesRow>,
  key: string,
  place: ChangesPlace | null,
  hasSections: boolean,
): boolean => {
  const at = place === null ? null : topOf(rows, place.key);
  const top = topOf(rows, key);
  const row = rows.find((row) => row.key === key);
  if (place === null || at === null || top === null || row === undefined) return false;
  return top < at + place.offset + stickyTop(row, hasSections);
};
