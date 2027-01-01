import { Option, Predicate, Schema } from "effect";
import { type Language } from "@hiramake/i18n";
import { LEAD_TOOLS, MEMBER_TOOLS, MEMO_TOOLS, normalizeCwd } from "@hiramake/protocol";
import { ownToolCall, SHOW_ARTIFACT_CALL } from "@hiramake/protocol/artifact";
import { currentLanguage, t } from "../services/AppLanguage";
import { splitLines } from "./CodeHighlighter";

interface InlineSegment {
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

interface ComputedTextDiff {
  readonly rows: ReadonlyArray<TextDiffRow>;
  readonly additions: number;
  readonly deletions: number;
}

interface ParsedEditEntry {
  readonly replaceAll: boolean;
  readonly diff: ComputedTextDiff;
}

export type TodoStatus = "pending" | "running" | "done" | "failed" | "skipped";

interface TodoDisplayItem {
  readonly label: string;
  readonly status: TodoStatus;
}

interface QuestionChoice {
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
      /** The id of the new task is only in the output. */
      readonly _tag: "TaskCreate";
      readonly subject: string;
      readonly description: string | null;
    }
  | {
      readonly _tag: "TaskUpdate";
      readonly taskId: string;
      readonly subject: string | null;
      readonly status: TodoStatus | "deleted" | null;
    }
  | {
      readonly _tag: "AskQuestion";
      readonly questions: ReadonlyArray<QuestionItem>;
    }
  | {
      /** A page shown in the reply. */
      readonly _tag: "Artifact";
      readonly title: string;
      readonly html: string;
    }
  | {
      /** One that only the agents of a project have. */
      readonly _tag: "Project";
      readonly tool: ProjectTool;
      /** What it is about, in the agent's words. */
      readonly subject: string | null;
      /** What it writes. */
      readonly text: string | null;
    }
  | {
      readonly _tag: "Raw";
      readonly inputJson: string;
    };

/** Formats a file path relative to `cwd` when inside it, otherwise returns it unchanged. */
export const formatToolPath = (filePath: string, cwd?: string | undefined): string => {
  if (!cwd) return filePath;
  const root = normalizeCwd(cwd);
  if (filePath === root) return ".";
  const folder = root === "/" ? root : `${root}/`;
  return filePath.startsWith(folder) ? filePath.slice(folder.length) : filePath;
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
    // What stays in view of them: the lines next to a change.
    const before = start === 0 ? 0 : CONTEXT_LINES;
    const after = end === rows.length ? 0 : CONTEXT_LINES;
    const hidden = end - start - before - after;
    if (hidden >= MIN_COLLAPSE) {
      out.push(...rows.slice(start, start + before), { _tag: "Collapsed", count: hidden });
      out.push(...rows.slice(end - after, end));
    } else {
      out.push(...rows.slice(start, end));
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
  target_file: OptString,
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
  target_directory: OptString,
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

const TaskCreateSchema = Schema.Struct({ subject: Schema.String, description: OptString });
const decodeTaskCreate = Schema.decodeUnknownOption(TaskCreateSchema);

// Claude Code takes the other names for the id too, and the input is as the model wrote it.
const TaskUpdateSchema = Schema.Struct({
  taskId: OptString,
  task_id: OptString,
  id: OptString,
  subject: OptString,
  status: OptString,
});
const decodeTaskUpdate = Schema.decodeUnknownOption(TaskUpdateSchema);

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

const tryParseBash = (raw: Record<string, unknown>): ParsedToolInput | null => {
  const decoded = decodeBash(raw);
  if (Option.isNone(decoded)) return null;
  const v = decoded.value;
  const command = firstNonEmpty(v.command, v.CommandLine);
  if (command === null) return null;
  return {
    _tag: "Bash",
    command,
    description: firstNonEmpty(v.description, v.toolSummary),
    cwd: firstNonEmpty(v.cwd, v.Cwd),
    timeoutMs: v.timeout ?? null,
    background: v.run_in_background === true || v.IsDaemon === true,
    dangerouslyDisableSandbox: v.dangerouslyDisableSandbox === true,
    allowedDomains: v.allowed_domains ?? [],
  };
};

const makeEditEntry = (oldText: string, newText: string, replaceAll: boolean): ParsedEditEntry => ({
  replaceAll,
  diff: computeTextDiff(oldText, newText),
});

const tryParseEdit = (raw: Record<string, unknown>): ParsedToolInput | null => {
  const decoded = decodeEdit(raw);
  if (Option.isNone(decoded)) return null;
  const v = decoded.value;
  const filePath = firstNonEmpty(v.file_path, v.Path, v.path, v.TargetFile);

  const entries: Array<ParsedEditEntry> = [];
  if (v.Edits && v.Edits.length > 0) {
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
  const content = v.content ?? v.Content ?? v.CodeContent ?? null;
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
  const filePath = firstNonEmpty(v.file_path, v.Path, v.path, v.AbsolutePath, v.target_file);
  if (filePath === null) return null;
  return {
    _tag: "Read",
    filePath,
    offset: v.offset ?? null,
    limit: v.limit ?? null,
    startLine: v.StartLine ?? null,
    endLine: v.EndLine ?? null,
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

const tryParseGlob = (raw: Record<string, unknown>): ParsedToolInput | null => {
  const decoded = decodeGlob(raw);
  if (Option.isNone(decoded)) return null;
  const v = decoded.value;
  const pattern = firstNonEmpty(v.pattern, v.Pattern);
  const path = firstNonEmpty(v.path, v.SearchDirectory, v.DirectoryPath, v.target_directory);
  if (pattern === null && path === null) return null;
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

/** Claude says `completed` for what is `done` to Antigravity. */
const todoStatus = (status: string): TodoStatus => {
  switch (status) {
    case "completed":
    case "done":
      return "done";
    case "in_progress":
      return "running";
    case "failed":
    case "skipped":
      return status;
    default:
      return "pending";
  }
};

export const todoStatusLabel = (status: TodoStatus, language: Language = currentLanguage()): string => {
  const tr = t(language);
  switch (status) {
    case "pending":
      return tr("tool.todoPending");
    case "running":
      return tr("tool.todoInProgress");
    case "done":
      return tr("tool.todoCompleted");
    case "failed":
      return tr("tool.todoFailed");
    case "skipped":
      return tr("tool.todoSkipped");
  }
};

const tryParseTodo = (raw: Record<string, unknown>): ParsedToolInput | null => {
  const decoded = decodeTodo(raw);
  if (Option.isNone(decoded)) return null;
  const v = decoded.value;
  const items: Array<TodoDisplayItem> =
    v.todos && v.todos.length > 0
      ? v.todos.map((t) => ({ label: t.content, status: todoStatus(t.status) }))
      : v.steps && v.steps.length > 0
        ? v.steps.map((s) => ({ label: s.title, status: todoStatus(s.status) }))
        : [];
  if (items.length === 0) return null;
  return { _tag: "Todo", items };
};

const tryParseTaskCreate = (raw: Record<string, unknown>): ParsedToolInput | null => {
  const decoded = decodeTaskCreate(raw);
  if (Option.isNone(decoded)) return null;
  const { subject, description } = decoded.value;
  return { _tag: "TaskCreate", subject, description: firstNonEmpty(description) };
};

const tryParseTaskUpdate = (raw: Record<string, unknown>): ParsedToolInput | null => {
  const decoded = decodeTaskUpdate(raw);
  if (Option.isNone(decoded)) return null;
  const v = decoded.value;
  const taskId = firstNonEmpty(v.taskId, v.task_id, v.id);
  if (taskId === null) return null;
  const status = firstNonEmpty(v.status);
  return {
    _tag: "TaskUpdate",
    taskId,
    subject: firstNonEmpty(v.subject),
    status: status === null || status === "deleted" ? status : todoStatus(status),
  };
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
      const choice: typeof QuestionOptionObjSchema.Type = Predicate.isString(opt) ? { label: opt } : opt;
      const label = nonEmptyString(choice.label);
      if (label === null) continue;
      options.push({
        label,
        description: firstNonEmpty(choice.description),
        preview: firstNonEmpty(choice.preview),
      });
    }
    if (options.length === 0) return null;

    questions.push({
      question: questionText,
      header: firstNonEmpty(q.header),
      options,
      multiSelect: q.multiSelect === true || q.is_multi_select === true,
    });
  }

  return { _tag: "AskQuestion", questions };
};

const decodeArtifact = Schema.decodeUnknownOption(Schema.Struct({ title: Schema.String, html: Schema.String }));

const tryParseArtifact = (raw: Record<string, unknown>): ParsedToolInput | null =>
  Option.getOrNull(Option.map(decodeArtifact(raw), ({ title, html }) => ({ _tag: "Artifact", title, html }) as const));

type ProjectTool = (typeof LEAD_TOOLS | typeof MEMBER_TOOLS | typeof MEMO_TOOLS)[number];

const decodeProposed = Schema.decodeUnknownOption(
  Schema.Struct({ threads: Schema.Array(Schema.Struct({ title: Schema.String })) }),
);
const decodeProposedActions = Schema.decodeUnknownOption(
  Schema.Struct({ actions: Schema.Array(Schema.Struct({ summary: Schema.String })) }),
);

/** The fields that say what such a call is about, and what it writes. */
const PROJECT_TOOL_FIELDS: { readonly [Tool in ProjectTool]?: { readonly subject: string; readonly text?: string } } = {
  message_thread: { subject: "message", text: "message" },
  run_git_action: { subject: "action" },
  wait_until: { subject: "note" },
  finish_work: { subject: "summary", text: "summary" },
  read_memo: { subject: "title" },
  write_memo: { subject: "title", text: "text" },
  edit_memo: { subject: "title", text: "to" },
  delete_memo: { subject: "title" },
  respond_to_member_approval: { subject: "decision", text: "reason" },
};

const parseProjectTool = (tool: ProjectTool, raw: Record<string, unknown>): ParsedToolInput => {
  const textOf = (field: string | undefined): string | null => {
    const value = field === undefined ? undefined : raw[field];
    return Predicate.isString(value) && value.trim() !== "" ? value : null;
  };
  const fields = PROJECT_TOOL_FIELDS[tool];
  const proposed = tool === "propose_threads" ? Option.getOrNull(decodeProposed(raw)) : null;
  const proposedActions = tool === "propose_actions" ? Option.getOrNull(decodeProposedActions(raw)) : null;
  return {
    _tag: "Project",
    tool,
    subject:
      proposed !== null
        ? proposed.threads.map(({ title }) => title).join(", ")
        : proposedActions !== null
          ? proposedActions.actions.map(({ summary }) => summary).join(", ")
          : textOf(fields?.subject),
    text: textOf(fields?.text),
  };
};

interface ToolKind {
  /** What either provider calls such a tool, in lower case. */
  readonly names: ReadonlyArray<string>;
  /** A call of one surely changes no file. */
  readonly readOnly: boolean;
  readonly parse: (raw: Record<string, unknown>) => ParsedToolInput | null;
}

const TOOL_KINDS: ReadonlyArray<ToolKind> = [
  { names: ["bash", "run_command", "run_terminal_command", "execute"], readOnly: false, parse: tryParseBash },
  {
    names: [
      "edit",
      "edit_file",
      "search_replace",
      "replace_file_content",
      "multi_replace_file_content",
      "str_replace_editor",
    ],
    readOnly: false,
    parse: tryParseEdit,
  },
  { names: ["apply_patch"], readOnly: false, parse: (raw) => tryParsePatch(raw, false) },
  {
    names: ["write", "write_file", "write_to_file", "create_file"],
    readOnly: false,
    parse: (raw) => tryParseWrite(raw, false),
  },
  { names: ["read", "read_file", "view_file"], readOnly: true, parse: tryParseRead },
  { names: ["grep", "grep_search", "search_files"], readOnly: true, parse: tryParseGrep },
  { names: ["glob", "find_by_name", "list_dir"], readOnly: true, parse: tryParseGlob },
  { names: ["webfetch", "web_fetch", "read_url_content"], readOnly: true, parse: tryParseWebFetch },
  { names: ["websearch", "web_search", "search_web"], readOnly: true, parse: tryParseWebSearch },
  { names: ["agent", "task", "invoke_subagent", "spawn_subagent"], readOnly: false, parse: tryParseAgent },
  { names: ["notebookedit"], readOnly: false, parse: tryParseNotebookEdit },
  { names: ["todowrite", "todo_write", "update_steps"], readOnly: true, parse: tryParseTodo },
  { names: ["taskcreate"], readOnly: true, parse: tryParseTaskCreate },
  { names: ["taskupdate"], readOnly: true, parse: tryParseTaskUpdate },
  { names: ["taskget", "tasklist"], readOnly: true, parse: () => null },
  { names: ["askuserquestion", "ask_user_question", "ask_question"], readOnly: true, parse: tryParseAskQuestion },
  { names: [SHOW_ARTIFACT_CALL], readOnly: true, parse: tryParseArtifact },
  // What a thread does is told by its own calls.
  ...[...LEAD_TOOLS, ...MEMBER_TOOLS, ...MEMO_TOOLS].map((tool) => ({
    names: [ownToolCall(tool)],
    readOnly: true,
    parse: (raw: Record<string, unknown>) => parseProjectTool(tool, raw),
  })),
];

const kindByName = new Map(TOOL_KINDS.flatMap((kind) => kind.names.map((name) => [name, kind] as const)));

const kindOf = (toolName: string): ToolKind | undefined => kindByName.get(toolName.trim().toLowerCase());

/** Whether it is known by its name what `toolName` does. */
export const isKnownTool = (toolName: string): boolean => kindOf(toolName) !== undefined;

/** Whether a call of `toolName` surely changes no file. An unknown tool may. */
export const isReadOnlyTool = (toolName: string): boolean => kindOf(toolName)?.readOnly === true;

/** The input of a tool that is not known by its name, told by what is in it. */
const guessInput = (raw: Record<string, unknown>): ParsedToolInput | null => {
  const isCommand =
    Predicate.isString(raw.CommandLine) ||
    (Predicate.isString(raw.command) && !Predicate.isString(raw.file_path) && !Predicate.isString(raw.old_string));
  return (
    tryParseEdit(raw) ?? tryParsePatch(raw, true) ?? (isCommand ? tryParseBash(raw) : null) ?? tryParseWrite(raw, true)
  );
};

/** Parses tool input JSON into a structured representation for rich rendering, falling back to `Raw`. */
export const parseToolInput = (toolName: string, inputJson: string): ParsedToolInput => {
  const record = decodeJsonRecord(inputJson);
  if (Option.isNone(record)) return { _tag: "Raw", inputJson };
  const kind = kindOf(toolName);
  const isMcp = toolName.trim().toLowerCase().startsWith("mcp__");
  const parsed = kind !== undefined ? kind.parse(record.value) : isMcp ? null : guessInput(record.value);
  return parsed ?? { _tag: "Raw", inputJson };
};

const compactLine = (text: string): string => text.trim().replace(/\s+/g, " ");

/** Produces a concise one-line summary for collapsed tool headers. */
export const summarizeToolInput = (
  parsed: ParsedToolInput,
  cwd?: string | undefined,
  language: Language = currentLanguage(),
): string | null => {
  const tr = t(language);
  switch (parsed._tag) {
    case "Bash": {
      const lines = parsed.command.trim().split(/\r?\n/);
      const firstLine = compactLine(lines[0]!);
      const extra = lines.length - 1;
      const suffix = extra > 0 ? ` (${tr("tool.extraLines", { count: extra })})` : "";
      return `$ ${firstLine}${suffix}`;
    }
    case "Edit": {
      const pathLabel = parsed.filePath !== null ? formatToolPath(parsed.filePath, cwd) : null;
      const editCount = parsed.edits.length;
      const editsLabel = tr("tool.editsCount", { count: editCount });
      return pathLabel !== null
        ? editCount > 1
          ? `${pathLabel} (${editsLabel})`
          : pathLabel
        : editCount > 1
          ? editsLabel
          : null;
    }
    case "Patch":
      return parsed.filePath !== null ? formatToolPath(parsed.filePath, cwd) : "patch";
    case "Write": {
      const rel = formatToolPath(parsed.filePath, cwd);
      const linesSuffix = parsed.lineCount !== null ? ` (${tr("tool.linesCount", { count: parsed.lineCount })})` : "";
      return `${rel}${linesSuffix}`;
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
      return `${rel}${suffix}`;
    }
    case "Grep": {
      const scope = parsed.path !== null ? ` in ${formatToolPath(parsed.path, cwd)}` : "";
      return `/${parsed.pattern}/${scope}`;
    }
    case "Glob": {
      const relPath = parsed.path !== null ? formatToolPath(parsed.path, cwd) : null;
      if (parsed.pattern === null) return relPath;
      return relPath === null ? parsed.pattern : `${parsed.pattern} in ${relPath}`;
    }
    case "WebFetch":
      return parsed.url;
    case "WebSearch":
      return `"${parsed.query}"`;
    case "Agent": {
      const fallbackPrompt = parsed.prompt !== null ? compactLine(parsed.prompt.split(/\r?\n/)[0] ?? "") : null;
      return parsed.description ?? parsed.subagentType ?? (fallbackPrompt || null);
    }
    case "NotebookEdit": {
      const rel = formatToolPath(parsed.notebookPath, cwd);
      const mode = parsed.editMode !== null ? ` (${parsed.editMode})` : "";
      return `${rel}${mode}`;
    }
    case "Todo": {
      const doneCount = parsed.items.filter((i) => i.status === "done").length;
      return tr("tool.todoProgress", { done: doneCount, total: parsed.items.length });
    }
    case "TaskCreate":
      return parsed.subject;
    case "TaskUpdate": {
      const { taskId, subject, status } = parsed;
      const label =
        status === null ? null : status === "deleted" ? tr("tool.todoDeleted") : todoStatusLabel(status, language);
      return [`#${taskId}`, subject, label].filter((part) => part !== null).join(" ");
    }
    case "AskQuestion":
      return parsed.questions.length === 1
        ? parsed.questions[0]!.question
        : tr("tool.questionsCount", { count: parsed.questions.length });
    case "Artifact":
      return parsed.title;
    case "Project":
      return parsed.subject === null ? null : compactLine(parsed.subject);
    case "Raw":
      return null;
  }
};
