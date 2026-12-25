export type DiffLineKind = "context" | "add" | "delete" | "meta";

export interface DiffLine {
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

/** Parses unified diff text into header lines and structured hunks with line numbers. */
export function parseUnifiedDiff(patch: string): ParsedDiff {
  if (patch === "") {
    return { headers: [], hunks: [], isBinary: false };
  }

  const normalized = patch.replace(/\r\n/g, "\n");
  const isBinary = BINARY_MARKER_RE.test(normalized) || GIT_BINARY_RE.test(normalized);
  const rawLines = normalized.split("\n");
  if (rawLines.length > 0 && rawLines[rawLines.length - 1] === "") {
    rawLines.pop();
  }

  const headers: Array<string> = [];
  const hunks: Array<DiffHunk> = [];

  interface MutableHunk {
    readonly header: string;
    readonly oldStart: number | null;
    readonly oldCount: number | null;
    readonly newStart: number | null;
    readonly newCount: number | null;
    readonly combined: boolean;
    readonly lines: Array<DiffLine>;
    oldLine: number | null;
    newLine: number | null;
  }

  let current: MutableHunk | null = null;

  const flush = () => {
    if (current === null) return;
    hunks.push({
      header: current.header,
      oldStart: current.oldStart,
      oldCount: current.oldCount,
      newStart: current.newStart,
      newCount: current.newCount,
      combined: current.combined,
      lines: current.lines,
    });
    current = null;
  };

  /** Whether the hunk has all of its lines, and what follows are the names of the patch's next file. */
  const isNextFile = (hunk: MutableHunk, index: number): boolean =>
    !hunk.combined &&
    hunk.oldLine! >= hunk.oldStart! + hunk.oldCount! &&
    hunk.newLine! >= hunk.newStart! + hunk.newCount! &&
    rawLines[index]!.startsWith("--- ") &&
    rawLines[index + 1]?.startsWith("+++ ") === true;

  for (const [index, line] of rawLines.entries()) {
    const stdMatch = STANDARD_HUNK_RE.exec(line);
    if (stdMatch) {
      flush();
      const oldStart = Number.parseInt(stdMatch[1]!, 10);
      const oldCount = stdMatch[2] !== undefined ? Number.parseInt(stdMatch[2], 10) : 1;
      const newStart = Number.parseInt(stdMatch[3]!, 10);
      const newCount = stdMatch[4] !== undefined ? Number.parseInt(stdMatch[4], 10) : 1;
      current = {
        header: line,
        oldStart,
        oldCount,
        newStart,
        newCount,
        combined: false,
        lines: [],
        oldLine: oldStart,
        newLine: newStart,
      };
      continue;
    }

    const combMatch = COMBINED_HUNK_RE.exec(line);
    if (combMatch) {
      flush();
      current = {
        header: line,
        oldStart: null,
        oldCount: null,
        newStart: null,
        newCount: null,
        combined: true,
        lines: [],
        oldLine: null,
        newLine: null,
      };
      continue;
    }

    if (current !== null && isNextFile(current, index)) flush();
    if (current === null) {
      headers.push(line);
      continue;
    }

    if (current.combined) {
      current.lines.push({
        kind: classifyCombinedLine(line),
        text: line,
        oldLine: null,
        newLine: null,
      });
      continue;
    }

    if (line.startsWith("\\")) {
      current.lines.push({
        kind: "meta",
        text: line,
        oldLine: null,
        newLine: null,
      });
    } else if (line.startsWith("+")) {
      current.lines.push({
        kind: "add",
        text: line.slice(1),
        oldLine: null,
        newLine: current.newLine !== null ? current.newLine++ : null,
      });
    } else if (line.startsWith("-")) {
      current.lines.push({
        kind: "delete",
        text: line.slice(1),
        oldLine: current.oldLine !== null ? current.oldLine++ : null,
        newLine: null,
      });
    } else if (line.startsWith(" ")) {
      current.lines.push({
        kind: "context",
        text: line.slice(1),
        oldLine: current.oldLine !== null ? current.oldLine++ : null,
        newLine: current.newLine !== null ? current.newLine++ : null,
      });
    } else if (line === "") {
      current.lines.push({
        kind: "context",
        text: "",
        oldLine: current.oldLine !== null ? current.oldLine++ : null,
        newLine: current.newLine !== null ? current.newLine++ : null,
      });
    } else {
      // Unprefixed diff metadata line starts a new section outside the hunk.
      flush();
      headers.push(line);
    }
  }

  flush();
  return { headers, hunks, isBinary };
}
