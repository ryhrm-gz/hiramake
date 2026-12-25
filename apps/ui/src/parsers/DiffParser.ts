export type DiffLineKind = "context" | "add" | "delete" | "meta";

interface DiffLine {
  readonly kind: DiffLineKind;
  readonly text: string;
  readonly oldLine: number | null;
  readonly newLine: number | null;
}

export interface DiffHunk {
  readonly header: string;
  readonly oldStart: number | null;
  readonly oldCount: number | null;
  readonly newStart: number | null;
  readonly newCount: number | null;
  readonly combined: boolean;
  readonly lines: ReadonlyArray<DiffLine>;
}

export interface ParsedDiff {
  readonly headers: ReadonlyArray<string>;
  readonly hunks: ReadonlyArray<DiffHunk>;
  readonly isBinary: boolean;
}

/** The sign that the patch has before the line's `text`, or none where the text still has it. */
export const signOf = ({ combined }: DiffHunk, { kind }: DiffLine): string | undefined => {
  if (combined) return undefined;
  switch (kind) {
    case "add":
      return "+";
    case "delete":
      return "-";
    case "context":
      return " ";
    case "meta":
      return undefined;
  }
};

const STANDARD_HUNK_RE = /^@@ -(\d+)(?:,(\d+))? \+(\d+)(?:,(\d+))? @@(.*)$/;
const COMBINED_HUNK_RE = /^@{3,} .* @{3,}(.*)$/;
const BINARY_MARKER_RE = /^Binary files .* differ$/m;
const GIT_BINARY_RE = /^GIT binary patch$/m;

const classifyCombinedLine = (line: string): DiffLineKind => {
  if (line.startsWith("\\")) return "meta";
  const prefix = line.slice(0, 2);
  if (prefix.includes("+") && !prefix.includes("-")) return "add";
  if (prefix.includes("-") && !prefix.includes("+")) return "delete";
  return "context";
};

/** A hunk's line count, which is left out when it is 1. */
const countOf = (digits: string | undefined): number => (digits === undefined ? 1 : Number(digits));

/** Parses unified diff text into header lines and structured hunks with line numbers. */
export function parseUnifiedDiff(patch: string): ParsedDiff {
  const normalized = patch.replace(/\r\n/g, "\n");
  const isBinary = BINARY_MARKER_RE.test(normalized) || GIT_BINARY_RE.test(normalized);
  const rawLines = normalized.split("\n");
  if (rawLines.at(-1) === "") rawLines.pop();

  const headers: Array<string> = [];
  const hunks: Array<DiffHunk> = [];
  /** The hunk that the next line belongs to, and that line's number in the old file and in the new one. */
  let current: (DiffHunk & { readonly lines: Array<DiffLine> }) | null = null;
  let oldLine = 0;
  let newLine = 0;

  /** Whether the hunk has all of its lines, and what follows are the names of the patch's next file. */
  const isNextFile = (hunk: DiffHunk, index: number): boolean =>
    !hunk.combined &&
    oldLine >= hunk.oldStart! + hunk.oldCount! &&
    newLine >= hunk.newStart! + hunk.newCount! &&
    rawLines[index]!.startsWith("--- ") &&
    rawLines[index + 1]?.startsWith("+++ ") === true;

  for (const [index, line] of rawLines.entries()) {
    const stdMatch = STANDARD_HUNK_RE.exec(line);
    if (stdMatch) {
      oldLine = Number(stdMatch[1]);
      newLine = Number(stdMatch[3]);
      current = {
        header: line,
        oldStart: oldLine,
        oldCount: countOf(stdMatch[2]),
        newStart: newLine,
        newCount: countOf(stdMatch[4]),
        combined: false,
        lines: [],
      };
      hunks.push(current);
      continue;
    }

    if (COMBINED_HUNK_RE.test(line)) {
      current = {
        header: line,
        oldStart: null,
        oldCount: null,
        newStart: null,
        newCount: null,
        combined: true,
        lines: [],
      };
      hunks.push(current);
      continue;
    }

    if (current !== null && isNextFile(current, index)) current = null;
    if (current === null) {
      headers.push(line);
      continue;
    }

    if (current.combined) {
      current.lines.push({ kind: classifyCombinedLine(line), text: line, oldLine: null, newLine: null });
    } else if (line.startsWith("\\")) {
      current.lines.push({ kind: "meta", text: line, oldLine: null, newLine: null });
    } else if (line.startsWith("+")) {
      current.lines.push({ kind: "add", text: line.slice(1), oldLine: null, newLine: newLine++ });
    } else if (line.startsWith("-")) {
      current.lines.push({ kind: "delete", text: line.slice(1), oldLine: oldLine++, newLine: null });
    } else if (line === "" || line.startsWith(" ")) {
      current.lines.push({ kind: "context", text: line.slice(1), oldLine: oldLine++, newLine: newLine++ });
    } else {
      // Unprefixed diff metadata line starts a new section outside the hunk.
      current = null;
      headers.push(line);
    }
  }

  return { headers, hunks, isBinary };
}
