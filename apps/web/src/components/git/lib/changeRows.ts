import type { FileContent, GitComparedFile, GitComparison, GitFileChangeKind, GitLineChange } from "@hiramake/protocol";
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
import { contextOf, type DiffRow, firstLine, type HiddenLines, hiddenBefore, highlightSides } from "./diffRows";
import { type DiscardedFile, lastLineBefore } from "./discards";
import type { ChangesPlace, Discard } from "./GitDiffPanelModel";
import { type ChangesSection, type SectionFiles, type ShownFile, wholeSectionAction } from "./shownChanges";

const SECTION_HEIGHT = 48;
const FILE_HEIGHT = 36;
const GAP_HEIGHT = 24;
const NOTE_HEIGHT = 32;
const DISCARDED_LINES_HEIGHT = 28;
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
    /** In the old file. Null for an added line. */
    readonly oldLine: number | null;
    /** The same for all lines that follow each other and were added or deleted. Null for any other. */
    readonly change: GitLineChange | null;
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
      /** What can be done with all files in it at once. */
      readonly action: "discard" | "undo" | null;
      /** How far down the list it is. */
      readonly top: number;
      readonly reach: number;
    }
  | { readonly _tag: "File"; readonly file: ShownFile; readonly reach: number }
  | { readonly _tag: "DiscardedFile"; readonly file: DiscardedFile }
  | {
      readonly _tag: "Line";
      readonly file: ShownFile;
      readonly block: CodeBlock;
      readonly index: number;
      /** The change that the line is in, where that can be thrown away alone, and whether it is just about to go. */
      readonly change: GitLineChange | null;
      readonly underway: boolean;
    }
  /** In the place of a change that the user threw away. */
  | { readonly _tag: "DiscardedLines"; readonly discard: Discard }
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

/** The change that each line of the hunk is in. One that the patch was `cut` in is none, as its end is not known. */
const changesIn = (hunk: DiffHunk, cut: boolean): ReadonlyArray<GitLineChange | null> => {
  const out: Array<GitLineChange | null> = hunk.lines.map(() => null);
  if (hunk.combined) return out;
  let oldLine = firstLine(hunk.oldStart, hunk.oldCount);
  let newLine = firstLine(hunk.newStart, hunk.newCount);
  for (let begin = 0; begin < hunk.lines.length; begin++) {
    const { kind } = hunk.lines[begin]!;
    if (kind === "add" || kind === "delete") {
      let end = begin;
      const counts = { add: 0, delete: 0 };
      for (; end < hunk.lines.length; end++) {
        const next = hunk.lines[end]!.kind;
        if (next === "context") break;
        // What says that there is no newline belongs to the line before it.
        if (next !== "meta") counts[next]++;
      }
      const change = {
        from: { start: oldLine, count: counts.delete },
        to: { start: newLine, count: counts.add },
      };
      if (!cut || end < hunk.lines.length) out.fill(change, begin, end);
      oldLine += counts.delete;
      newLine += counts.add;
      begin = end - 1;
    } else if (kind === "context") {
      oldLine++;
      newLine++;
    }
  }
  return out;
};

const blockOf = (hunk: DiffHunk, language: HighlightLanguage | null, cut: boolean): CodeBlock => {
  const changes = changesIn(hunk, cut);
  return {
    language,
    lines: hunk.lines.map((line, index) => ({
      kind: line.kind,
      text: line.text,
      number: line.newLine ?? line.oldLine,
      sign: signOf(hunk, line),
      id: line.kind === "meta" ? `meta${index}` : `${line.oldLine ?? ""}+${line.newLine ?? ""}`,
      oldLine: line.oldLine,
      change: changes[index]!,
    })),
  };
};

/** What a patch without lines says. */
const noteWithoutLines = (headers: ReadonlyArray<string>): ChangesNote => {
  const mode = (name: string) => headers.find((header) => header.startsWith(name))?.slice(name.length);
  const from = mode("old mode ");
  const to = mode("new mode ");
  return from === undefined || to === undefined ? { _tag: "NoLines" } : { _tag: "Mode", from, to };
};

const readPatch = ({ path, patch, binary, truncated }: GitComparedFile): PatchBody => {
  const { hunks, headers, isBinary } = parseUnifiedDiff(patch ?? "");
  const language = languageOf(path);
  const parts: Array<Part> = [];
  let columns = 0;
  let lastNumber = 0;
  hunks.forEach((hunk, index) => {
    const hidden = hiddenBefore(hunks[index - 1], hunk);
    if (hidden.to >= hidden.from) parts.push({ _tag: "Hidden", hidden, context: contextOf(hunk) });
    const block = blockOf(hunk, language, truncated && index === hunks.length - 1);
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
            return {
              kind: "context" as const,
              text,
              number,
              sign: " ",
              id: `${oldLine}+${number}`,
              oldLine,
              change: null,
            };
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
    const result = highlightSides(block.lines, block.language);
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
  readonly filesOf: (section: ChangesSection, comparison: GitComparison) => SectionFiles;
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

/** Of files of these kinds there was one before, so that one change in them can go back alone. */
const CHANGED_IN_PARTS: ReadonlySet<GitFileChangeKind> = new Set(["modified", "renamed", "copied"]);

/** Where it begins now does not count: that moves as another change above it goes. */
const isSameChange = (one: GitLineChange, other: GitLineChange): boolean =>
  one.from.start === other.from.start && one.from.count === other.from.count && one.to.count === other.to.count;

/** The files, with those between them that the user threw the changes of away, by their paths. */
const withDiscarded = ({ files, discarded }: SectionFiles): ReadonlyArray<ShownFile | DiscardedFile> => {
  const left = discarded.toSorted((a, b) => (a.path < b.path ? -1 : 1));
  const out: Array<ShownFile | DiscardedFile> = [];
  for (const file of files) {
    while (left[0] !== undefined && left[0].path < file.path) out.push(left.shift()!);
    out.push(file);
  }
  return [...out, ...left];
};

export const fileRowKey = (key: string): string => `file|${key}`;
export const sectionRowKey = (key: string): string => `section|${key}`;

export const changesRows = (sections: ReadonlyArray<ChangesSection>, parts: RowParts): ChangesRows => {
  const rows: Array<UnplacedRow> = [];
  let columns = 0;
  let lastNumber = 0;

  const addNote = (note: ChangesNote, key: string, file: ShownFile | null) =>
    rows.push({ _tag: "Note", key: `note|${note._tag}|${key}`, height: NOTE_HEIGHT, note, file });

  /** Tells of the changes that are gone from the file, each after the last line that was before it or in it. */
  const discardedLines = ({ discarded }: ShownFile) => {
    const left = discarded.lines.flatMap((discard) =>
      discard.lines === null ? [] : [{ discard, after: lastLineBefore(discard.lines) }],
    );
    left.sort((a, b) => a.after - b.after);
    return (line: number) => {
      while (left[0] !== undefined && left[0].after <= line) {
        const { discard } = left.shift()!;
        const key = `discarded|${discard.id}`;
        rows.push({ _tag: "DiscardedLines", key, height: DISCARDED_LINES_HEIGHT, discard });
      }
    };
  };

  const addBlock = (block: CodeBlock, file: ShownFile, passed: (line: number) => void) => {
    const prefix = `line|${file.key}|`;
    const { underway } = file.discarded;
    const inParts = file.discardsTo !== null && CHANGED_IN_PARTS.has(file.changes.kind);
    block.lines.forEach((line, index) => {
      const change = inParts ? line.change : null;
      rows.push({
        _tag: "Line",
        key: prefix + line.id,
        height: CODE_ROW_HEIGHT,
        file,
        block,
        index,
        change,
        underway: change !== null && underway.some((other) => isSameChange(change, other)),
      });
      if (line.oldLine !== null) passed(line.oldLine);
    });
  };

  const addHidden = (
    { hidden, context }: Extract<Part, { readonly _tag: "Hidden" }>,
    file: ShownFile,
    passed: (line: number) => void,
  ) => {
    const key = gapKey(file, hidden);
    const past = parts.gaps.includes(key) ? parts.pastFile(file) : null;
    const block = past !== null && AsyncResult.isSuccess(past) ? hiddenBlock(hidden, past.value, file.path) : null;
    if (block !== null) {
      for (const { text } of block.lines) columns = Math.max(columns, columnsOf(text, TAB_SIZE));
      return addBlock(block, file, passed);
    }
    const state = past === null ? "closed" : AsyncResult.isInitial(past) ? "loading" : "failed";
    rows.push({ _tag: "Gap", key, height: GAP_HEIGHT, lines: hidden.to - hidden.from + 1, context, state });
    passed(hidden.to);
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
    const passed = discardedLines(file);
    passed(0);
    for (const part of body.parts) {
      if (part._tag === "Hidden") addHidden(part, file, passed);
      else addBlock(part.block, file, passed);
    }
    passed(Infinity);
    if (patched.value.truncated) addNote({ _tag: "Cut" }, file.key, file);
    columns = Math.max(columns, body.columns);
    lastNumber = Math.max(lastNumber, body.lastNumber);
    if (body.parts.length > 0) rows.push({ _tag: "Room", key: `room|${file.key}`, height: 8 });
  };

  for (const section of sections) {
    const open = parts.isOpen(section);
    const comparison = parts.comparisonOf(section);
    const listed = open && AsyncResult.isSuccess(comparison) ? parts.filesOf(section, comparison.value) : null;
    if (section.heading !== null) {
      const action = listed === null ? null : wholeSectionAction(section, listed);
      rows.push({ _tag: "Section", key: sectionRowKey(section.key), height: SECTION_HEIGHT, section, open, action });
    }
    if (!open) continue;
    if (AsyncResult.isInitial(comparison)) addNote({ _tag: "Loading" }, section.key, null);
    else if (AsyncResult.isFailure(comparison)) {
      addNote({ _tag: "Failed", cause: comparison.cause }, section.key, null);
    } else {
      const { files, totalFiles, filesTruncated } = comparison.value;
      if (filesTruncated) addNote({ _tag: "FilesLeftOut", shown: files.length, total: totalFiles }, section.key, null);
      for (const file of listed === null ? [] : withDiscarded(listed)) {
        if ("discard" in file) {
          rows.push({ _tag: "DiscardedFile", key: fileRowKey(file.key), height: FILE_HEIGHT, file });
        } else addFile(file);
      }
    }
  }
  if (parts.end !== null) rows.push({ _tag: "End", key: "end", height: END_HEIGHT, end: parts.end });
  return { rows: placed(rows), columns, digits: Math.max(2, String(lastNumber).length) };
};

type Heading = Extract<ChangesRow, { readonly _tag: "Section" | "File" }>;
type WithoutPlace<Row> = Row extends Heading ? Omit<Row, "top" | "reach"> : Row;
type UnplacedRow = WithoutPlace<ChangesRow>;

/** What is under the heading of a file. */
const IN_FILE: ReadonlySet<ChangesRow["_tag"]> = new Set(["Line", "DiscardedLines", "Gap", "Note", "Room"]);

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
    if (!IN_FILE.has(row._tag)) fileEnd = top;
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
