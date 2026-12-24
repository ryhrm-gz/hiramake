import type { Html } from "effect/ui/html";
import { type DiffLineKind, parseUnifiedDiff, signOf } from "../../parsers/DiffParser";
import { formatToolPath, type ParsedToolInput, parseToolInput, type TextDiffRow } from "../../parsers/ToolCallParser";
import { LINE_NUMBER, LINE_SIGN, UNQUOTED } from "../comment/lib/commentable";
import { codeBlockClass } from "../kit/lib/styles";

const diffCollapsedClass = "py-0.5 px-2.5 text-2xs text-tx-2 bg-bg-2 border-y border-ui select-none";
const pillsRowClass = "flex flex-wrap items-center gap-1.5";
const frameClass = "bg-bg border border-ui rounded-lg overflow-hidden";
const frameHeaderClass = "flex items-center justify-between gap-2 py-1.25 px-2.5 bg-bg-2 border-b border-ui";
const headerLeftClass = "min-w-0 flex items-center flex-wrap gap-1.5";
const filePathClass = "font-mono text-xs font-semibold text-tx truncate";
const headerRightClass = "shrink-0 flex items-center gap-1.5";
const diffTableClass = "min-w-full w-max font-mono text-xs leading-[1.45]";
const compactCardClass = "bg-bg border border-ui rounded-lg py-1.75 px-2.5 flex flex-col gap-1.5";
const compactRowClass = "flex flex-wrap items-center gap-1.5 min-w-0";
const inlineCodeClass = "font-mono text-xs bg-ui border border-ui-2 rounded-sm py-px px-1.5 wrap-anywhere";
const bodySectionClass = "py-2 px-2.5 flex flex-col gap-1.5";
const promptPreClass =
  "font-sans text-xs leading-[1.45] text-tx-2 whitespace-pre-wrap wrap-anywhere max-h-45 overflow-y-auto";
const questionOptionRowClass = "flex flex-wrap items-baseline gap-1.5 text-xs";

const diffSignClass = "shrink-0 w-5.5 text-center whitespace-pre select-none border-r border-ui";

const PILL_TONES = {
  neutral: "bg-ui border-ui-2 text-tx-2",
  warning: "bg-ye-bg border-ye-ui text-ye-tx",
  danger: "bg-re-bg border-re-ui text-re-tx",
} as const;

/** A small monospace tag for one of a tool call's options. */
const pillClass = (tone: keyof typeof PILL_TONES = "neutral") =>
  `font-mono text-2xs py-px px-1.5 rounded-sm border whitespace-nowrap ${PILL_TONES[tone]}`;

type Parsed<Tag extends ParsedToolInput["_tag"]> = Extract<ParsedToolInput, { readonly _tag: Tag }>;

const MAX_WRITE_PREVIEW_LINES = 400;

const formatTimeout = (ms: number): string => {
  if (ms >= 1000) {
    const secs = ms / 1000;
    return Number.isInteger(secs) ? `${secs}s` : `${secs.toFixed(1)}s`;
  }
  return `${ms}ms`;
};

const patchRowTone = (kind: DiffLineKind) => {
  switch (kind) {
    case "add":
      return "bg-gr-bg text-gr-tx";
    case "delete":
      return "bg-re-bg text-re-tx";
    case "meta":
      return "text-tx-2 italic";
    case "context":
      return "text-tx-2";
  }
};

const patchSignTone = (kind: DiffLineKind) => {
  switch (kind) {
    case "add":
      return "bg-gr-bg-2 text-gr-tx";
    case "delete":
      return "bg-re-bg-2 text-re-tx";
    default:
      return "text-tx-3";
  }
};

const patchLineSign = (kind: DiffLineKind): string => {
  switch (kind) {
    case "add":
      return "+";
    case "delete":
      return "-";
    case "meta":
      return "\\";
    case "context":
      return " ";
  }
};

const todoMarkerInfo = (status: string) => {
  switch (status) {
    case "completed":
    case "done":
      return { symbol: "✓", tone: "text-gr-tx" };
    case "in_progress":
      return { symbol: "●", tone: "text-bl-tx" };
    case "failed":
      return { symbol: "✕", tone: "text-re-tx" };
    case "skipped":
      return { symbol: "–", tone: "text-tx-2" };
    default:
      return { symbol: "○", tone: "text-tx-2" };
  }
};

function renderTextDiffRow<Msg>(h: Html.H<Msg>, row: TextDiffRow, key: string) {
  if (row._tag === "Collapsed") {
    return h.div.key(key).class(diffCollapsedClass).children(`⋯ 変更なし ${row.count} 行`);
  }

  const rowTone =
    row.kind === "add" ? "bg-gr-bg text-gr-tx" : row.kind === "delete" ? "bg-re-bg text-re-tx" : "text-tx-2";
  const signTone =
    row.kind === "add" ? "bg-gr-bg-2 text-gr-tx" : row.kind === "delete" ? "bg-re-bg-2 text-re-tx" : "text-tx-3";
  const inlineTone = row.kind === "add" ? "bg-gr-ui rounded-xs" : row.kind === "delete" ? "bg-re-ui rounded-xs" : false;
  const sign = row.kind === "add" ? "+" : row.kind === "delete" ? "-" : " ";

  return h.div
    .key(key)
    .attr(LINE_SIGN, sign)
    .class("flex items-stretch", rowTone)
    .children(
      h.span.class(diffSignClass, signTone).children(sign),
      h.pre
        .class("px-2 whitespace-pre")
        .children(
          row.segments !== undefined
            ? row.segments.map((seg, segIdx) =>
                seg.changed ? h.span.key(`seg-${segIdx}`).class(inlineTone).children(seg.text) : seg.text,
              )
            : row.text,
        ),
    );
}

/**
 * A structured view of a tool's input (diffs, commands, file paths, ...) with a raw JSON toggle.
 *
 * ```
 * div root
 * ├─ PrimaryView  BashInput | EditInput | PatchInput | ...
 * └─ details raw-details  the raw JSON
 * ```
 */
export function renderToolInput<Msg>(
  h: Html.H<Msg>,
  options: {
    readonly toolName: string;
    readonly inputJson: string;
    readonly cwd?: string | undefined;
    readonly parsed?: ParsedToolInput | undefined;
  },
) {
  const parsed = options.parsed ?? parseToolInput(options.toolName, options.inputJson);
  if (parsed._tag === "Raw") {
    return h.pre.class(codeBlockClass()).children(h.code(parsed.inputJson));
  }
  return h.div
    .class("flex flex-col gap-1.5")
    .children(
      PrimaryView(h, parsed, options.cwd),
      h.details
        .class("flex flex-col gap-1")
        .children(
          h.summary.class("text-2xs text-tx-2 cursor-pointer select-none").children("Raw JSON"),
          h.pre.class(codeBlockClass()).children(h.code(options.inputJson)),
        ),
    );
}

/** The view of a parsed tool input. */
const PrimaryView = <Msg>(
  h: Html.H<Msg>,
  parsed: Exclude<ParsedToolInput, { readonly _tag: "Raw" }>,
  cwd: string | undefined,
) => {
  switch (parsed._tag) {
    case "Bash":
      return BashInput(h, parsed, cwd);
    case "Edit":
      return EditInput(h, parsed, cwd);
    case "Patch":
      return PatchInput(h, parsed, cwd);
    case "Write":
      return WriteInput(h, parsed, cwd);
    case "Read":
      return ReadInput(h, parsed, cwd);
    case "Grep":
      return GrepInput(h, parsed, cwd);
    case "Glob":
      return GlobInput(h, parsed, cwd);
    case "WebFetch":
      return WebFetchInput(h, parsed);
    case "WebSearch":
      return WebSearchInput(h, parsed);
    case "Agent":
      return AgentInput(h, parsed);
    case "NotebookEdit":
      return NotebookEditInput(h, parsed, cwd);
    case "Todo":
      return TodoInput(h, parsed);
    case "AskQuestion":
      return AskQuestionInput(h, parsed);
  }
};

/** The command, its description, and its sandbox, background, timeout, cwd and domain pills. */
const BashInput = <Msg>(h: Html.H<Msg>, parsed: Parsed<"Bash">, cwd: string | undefined) => {
  const hasPills =
    parsed.dangerouslyDisableSandbox ||
    parsed.background ||
    parsed.timeoutMs !== null ||
    parsed.cwd !== null ||
    parsed.allowedDomains.length > 0;

  return h.div.class("flex flex-col gap-1.5").children(
    parsed.description !== null && h.div.class("text-xs text-tx-2 wrap-anywhere").children(parsed.description),
    hasPills &&
      h.div.class(pillsRowClass).children(
        parsed.dangerouslyDisableSandbox && h.span.class(pillClass("danger")).children("no sandbox"),
        parsed.background && h.span.class(pillClass()).children("background"),
        parsed.timeoutMs !== null && h.span.class(pillClass()).children(`timeout ${formatTimeout(parsed.timeoutMs)}`),
        parsed.cwd !== null &&
          h.span
            .attr("title", parsed.cwd)
            .class(pillClass())
            .children(`cwd: ${formatToolPath(parsed.cwd, cwd)}`),
        parsed.allowedDomains.length > 0 &&
          h.span.class(pillClass()).children(`domains: ${parsed.allowedDomains.join(", ")}`),
      ),
    h.div
      .attr("data-testid", "tool-bash-command")
      .class(
        "bg-bg border border-ui rounded-lg py-2 px-2.5 flex items-start gap-2 font-mono text-xs leading-[1.45] max-h-65 overflow-y-auto",
      )
      .children(
        h.span.attr("aria-hidden", "true").class("text-tx-2 select-none shrink-0").children("$"),
        h.pre.class("text-tx whitespace-pre-wrap wrap-anywhere min-w-0 flex-1").children(h.code(parsed.command)),
      ),
  );
};

/** Each edit as an inline diff, with the file, replace-all and line stats in the header. */
const EditInput = <Msg>(h: Html.H<Msg>, parsed: Parsed<"Edit">, cwd: string | undefined) => {
  const displayPath = parsed.filePath !== null ? formatToolPath(parsed.filePath, cwd) : null;
  const singleReplaceAll = parsed.edits.length === 1 && parsed.edits[0]?.replaceAll === true;
  const showHeader =
    displayPath !== null ||
    singleReplaceAll ||
    parsed.edits.length > 1 ||
    parsed.totalAdditions > 0 ||
    parsed.totalDeletions > 0;

  return h.div
    .attr("data-testid", "tool-edit-diff")
    .class(frameClass)
    .children(
      showHeader &&
        h.div
          .attr(UNQUOTED, "")
          .class(frameHeaderClass)
          .children(
            h.div
              .class(headerLeftClass)
              .children(
                displayPath !== null &&
                  h.span.attr("title", parsed.filePath!).class(filePathClass).children(displayPath),
                singleReplaceAll && h.span.class(pillClass("warning")).children("replace all"),
                parsed.edits.length > 1 && h.span.class(pillClass()).children(`${parsed.edits.length} 件の編集`),
              ),
            h.div
              .class(headerRightClass)
              .children(
                parsed.totalAdditions > 0 &&
                  h.span.class("font-mono text-2xs font-semibold text-gr-tx").children(`+${parsed.totalAdditions}`),
                parsed.totalDeletions > 0 &&
                  h.span.class("font-mono text-2xs font-semibold text-re-tx").children(`-${parsed.totalDeletions}`),
              ),
          ),
      h.div
        .class("max-h-70 overflow-auto")
        .children(
          parsed.edits.map((edit, editIndex) =>
            h.div
              .key(`edit-${editIndex}`)
              .children(
                parsed.edits.length > 1 &&
                  h.div
                    .class(
                      "flex items-center gap-1.5 py-0.75 px-2.5 font-mono text-2xs text-tx-2 bg-bg-2 border-y border-ui",
                    )
                    .children(
                      h.span(`編集 ${editIndex + 1} / ${parsed.edits.length}`),
                      edit.replaceAll && h.span.class(pillClass("warning")).children("replace all"),
                    ),
                h.div
                  .class(diffTableClass)
                  .children(
                    edit.diff.rows.length === 0
                      ? h.div.class(diffCollapsedClass).children("(変更なし)")
                      : edit.diff.rows.map((row, rowIndex) =>
                          renderTextDiffRow(h, row, `row-${editIndex}-${rowIndex}`),
                        ),
                  ),
              ),
          ),
        ),
    );
};

/** A unified patch as diff rows, or the raw patch when it has no hunks. */
const PatchInput = <Msg>(h: Html.H<Msg>, parsed: Parsed<"Patch">, cwd: string | undefined) => {
  const unified = parseUnifiedDiff(parsed.patch);
  const displayPath = parsed.filePath !== null ? formatToolPath(parsed.filePath, cwd) : null;

  return h.div
    .attr("data-testid", "tool-patch-diff")
    .class(frameClass)
    .children(
      displayPath !== null &&
        h.div
          .attr(UNQUOTED, "")
          .class(frameHeaderClass)
          .children(h.span.attr("title", parsed.filePath!).class(filePathClass).children(displayPath)),
      unified.hunks.length > 0
        ? h.div.class("max-h-70 overflow-auto").children(
            h.div.class(diffTableClass).children(
              unified.hunks.map((hunk, hunkIndex) =>
                h.div.key(`hunk-${hunkIndex}`).children(
                  h.div
                    .class("py-0.75 px-2.5 bg-bl-bg text-bl-tx text-2xs border-y border-ui whitespace-pre")
                    .children(hunk.header),
                  hunk.lines.map((line, lineIndex) => {
                    const number = line.newLine ?? line.oldLine;
                    return h.div
                      .key(`line-${hunkIndex}-${lineIndex}`)
                      .attrs({
                        [LINE_SIGN]: signOf(hunk, line),
                        [LINE_NUMBER]: number === null ? undefined : String(number),
                      })
                      .class("flex items-stretch", patchRowTone(line.kind))
                      .children(
                        h.span
                          .class(diffSignClass, patchSignTone(line.kind))
                          .children(hunk.combined ? "" : patchLineSign(line.kind)),
                        h.pre.class("px-2 whitespace-pre").children(line.text),
                      );
                  }),
                ),
              ),
            ),
          )
        : h.pre.class(codeBlockClass("embedded")).children(h.code(parsed.patch)),
    );
};

/** The written file's first lines, with append / overwrite / line count pills. */
const WriteInput = <Msg>(h: Html.H<Msg>, parsed: Parsed<"Write">, cwd: string | undefined) => {
  const displayPath = formatToolPath(parsed.filePath, cwd);
  let previewText: string | null = null;
  let truncatedCount = 0;
  if (parsed.content !== null) {
    const lines = parsed.content.replace(/\r\n/g, "\n").split("\n");
    if (lines.length > MAX_WRITE_PREVIEW_LINES) {
      truncatedCount = lines.length - MAX_WRITE_PREVIEW_LINES;
      previewText = lines.slice(0, MAX_WRITE_PREVIEW_LINES).join("\n");
    } else {
      previewText = parsed.content;
    }
  }

  return h.div
    .attr("data-testid", "tool-write-preview")
    .class(frameClass)
    .children(
      h.div
        .attr(UNQUOTED, "")
        .class(frameHeaderClass)
        .children(
          h.div
            .class(headerLeftClass)
            .children(h.span.attr("title", parsed.filePath).class(filePathClass).children(displayPath)),
          h.div
            .class(headerRightClass)
            .children(
              parsed.append && h.span.class(pillClass("warning")).children("append"),
              parsed.overwrite && h.span.class(pillClass("warning")).children("overwrite"),
              parsed.lineCount !== null && h.span.class(pillClass()).children(`${parsed.lineCount} 行`),
            ),
        ),
      previewText !== null && h.pre.class(codeBlockClass("embedded")).children(h.code(previewText)),
      truncatedCount > 0 &&
        h.div
          .class("py-1.25 px-2.5 text-2xs text-tx-2 border-t border-ui bg-bg-2")
          .children(`… 他 ${truncatedCount} 行`),
    );
};

/** The file and its line range, offset, limit or pages. */
const ReadInput = <Msg>(h: Html.H<Msg>, parsed: Parsed<"Read">, cwd: string | undefined) => {
  const displayPath = formatToolPath(parsed.filePath, cwd);
  const rangeLabel =
    parsed.startLine !== null || parsed.endLine !== null
      ? `L${parsed.startLine ?? 1}${parsed.endLine !== null ? `-${parsed.endLine}` : "+"}`
      : null;

  return h.div
    .attr("data-testid", "tool-read-ref")
    .class(compactCardClass)
    .children(
      h.div
        .class(compactRowClass)
        .children(
          h.span.attr("title", parsed.filePath).class(inlineCodeClass).children(displayPath),
          rangeLabel !== null && h.span.class(pillClass()).children(rangeLabel),
          parsed.offset !== null && h.span.class(pillClass()).children(`offset ${parsed.offset}`),
          parsed.limit !== null && h.span.class(pillClass()).children(`limit ${parsed.limit}`),
          parsed.pages !== null && h.span.class(pillClass()).children(`pages ${parsed.pages}`),
        ),
    );
};

/** The pattern, where it searches, and its glob, type and mode pills. */
const GrepInput = <Msg>(h: Html.H<Msg>, parsed: Parsed<"Grep">, cwd: string | undefined) => {
  const hasPills =
    parsed.glob !== null ||
    parsed.fileType !== null ||
    parsed.caseInsensitive ||
    parsed.multiline ||
    parsed.outputMode !== null;

  return h.div
    .attr("data-testid", "tool-grep")
    .class(compactCardClass)
    .children(
      h.div.class(compactRowClass).children(
        h.code.class(inlineCodeClass).children(parsed.pattern),
        parsed.path !== null &&
          h.span
            .attr("title", parsed.path)
            .class("text-xs text-tx-2 wrap-anywhere")
            .children(`in ${formatToolPath(parsed.path, cwd)}`),
      ),
      hasPills &&
        h.div
          .class(pillsRowClass)
          .children(
            parsed.glob !== null && h.span.class(pillClass()).children(`glob: ${parsed.glob}`),
            parsed.fileType !== null && h.span.class(pillClass()).children(`type: ${parsed.fileType}`),
            parsed.caseInsensitive && h.span.class(pillClass()).children("ignore case"),
            parsed.multiline && h.span.class(pillClass()).children("multiline"),
            parsed.outputMode !== null && h.span.class(pillClass()).children(parsed.outputMode),
          ),
    );
};

/** The pattern and where it matches. */
const GlobInput = <Msg>(h: Html.H<Msg>, parsed: Parsed<"Glob">, cwd: string | undefined) => {
  return h.div
    .attr("data-testid", "tool-glob")
    .class(compactCardClass)
    .children(
      h.div.class(compactRowClass).children(
        parsed.pattern !== null && h.code.class(inlineCodeClass).children(parsed.pattern),
        parsed.path !== null &&
          h.span
            .attr("title", parsed.path)
            .class("text-xs text-tx-2 wrap-anywhere")
            .children(
              parsed.pattern !== null ? `in ${formatToolPath(parsed.path, cwd)}` : formatToolPath(parsed.path, cwd),
            ),
      ),
    );
};

/** The URL and the prompt run on the page. */
const WebFetchInput = <Msg>(h: Html.H<Msg>, parsed: Parsed<"WebFetch">) => {
  return h.div
    .attr("data-testid", "tool-webfetch")
    .class(frameClass)
    .children(
      h.div
        .class(frameHeaderClass)
        .children(h.span.attr("title", parsed.url).class(filePathClass).children(parsed.url)),
      parsed.prompt !== null &&
        h.div.class(bodySectionClass).children(h.pre.class(promptPreClass).children(parsed.prompt)),
    );
};

/** The query and its allowed or blocked domains. */
const WebSearchInput = <Msg>(h: Html.H<Msg>, parsed: Parsed<"WebSearch">) => {
  const hasDomains = parsed.allowedDomains.length > 0 || parsed.blockedDomains.length > 0;
  return h.div
    .attr("data-testid", "tool-websearch")
    .class(compactCardClass)
    .children(
      h.div.class(compactRowClass).children(h.code.class(inlineCodeClass).children(parsed.query)),
      hasDomains &&
        h.div
          .class(pillsRowClass)
          .children(
            parsed.allowedDomains.length > 0 &&
              h.span.class(pillClass()).children(`allow: ${parsed.allowedDomains.join(", ")}`),
            parsed.blockedDomains.length > 0 &&
              h.span.class(pillClass()).children(`block: ${parsed.blockedDomains.join(", ")}`),
          ),
    );
};

/** The subagent's type, name, model and isolation, its description and prompt. */
const AgentInput = <Msg>(h: Html.H<Msg>, parsed: Parsed<"Agent">) => {
  const hasHeaderPills =
    parsed.subagentType !== null ||
    parsed.name !== null ||
    parsed.model !== null ||
    parsed.isolation !== null ||
    parsed.background;

  return h.div
    .attr("data-testid", "tool-agent")
    .class(frameClass)
    .children(
      hasHeaderPills &&
        h.div
          .class(frameHeaderClass)
          .children(
            h.div
              .class(headerLeftClass)
              .children(
                parsed.subagentType !== null && h.span.class(pillClass()).children(parsed.subagentType),
                parsed.name !== null && h.span.class(pillClass()).children(parsed.name),
                parsed.model !== null && h.span.class(pillClass()).children(parsed.model),
                parsed.isolation !== null && h.span.class(pillClass()).children(parsed.isolation),
                parsed.background && h.span.class(pillClass()).children("background"),
              ),
          ),
      h.div
        .class(bodySectionClass)
        .children(
          parsed.description !== null && h.div.class("text-xs text-tx-2 wrap-anywhere").children(parsed.description),
          parsed.prompt !== null && h.pre.class(promptPreClass).children(parsed.prompt),
        ),
    );
};

/** The notebook, the cell edited, and its new source. */
const NotebookEditInput = <Msg>(h: Html.H<Msg>, parsed: Parsed<"NotebookEdit">, cwd: string | undefined) => {
  const displayPath = formatToolPath(parsed.notebookPath, cwd);
  return h.div
    .attr("data-testid", "tool-notebook-edit")
    .class(frameClass)
    .children(
      h.div
        .attr(UNQUOTED, "")
        .class(frameHeaderClass)
        .children(
          h.div
            .class(headerLeftClass)
            .children(h.span.attr("title", parsed.notebookPath).class(filePathClass).children(displayPath)),
          h.div
            .class(headerRightClass)
            .children(
              parsed.editMode !== null && h.span.class(pillClass()).children(parsed.editMode),
              parsed.cellType !== null && h.span.class(pillClass()).children(parsed.cellType),
              parsed.cellId !== null && h.span.class(pillClass()).children(`#${parsed.cellId}`),
            ),
        ),
      parsed.newSource !== null && h.pre.class(codeBlockClass("embedded")).children(h.code(parsed.newSource)),
    );
};

/** The todo list with each item's status marker. */
const TodoInput = <Msg>(h: Html.H<Msg>, parsed: Parsed<"Todo">) => {
  return h.div
    .attr("data-testid", "tool-todo-list")
    .class(frameClass)
    .children(
      h.ul.class("py-1.5 px-2.5 list-none flex flex-col gap-1").children(
        parsed.items.map((item, idx) => {
          const marker = todoMarkerInfo(item.status);
          return h.li
            .key(`todo-${idx}`)
            .class("flex items-baseline gap-2 text-xs leading-[1.4]")
            .children(
              h.span.class("shrink-0 w-3.5 text-center font-mono font-bold", marker.tone).children(marker.symbol),
              h.span(item.label),
            );
        }),
      ),
    );
};

/** Each question with its options, the chosen ones ticked, then what the user answered in their own words. */
const AskQuestionInput = <Msg>(h: Html.H<Msg>, parsed: Parsed<"AskQuestion">) => {
  return h.div
    .attr("data-testid", "tool-ask-question")
    .class(frameClass)
    .children(
      h.div.class("flex flex-col gap-2.5 py-2 px-2.5").children(
        parsed.questions.map((q, qIdx) => {
          const answerText = parsed.answers?.[q.question];
          const answerList = answerText !== undefined ? (q.multiSelect ? answerText.split(", ") : [answerText]) : [];
          const ownAnswer = answerList.filter((answer) => !q.options.some((o) => o.label === answer)).join(", ");
          return h.div
            .key(`q-${qIdx}`)
            .class("flex flex-col gap-1.5")
            .children(
              h.div
                .class("flex flex-wrap items-center gap-1.5")
                .children(
                  q.header !== null && h.span.class(pillClass()).children(q.header),
                  h.span.class("text-xs font-semibold text-tx").children(q.question),
                  q.multiSelect && h.span.class(pillClass()).children("複数選択可"),
                ),
              h.div.class("flex flex-col gap-1 pl-1").children(
                q.options.map((opt, optIdx) => {
                  const chosen = answerList.includes(opt.label);
                  return h.div
                    .key(`opt-${qIdx}-${optIdx}`)
                    .class(questionOptionRowClass)
                    .children(
                      h.span
                        .class(chosen && "text-gr-tx font-semibold")
                        .children(chosen ? `✓ ${opt.label}` : `○ ${opt.label}`),
                      opt.description !== null &&
                        h.span.class("text-xs text-tx-2 wrap-anywhere").children(`— ${opt.description}`),
                    );
                }),
                ownAnswer !== "" &&
                  h.div
                    .class(questionOptionRowClass)
                    .children(h.span.class("text-gr-tx font-semibold").children(`✓ ${ownAnswer}`)),
              ),
            );
        }),
      ),
    );
};
