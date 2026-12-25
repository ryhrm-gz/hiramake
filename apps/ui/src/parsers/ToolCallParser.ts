import { Option, Predicate, Schema } from "effect";
import { normalizeCwd } from "@hiramake/protocol";
import { splitLines } from "./CodeHighlighter";

export interface InlineSegment {
  readonly text: string;
  readonly changed: boolean;
}

export type TextDiffRow =
  | {
      readonly _tag: "Line";
      readonly kind: "context" | "add" | "delete";
      readonly text: string;
      readonly segments?: ReadonlyArray<InlineSegment> | undefined;
    }
  | { readonly _tag: "Collapsed"; readonly count: number };

export interface ComputedTextDiff {
  readonly rows: ReadonlyArray<TextDiffRow>;
  readonly additions: number;
  readonly deletions: number;
}

export interface ParsedEditEntry {
  readonly oldText: string;
  readonly newText: string;
  readonly replaceAll: boolean;
  readonly diff: ComputedTextDiff;
}

export interface TodoDisplayItem {
  readonly label: string;
  readonly status: string;
}

export interface QuestionChoice {
  readonly label: string;
  readonly description: string | null;
  readonly preview: string | null;
}

export interface QuestionItem {
  readonly question: string;
  readonly header: string | null;
  readonly options: ReadonlyArray<QuestionChoice>;
  readonly multiSelect: boolean;
}

export type ParsedToolInput =
  | {
      readonly _tag: "Bash";
      readonly command: string;
      readonly description: string | null;
      readonly cwd: string | null;
      readonly timeoutMs: number | null;
      readonly background: boolean;
      readonly dangerouslyDisableSandbox: boolean;
      readonly allowedDomains: ReadonlyArray<string>;
    }
  | {
      readonly _tag: "Edit";
      readonly filePath: string | null;
      readonly edits: ReadonlyArray<ParsedEditEntry>;
      readonly totalAdditions: number;
      readonly totalDeletions: number;
    }
  | {
      readonly _tag: "Patch";
      readonly filePath: string | null;
      readonly patch: string;
    }
  | {
      readonly _tag: "Write";
      readonly filePath: string;
      readonly content: string | null;
      readonly lineCount: number | null;
      readonly overwrite: boolean;
      readonly append: boolean;
    }
  | {
      readonly _tag: "Read";
      readonly filePath: string;
      readonly offset: number | null;
      readonly limit: number | null;
      readonly startLine: number | null;
      readonly endLine: number | null;
      readonly pages: string | null;
    }
  | {
      readonly _tag: "Grep";
      readonly pattern: string;
      readonly path: string | null;
      readonly glob: string | null;
      readonly fileType: string | null;
      readonly outputMode: string | null;
      readonly caseInsensitive: boolean;
      readonly multiline: boolean;
    }
  | {
      readonly _tag: "Glob";
      readonly pattern: string | null;
      readonly path: string | null;
    }
  | {
      readonly _tag: "WebFetch";
      readonly url: string;
      readonly prompt: string | null;
    }
  | {
      readonly _tag: "WebSearch";
      readonly query: string;
      readonly allowedDomains: ReadonlyArray<string>;
      readonly blockedDomains: ReadonlyArray<string>;
    }
  | {
      readonly _tag: "Agent";
      readonly description: string | null;
      readonly prompt: string | null;
      readonly subagentType: string | null;
      readonly model: string | null;
      readonly isolation: string | null;
      readonly background: boolean;
      readonly name: string | null;
    }
  | {
      readonly _tag: "NotebookEdit";
      readonly notebookPath: string;
      readonly editMode: string | null;
      readonly cellType: string | null;
      readonly cellId: string | null;
      readonly newSource: string | null;
    }
  | {
      readonly _tag: "Todo";
      readonly items: ReadonlyArray<TodoDisplayItem>;
    }
  | {
      readonly _tag: "AskQuestion";
      readonly questions: ReadonlyArray<QuestionItem>;
      readonly answers: Readonly<Record<string, string>> | null;
    }
  | {
      readonly _tag: "Raw";
      readonly inputJson: string;
    };

export interface ToolSummaryMeta {
  readonly subtitle: string | null;
  readonly additions: number | null;
  readonly deletions: number | null;
}

/** Formats a file path relative to `cwd` when inside it, otherwise returns it unchanged. */
export const formatToolPath = (filePath: string, cwd?: string | undefined): string => {
  if (!cwd) return filePath;
  const root = normalizeCwd(cwd);
  if (root === "") return filePath;
  if (filePath === root) return ".";
  if (root === "/" || /^[A-Za-z]:[\\/]$/.test(root)) {
    return filePath.startsWith(root) ? filePath.slice(root.length) : filePath;
  }
  if (filePath.startsWith(`${root}/`) || filePath.startsWith(`${root}\\`)) {
    return filePath.slice(root.length + 1);
  }
  return filePath;
};

const CONTEXT_LINES = 3;
const MIN_COLLAPSE = 3;
const MAX_DP_CELLS = 250_000;
const MAX_INTRALINE_PAIR_COUNT = 20;

const isWholeLines = (text: string): boolean => text === "" || text.endsWith("\n");

/** The lines of a text in a diff. `closed`: a line end only closes its line, and does not begin an empty one. */
const diffLines = (text: string, closed: boolean): ReadonlyArray<string> =>
  closed || text === "" ? splitLines(text) : text.replace(/\r\n/g, "\n").split("\n");

type RawDiffLine = {
  readonly _tag: "Line";
  readonly kind: "context" | "add" | "delete";
  readonly text: string;
  segments?: ReadonlyArray<InlineSegment> | undefined;
};

const buildInlineSegments = (
  prefix: string,
  changed: string,
  suffix: string,
): ReadonlyArray<InlineSegment> | undefined => {
  if (changed === "") return undefined;
  const segments: Array<InlineSegment> = [];
  if (prefix !== "") segments.push({ text: prefix, changed: false });
  segments.push({ text: changed, changed: true });
  if (suffix !== "") segments.push({ text: suffix, changed: false });
  return segments;
};

const attachIntralineHighlights = (rows: Array<RawDiffLine>): void => {
  let i = 0;
  while (i < rows.length) {
    if (rows[i]?.kind !== "delete") {
      i++;
      continue;
    }
    const delStart = i;
    while (i < rows.length && rows[i]?.kind === "delete") i++;
    const delEnd = i;
    const addStart = i;
    while (i < rows.length && rows[i]?.kind === "add") i++;
    const addEnd = i;

    const delCount = delEnd - delStart;
    const addCount = addEnd - addStart;
    if (delCount === 0 || delCount !== addCount || delCount > MAX_INTRALINE_PAIR_COUNT) {
      continue;
    }

    for (let k = 0; k < delCount; k++) {
      const delRow = rows[delStart + k];
      const addRow = rows[addStart + k];
      if (!delRow || !addRow) continue;

      const aChars = Array.from(delRow.text);
      const bChars = Array.from(addRow.text);
      const minChars = Math.min(aChars.length, bChars.length);

      let p = 0;
      while (p < minChars && aChars[p] === bChars[p]) p++;

      let s = 0;
      while (s < minChars - p && aChars[aChars.length - 1 - s] === bChars[bChars.length - 1 - s]) {
        s++;
      }

      if (p + s === 0 || (p + s) / Math.max(1, minChars) < 0.2) {
        continue;
      }

      const prefixStr = aChars.slice(0, p).join("");
      const delMid = aChars.slice(p, aChars.length - s).join("");
      const addMid = bChars.slice(p, bChars.length - s).join("");
      const suffixStr = s > 0 ? aChars.slice(aChars.length - s).join("") : "";

      const delSegments = buildInlineSegments(prefixStr, delMid, suffixStr);
      if (delSegments !== undefined) delRow.segments = delSegments;

      const addSegments = buildInlineSegments(prefixStr, addMid, suffixStr);
      if (addSegments !== undefined) addRow.segments = addSegments;
    }
  }
};

const collapseContextRows = (rows: ReadonlyArray<RawDiffLine>, hasChanges: boolean): ReadonlyArray<TextDiffRow> => {
  if (!hasChanges) {
    if (rows.length <= 10) return rows;
    return [...rows.slice(0, 6), { _tag: "Collapsed", count: rows.length - 6 }];
  }

  const out: Array<TextDiffRow> = [];
  let i = 0;
  while (i < rows.length) {
    const row = rows[i];
    if (!row) break;
    if (row.kind !== "context") {
      out.push(row);
      i++;
      continue;
    }
    const start = i;
    while (i < rows.length && rows[i]?.kind === "context") i++;
    const end = i;
    const len = end - start;

    const isLeading = start === 0;
    const isTrailing = end === rows.length;

    if (isLeading) {
      if (len >= CONTEXT_LINES + MIN_COLLAPSE) {
        out.push({ _tag: "Collapsed", count: len - CONTEXT_LINES });
        out.push(...rows.slice(end - CONTEXT_LINES, end));
      } else {
        out.push(...rows.slice(start, end));
      }
    } else if (isTrailing) {
      if (len >= CONTEXT_LINES + MIN_COLLAPSE) {
        out.push(...rows.slice(start, start + CONTEXT_LINES));
        out.push({ _tag: "Collapsed", count: len - CONTEXT_LINES });
      } else {
        out.push(...rows.slice(start, end));
      }
    } else {
      if (len >= 2 * CONTEXT_LINES + MIN_COLLAPSE) {
        out.push(...rows.slice(start, start + CONTEXT_LINES));
        out.push({ _tag: "Collapsed", count: len - 2 * CONTEXT_LINES });
        out.push(...rows.slice(end - CONTEXT_LINES, end));
      } else {
        out.push(...rows.slice(start, end));
      }
    }
  }
  return out;
};

/** Computes a line-level and intraline diff with collapsed unchanged context runs. */
export const computeTextDiff = (oldText: string, newText: string): ComputedTextDiff => {
  // Where only one side ends its last line, that is a change to show.
  const closed = isWholeLines(oldText) && isWholeLines(newText);
  const oldLines = diffLines(oldText, closed);
  const newLines = diffLines(newText, closed);

  let prefixLen = 0;
  const minLen = Math.min(oldLines.length, newLines.length);
  while (prefixLen < minLen && oldLines[prefixLen] === newLines[prefixLen]) {
    prefixLen++;
  }

  let suffixLen = 0;
  while (
    suffixLen < minLen - prefixLen &&
    oldLines[oldLines.length - 1 - suffixLen] === newLines[newLines.length - 1 - suffixLen]
  ) {
    suffixLen++;
  }

  const midOld = oldLines.slice(prefixLen, oldLines.length - suffixLen);
  const midNew = newLines.slice(prefixLen, newLines.length - suffixLen);
  const m = midOld.length;
  const n = midNew.length;

  const rawRows: Array<RawDiffLine> = [];

  for (let p = 0; p < prefixLen; p++) {
    rawRows.push({ _tag: "Line", kind: "context", text: oldLines[p]! });
  }

  if (m === 0 && n > 0) {
    for (const line of midNew) rawRows.push({ _tag: "Line", kind: "add", text: line });
  } else if (n === 0 && m > 0) {
    for (const line of midOld) rawRows.push({ _tag: "Line", kind: "delete", text: line });
  } else if (m > 0 && n > 0) {
    if (m * n <= MAX_DP_CELLS) {
      const cols = n + 1;
      const dp = new Uint32Array((m + 1) * cols);
      for (let i = m - 1; i >= 0; i--) {
        const oldLine = midOld[i]!;
        for (let j = n - 1; j >= 0; j--) {
          if (oldLine === midNew[j]) {
            dp[i * cols + j] = 1 + dp[(i + 1) * cols + (j + 1)]!;
          } else {
            const down = dp[(i + 1) * cols + j]!;
            const right = dp[i * cols + (j + 1)]!;
            dp[i * cols + j] = down >= right ? down : right;
          }
        }
      }

      let i = 0;
      let j = 0;
      while (i < m && j < n) {
        if (midOld[i] === midNew[j]) {
          rawRows.push({ _tag: "Line", kind: "context", text: midOld[i]! });
          i++;
          j++;
        } else {
          const down = dp[(i + 1) * cols + j]!;
          const right = dp[i * cols + (j + 1)]!;
          if (down >= right) {
            rawRows.push({ _tag: "Line", kind: "delete", text: midOld[i]! });
            i++;
          } else {
            rawRows.push({ _tag: "Line", kind: "add", text: midNew[j]! });
            j++;
          }
        }
      }
      while (i < m) {
        rawRows.push({ _tag: "Line", kind: "delete", text: midOld[i]! });
        i++;
      }
      while (j < n) {
        rawRows.push({ _tag: "Line", kind: "add", text: midNew[j]! });
        j++;
      }
    } else {
      for (const line of midOld) rawRows.push({ _tag: "Line", kind: "delete", text: line });
      for (const line of midNew) rawRows.push({ _tag: "Line", kind: "add", text: line });
    }
  }

  for (let s = oldLines.length - suffixLen; s < oldLines.length; s++) {
    rawRows.push({ _tag: "Line", kind: "context", text: oldLines[s]! });
  }

  let additions = 0;
  let deletions = 0;
  for (const row of rawRows) {
    if (row.kind === "add") additions++;
    else if (row.kind === "delete") deletions++;
  }

  attachIntralineHighlights(rawRows);
  const rows = collapseContextRows(rawRows, additions > 0 || deletions > 0);

  return { rows, additions, deletions };
};

const OptString = Schema.optional(Schema.NullOr(Schema.String));
const OptNumber = Schema.optional(Schema.NullOr(Schema.Number));
const OptBoolean = Schema.optional(Schema.NullOr(Schema.Boolean));
const OptStringArray = Schema.optional(Schema.NullOr(Schema.Array(Schema.String)));

const JsonRecordSchema = Schema.fromJsonString(Schema.Record(Schema.String, Schema.Unknown));
const decodeJsonRecord = Schema.decodeUnknownOption(JsonRecordSchema);

const BashSchema = Schema.Struct({
  command: OptString,
  CommandLine: OptString,
  cmd: OptString,
  description: OptString,
  toolSummary: OptString,
  cwd: OptString,
  Cwd: OptString,
  timeout: OptNumber,
  run_in_background: OptBoolean,
  IsDaemon: OptBoolean,
  dangerouslyDisableSandbox: OptBoolean,
  allowed_domains: OptStringArray,
});
const decodeBash = Schema.decodeUnknownOption(BashSchema);

const ClaudeEditItemSchema = Schema.Struct({
  old_string: Schema.String,
  new_string: Schema.String,
  replace_all: OptBoolean,
});

const AgyEditItemSchema = Schema.Struct({
  Target: Schema.String,
  Replacement: Schema.String,
});

const ReplacementChunkItemSchema = Schema.Struct({
  TargetContent: Schema.String,
  ReplacementContent: Schema.String,
  AllowMultiple: OptBoolean,
});

const EditSchema = Schema.Struct({
  file_path: OptString,
  Path: OptString,
  path: OptString,
  TargetFile: OptString,
  edits: Schema.optional(Schema.NullOr(Schema.Array(ClaudeEditItemSchema))),
  Edits: Schema.optional(Schema.NullOr(Schema.Array(AgyEditItemSchema))),
  ReplacementChunks: Schema.optional(Schema.NullOr(Schema.Array(ReplacementChunkItemSchema))),
  old_string: OptString,
  new_string: OptString,
  replace_all: OptBoolean,
  Target: OptString,
  Replacement: OptString,
  TargetContent: OptString,
  ReplacementContent: OptString,
  AllowMultiple: OptBoolean,
  old_str: OptString,
  new_str: OptString,
});
const decodeEdit = Schema.decodeUnknownOption(EditSchema);

const PatchSchema = Schema.Struct({
  patch: OptString,
  diff: OptString,
  file_path: OptString,
  Path: OptString,
  path: OptString,
});
const decodePatch = Schema.decodeUnknownOption(PatchSchema);

const WriteSchema = Schema.Struct({
  file_path: OptString,
  Path: OptString,
  path: OptString,
  TargetFile: OptString,
  content: OptString,
  Content: OptString,
  CodeContent: OptString,
  Overwrite: OptBoolean,
  Append: OptBoolean,
});
const decodeWrite = Schema.decodeUnknownOption(WriteSchema);

const ReadSchema = Schema.Struct({
  file_path: OptString,
  Path: OptString,
  path: OptString,
  AbsolutePath: OptString,
  offset: OptNumber,
  limit: OptNumber,
  StartLine: OptNumber,
  EndLine: OptNumber,
  pages: OptString,
});
const decodeRead = Schema.decodeUnknownOption(ReadSchema);

const GrepSchema = Schema.Struct({
  pattern: OptString,
  Query: OptString,
  query: OptString,
  path: OptString,
  SearchPath: OptString,
  glob: OptString,
  type: OptString,
  output_mode: OptString,
  "-i": OptBoolean,
  multiline: OptBoolean,
});
const decodeGrep = Schema.decodeUnknownOption(GrepSchema);

const GlobSchema = Schema.Struct({
  pattern: OptString,
  Pattern: OptString,
  path: OptString,
  SearchDirectory: OptString,
  DirectoryPath: OptString,
});
const decodeGlob = Schema.decodeUnknownOption(GlobSchema);

const WebFetchSchema = Schema.Struct({
  url: OptString,
  Url: OptString,
  prompt: OptString,
});
const decodeWebFetch = Schema.decodeUnknownOption(WebFetchSchema);

const WebSearchSchema = Schema.Struct({
  query: OptString,
  domain: OptString,
  allowed_domains: OptStringArray,
  blocked_domains: OptStringArray,
});
const decodeWebSearch = Schema.decodeUnknownOption(WebSearchSchema);

const AgentSchema = Schema.Struct({
  description: OptString,
  Role: OptString,
  prompt: OptString,
  Prompt: OptString,
  subagent_type: OptString,
  TypeName: OptString,
  model: OptString,
  Model: OptString,
  isolation: OptString,
  Workspace: OptString,
  run_in_background: OptBoolean,
  name: OptString,
});
const decodeAgent = Schema.decodeUnknownOption(AgentSchema);

const NotebookEditSchema = Schema.Struct({
  notebook_path: OptString,
  edit_mode: OptString,
  cell_type: OptString,
  cell_id: OptString,
  new_source: OptString,
});
const decodeNotebookEdit = Schema.decodeUnknownOption(NotebookEditSchema);

const TodoSchema = Schema.Struct({
  todos: Schema.optional(
    Schema.NullOr(
      Schema.Array(
        Schema.Struct({
          content: Schema.String,
          status: Schema.String,
        }),
      ),
    ),
  ),
  steps: Schema.optional(
    Schema.NullOr(
      Schema.Array(
        Schema.Struct({
          title: Schema.String,
          status: Schema.String,
        }),
      ),
    ),
  ),
});
const decodeTodo = Schema.decodeUnknownOption(TodoSchema);

const QuestionOptionObjSchema = Schema.Struct({
  label: Schema.String,
  description: OptString,
  preview: OptString,
});

const AskQuestionSchema = Schema.Struct({
  questions: Schema.optional(
    Schema.NullOr(
      Schema.Array(
        Schema.Struct({
          question: Schema.String,
          header: OptString,
          options: Schema.Array(Schema.Union([QuestionOptionObjSchema, Schema.String])),
          multiSelect: OptBoolean,
          is_multi_select: OptBoolean,
        }),
      ),
    ),
  ),
  answers: Schema.optional(Schema.NullOr(Schema.Record(Schema.String, Schema.String))),
});
const decodeAskQuestion = Schema.decodeUnknownOption(AskQuestionSchema);

const nonEmptyString = (value: string | null | undefined): string | null =>
  Predicate.isString(value) && value.trim() !== "" ? value : null;

const firstNonEmpty = (...values: ReadonlyArray<string | null | undefined>): string | null => {
  for (const v of values) {
    const s = nonEmptyString(v);
    if (s !== null) return s;
  }
  return null;
};

const firstNumber = (...values: ReadonlyArray<number | null | undefined>): number | null => {
  for (const v of values) {
    if (Predicate.isNumber(v) && Number.isFinite(v)) return v;
  }
  return null;
};

const tryParseBash = (raw: Record<string, unknown>): ParsedToolInput | null => {
  const decoded = decodeBash(raw);
  if (Option.isNone(decoded)) return null;
  const v = decoded.value;
  const command = firstNonEmpty(v.command, v.CommandLine, v.cmd);
  if (command === null) return null;
  return {
    _tag: "Bash",
    command,
    description: firstNonEmpty(v.description, v.toolSummary),
    cwd: firstNonEmpty(v.cwd, v.Cwd),
    timeoutMs: firstNumber(v.timeout),
    background: v.run_in_background === true || v.IsDaemon === true,
    dangerouslyDisableSandbox: v.dangerouslyDisableSandbox === true,
    allowedDomains: v.allowed_domains ?? [],
  };
};

const makeEditEntry = (oldText: string, newText: string, replaceAll: boolean): ParsedEditEntry => ({
  oldText,
  newText,
  replaceAll,
  diff: computeTextDiff(oldText, newText),
});

const tryParseEdit = (raw: Record<string, unknown>): ParsedToolInput | null => {
  const decoded = decodeEdit(raw);
  if (Option.isNone(decoded)) return null;
  const v = decoded.value;
  const filePath = firstNonEmpty(v.file_path, v.Path, v.path, v.TargetFile);

  const entries: Array<ParsedEditEntry> = [];
  if (v.edits && v.edits.length > 0) {
    for (const item of v.edits) {
      entries.push(makeEditEntry(item.old_string, item.new_string, item.replace_all === true));
    }
  } else if (v.Edits && v.Edits.length > 0) {
    for (const item of v.Edits) {
      entries.push(makeEditEntry(item.Target, item.Replacement, false));
    }
  } else if (v.ReplacementChunks && v.ReplacementChunks.length > 0) {
    for (const item of v.ReplacementChunks) {
      entries.push(makeEditEntry(item.TargetContent, item.ReplacementContent, item.AllowMultiple === true));
    }
  } else if (Predicate.isString(v.old_string) && Predicate.isString(v.new_string)) {
    entries.push(makeEditEntry(v.old_string, v.new_string, v.replace_all === true));
  } else if (Predicate.isString(v.Target) && Predicate.isString(v.Replacement)) {
    entries.push(makeEditEntry(v.Target, v.Replacement, false));
  } else if (Predicate.isString(v.TargetContent) && Predicate.isString(v.ReplacementContent)) {
    entries.push(makeEditEntry(v.TargetContent, v.ReplacementContent, v.AllowMultiple === true));
  } else if (Predicate.isString(v.old_str) && Predicate.isString(v.new_str)) {
    entries.push(makeEditEntry(v.old_str, v.new_str, false));
  }

  if (entries.length === 0) return null;

  let totalAdditions = 0;
  let totalDeletions = 0;
  for (const entry of entries) {
    totalAdditions += entry.diff.additions;
    totalDeletions += entry.diff.deletions;
  }

  return {
    _tag: "Edit",
    filePath,
    edits: entries,
    totalAdditions,
    totalDeletions,
  };
};

const tryParsePatch = (raw: Record<string, unknown>, requireHunkMarker: boolean): ParsedToolInput | null => {
  const decoded = decodePatch(raw);
  if (Option.isNone(decoded)) return null;
  const v = decoded.value;
  const patch = firstNonEmpty(v.patch, v.diff);
  if (patch === null) return null;
  if (requireHunkMarker && !patch.includes("@@ ")) return null;
  return {
    _tag: "Patch",
    filePath: firstNonEmpty(v.file_path, v.Path, v.path),
    patch,
  };
};

const tryParseWrite = (raw: Record<string, unknown>, requireContent: boolean): ParsedToolInput | null => {
  const decoded = decodeWrite(raw);
  if (Option.isNone(decoded)) return null;
  const v = decoded.value;
  const filePath = firstNonEmpty(v.file_path, v.Path, v.path, v.TargetFile);
  if (filePath === null) return null;
  const content = Predicate.isString(v.content)
    ? v.content
    : Predicate.isString(v.Content)
      ? v.Content
      : Predicate.isString(v.CodeContent)
        ? v.CodeContent
        : null;
  if (requireContent && content === null) return null;
  return {
    _tag: "Write",
    filePath,
    content,
    lineCount: content !== null ? splitLines(content).length : null,
    overwrite: v.Overwrite === true,
    append: v.Append === true,
  };
};

const tryParseRead = (raw: Record<string, unknown>): ParsedToolInput | null => {
  const decoded = decodeRead(raw);
  if (Option.isNone(decoded)) return null;
  const v = decoded.value;
  const filePath = firstNonEmpty(v.file_path, v.Path, v.path, v.AbsolutePath);
  if (filePath === null) return null;
  return {
    _tag: "Read",
    filePath,
    offset: firstNumber(v.offset),
    limit: firstNumber(v.limit),
    startLine: firstNumber(v.StartLine),
    endLine: firstNumber(v.EndLine),
    pages: firstNonEmpty(v.pages),
  };
};

const tryParseGrep = (raw: Record<string, unknown>): ParsedToolInput | null => {
  const decoded = decodeGrep(raw);
  if (Option.isNone(decoded)) return null;
  const v = decoded.value;
  const pattern = firstNonEmpty(v.pattern, v.Query, v.query);
  if (pattern === null) return null;
  return {
    _tag: "Grep",
    pattern,
    path: firstNonEmpty(v.path, v.SearchPath),
    glob: firstNonEmpty(v.glob),
    fileType: firstNonEmpty(v.type),
    outputMode: firstNonEmpty(v.output_mode),
    caseInsensitive: v["-i"] === true,
    multiline: v.multiline === true,
  };
};

const tryParseGlob = (raw: Record<string, unknown>, allowPathOnly: boolean): ParsedToolInput | null => {
  const decoded = decodeGlob(raw);
  if (Option.isNone(decoded)) return null;
  const v = decoded.value;
  const pattern = firstNonEmpty(v.pattern, v.Pattern);
  const path = firstNonEmpty(v.path, v.SearchDirectory, v.DirectoryPath);
  if (pattern === null && !(allowPathOnly && path !== null)) return null;
  return { _tag: "Glob", pattern, path };
};

const tryParseWebFetch = (raw: Record<string, unknown>): ParsedToolInput | null => {
  const decoded = decodeWebFetch(raw);
  if (Option.isNone(decoded)) return null;
  const v = decoded.value;
  const url = firstNonEmpty(v.url, v.Url);
  if (url === null) return null;
  return {
    _tag: "WebFetch",
    url,
    prompt: firstNonEmpty(v.prompt),
  };
};

const tryParseWebSearch = (raw: Record<string, unknown>): ParsedToolInput | null => {
  const decoded = decodeWebSearch(raw);
  if (Option.isNone(decoded)) return null;
  const v = decoded.value;
  const query = firstNonEmpty(v.query);
  if (query === null) return null;
  const domain = firstNonEmpty(v.domain);
  const allowedDomains =
    v.allowed_domains && v.allowed_domains.length > 0 ? v.allowed_domains : domain !== null ? [domain] : [];
  return {
    _tag: "WebSearch",
    query,
    allowedDomains,
    blockedDomains: v.blocked_domains ?? [],
  };
};

const tryParseAgent = (raw: Record<string, unknown>): ParsedToolInput | null => {
  const decoded = decodeAgent(raw);
  if (Option.isNone(decoded)) return null;
  const v = decoded.value;
  const description = firstNonEmpty(v.description, v.Role);
  const prompt = firstNonEmpty(v.prompt, v.Prompt);
  if (description === null && prompt === null) return null;
  return {
    _tag: "Agent",
    description,
    prompt,
    subagentType: firstNonEmpty(v.subagent_type, v.TypeName),
    model: firstNonEmpty(v.model, v.Model),
    isolation: firstNonEmpty(v.isolation, v.Workspace),
    background: v.run_in_background === true,
    name: firstNonEmpty(v.name),
  };
};

const tryParseNotebookEdit = (raw: Record<string, unknown>): ParsedToolInput | null => {
  const decoded = decodeNotebookEdit(raw);
  if (Option.isNone(decoded)) return null;
  const v = decoded.value;
  const notebookPath = firstNonEmpty(v.notebook_path);
  if (notebookPath === null) return null;
  return {
    _tag: "NotebookEdit",
    notebookPath,
    editMode: firstNonEmpty(v.edit_mode),
    cellType: firstNonEmpty(v.cell_type),
    cellId: firstNonEmpty(v.cell_id),
    newSource: Predicate.isString(v.new_source) ? v.new_source : null,
  };
};

const tryParseTodo = (raw: Record<string, unknown>): ParsedToolInput | null => {
  const decoded = decodeTodo(raw);
  if (Option.isNone(decoded)) return null;
  const v = decoded.value;
  const items: Array<TodoDisplayItem> =
    v.todos && v.todos.length > 0
      ? v.todos.map((t) => ({ label: t.content, status: t.status }))
      : v.steps && v.steps.length > 0
        ? v.steps.map((s) => ({ label: s.title, status: s.status }))
        : [];
  if (items.length === 0) return null;
  return { _tag: "Todo", items };
};

const tryParseAskQuestion = (raw: Record<string, unknown>): ParsedToolInput | null => {
  const decoded = decodeAskQuestion(raw);
  if (Option.isNone(decoded)) return null;
  const v = decoded.value;
  if (!v.questions || v.questions.length === 0) return null;

  const questions: Array<QuestionItem> = [];
  for (const q of v.questions) {
    const questionText = nonEmptyString(q.question);
    if (questionText === null) return null;

    const options: Array<QuestionChoice> = [];
    for (const opt of q.options) {
      if (Predicate.isString(opt)) {
        const label = nonEmptyString(opt);
        if (label !== null) {
          options.push({ label, description: null, preview: null });
        }
      } else {
        const label = nonEmptyString(opt.label);
        if (label !== null) {
          options.push({
            label,
            description: firstNonEmpty(opt.description),
            preview: firstNonEmpty(opt.preview),
          });
        }
      }
    }
    if (options.length === 0) return null;

    questions.push({
      question: questionText,
      header: firstNonEmpty(q.header),
      options,
      multiSelect: q.multiSelect === true || q.is_multi_select === true,
    });
  }

  return {
    _tag: "AskQuestion",
    questions,
    answers: v.answers ?? null,
  };
};

/** Parses tool input JSON into a structured representation for rich rendering, falling back to `Raw`. */
/** The tools, of either provider, that only read: a call of one changes no file. */
const READ_ONLY_TOOLS: ReadonlySet<string> = new Set([
  "read",
  "read_file",
  "view_file",
  "grep",
  "grep_search",
  "search_files",
  "ripgrep",
  "rg",
  "glob",
  "find_by_name",
  "list_dir",
  "webfetch",
  "read_url_content",
  "websearch",
  "search_web",
  "todowrite",
  "update_steps",
  "askuserquestion",
  "ask_question",
]);

/** Whether a call of `toolName` surely changes no file. An unknown tool may. */
export const isReadOnlyTool = (toolName: string): boolean => READ_ONLY_TOOLS.has(toolName.trim().toLowerCase());

export const parseToolInput = (toolName: string, inputJson: string): ParsedToolInput => {
  const recordOpt = decodeJsonRecord(inputJson);
  if (Option.isNone(recordOpt)) {
    return { _tag: "Raw", inputJson };
  }
  const raw = recordOpt.value;
  const normalized = toolName.trim().toLowerCase();

  let parsed: ParsedToolInput | null = null;
  let matchedExplicitName = true;

  switch (normalized) {
    case "bash":
    case "run_command":
    case "shell":
    case "execute":
    case "execute_command":
    case "terminal":
      parsed = tryParseBash(raw);
      break;
    case "edit":
    case "multiedit":
    case "edit_file":
    case "replace_file_content":
    case "multi_replace_file_content":
    case "str_replace_editor":
      parsed = tryParseEdit(raw);
      break;
    case "apply_patch":
    case "patch":
      parsed = tryParsePatch(raw, false);
      break;
    case "write":
    case "write_file":
    case "write_to_file":
    case "create_file":
      parsed = tryParseWrite(raw, false);
      break;
    case "read":
    case "read_file":
    case "view_file":
      parsed = tryParseRead(raw);
      break;
    case "grep":
    case "grep_search":
    case "search_files":
    case "ripgrep":
    case "rg":
      parsed = tryParseGrep(raw);
      break;
    case "glob":
    case "find_by_name":
      parsed = tryParseGlob(raw, false);
      break;
    case "list_dir":
      parsed = tryParseGlob(raw, true);
      break;
    case "webfetch":
    case "read_url_content":
      parsed = tryParseWebFetch(raw);
      break;
    case "websearch":
    case "search_web":
      parsed = tryParseWebSearch(raw);
      break;
    case "agent":
    case "task":
    case "invoke_subagent":
      parsed = tryParseAgent(raw);
      break;
    case "notebookedit":
      parsed = tryParseNotebookEdit(raw);
      break;
    case "todowrite":
    case "update_steps":
      parsed = tryParseTodo(raw);
      break;
    case "askuserquestion":
    case "ask_question":
      parsed = tryParseAskQuestion(raw);
      break;
    default:
      matchedExplicitName = false;
      break;
  }

  if (!matchedExplicitName && !normalized.startsWith("mcp__")) {
    const canFallbackBash =
      Predicate.isString(raw.CommandLine) ||
      (Predicate.isString(raw.command) && !Predicate.isString(raw.file_path) && !Predicate.isString(raw.old_string));
    parsed =
      tryParseEdit(raw) ??
      tryParsePatch(raw, true) ??
      (canFallbackBash ? tryParseBash(raw) : null) ??
      tryParseWrite(raw, true);
  }

  return parsed ?? { _tag: "Raw", inputJson };
};

const compactLine = (text: string): string => text.trim().replace(/\s+/g, " ");

/** Produces a concise one-line summary and optional line diff counts for collapsed tool headers. */
export const summarizeToolInput = (parsed: ParsedToolInput, cwd?: string | undefined): ToolSummaryMeta => {
  switch (parsed._tag) {
    case "Bash": {
      const lines = parsed.command.trim().split(/\r?\n/);
      const firstLine = compactLine(lines[0] ?? "");
      if (firstLine === "") return { subtitle: null, additions: null, deletions: null };
      const extra = lines.length - 1;
      const suffix = extra > 0 ? ` (+${extra} 行)` : "";
      return { subtitle: `$ ${firstLine}${suffix}`, additions: null, deletions: null };
    }
    case "Edit": {
      const pathLabel = parsed.filePath !== null ? formatToolPath(parsed.filePath, cwd) : null;
      const editCount = parsed.edits.length;
      const subtitle =
        pathLabel !== null
          ? editCount > 1
            ? `${pathLabel} (${editCount} 件の編集)`
            : pathLabel
          : editCount > 1
            ? `${editCount} 件の編集`
            : null;
      return {
        subtitle,
        additions: parsed.totalAdditions,
        deletions: parsed.totalDeletions,
      };
    }
    case "Patch":
      return {
        subtitle: parsed.filePath !== null ? formatToolPath(parsed.filePath, cwd) : "patch",
        additions: null,
        deletions: null,
      };
    case "Write": {
      const rel = formatToolPath(parsed.filePath, cwd);
      const linesSuffix = parsed.lineCount !== null ? ` (${parsed.lineCount} 行)` : "";
      return { subtitle: `${rel}${linesSuffix}`, additions: null, deletions: null };
    }
    case "Read": {
      const rel = formatToolPath(parsed.filePath, cwd);
      let suffix = "";
      if (parsed.startLine !== null || parsed.endLine !== null) {
        if (parsed.startLine !== null && parsed.endLine !== null) {
          suffix = `:L${parsed.startLine}-${parsed.endLine}`;
        } else if (parsed.startLine !== null) {
          suffix = `:L${parsed.startLine}`;
        } else {
          suffix = `:L1-${parsed.endLine}`;
        }
      } else if (parsed.offset !== null || parsed.limit !== null) {
        const parts: Array<string> = [];
        if (parsed.offset !== null) parts.push(`offset ${parsed.offset}`);
        if (parsed.limit !== null) parts.push(`limit ${parsed.limit}`);
        suffix = ` (${parts.join(", ")})`;
      } else if (parsed.pages !== null) {
        suffix = ` (pages ${parsed.pages})`;
      }
      return { subtitle: `${rel}${suffix}`, additions: null, deletions: null };
    }
    case "Grep": {
      const scope = parsed.path !== null ? ` in ${formatToolPath(parsed.path, cwd)}` : "";
      return { subtitle: `/${parsed.pattern}/${scope}`, additions: null, deletions: null };
    }
    case "Glob": {
      const relPath = parsed.path !== null ? formatToolPath(parsed.path, cwd) : null;
      const subtitle =
        parsed.pattern !== null && relPath !== null ? `${parsed.pattern} in ${relPath}` : (parsed.pattern ?? relPath);
      return { subtitle, additions: null, deletions: null };
    }
    case "WebFetch":
      return { subtitle: parsed.url, additions: null, deletions: null };
    case "WebSearch":
      return { subtitle: `"${parsed.query}"`, additions: null, deletions: null };
    case "Agent": {
      const fallbackPrompt = parsed.prompt !== null ? compactLine(parsed.prompt.split(/\r?\n/)[0] ?? "") : null;
      const subtitle = parsed.description ?? parsed.subagentType ?? (fallbackPrompt || null);
      return { subtitle, additions: null, deletions: null };
    }
    case "NotebookEdit": {
      const rel = formatToolPath(parsed.notebookPath, cwd);
      const mode = parsed.editMode !== null ? ` (${parsed.editMode})` : "";
      return { subtitle: `${rel}${mode}`, additions: null, deletions: null };
    }
    case "Todo": {
      const doneCount = parsed.items.filter((i) => i.status === "completed" || i.status === "done").length;
      return { subtitle: `${doneCount}/${parsed.items.length} 完了`, additions: null, deletions: null };
    }
    case "AskQuestion": {
      const subtitle =
        parsed.questions.length === 1 ? (parsed.questions[0]?.question ?? null) : `${parsed.questions.length} 件の質問`;
      return { subtitle, additions: null, deletions: null };
    }
    case "Raw":
      return { subtitle: null, additions: null, deletions: null };
  }
};
