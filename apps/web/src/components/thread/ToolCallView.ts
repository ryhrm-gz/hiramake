import type { View } from "effect/ui";
import type { Html } from "effect/ui/html";
import { type Language } from "@hiramake/i18n";
import { type HighlightLanguage, languageOf, splitLines } from "../../parsers/CodeHighlighter";
import { type ParsedDiff, parseUnifiedDiff } from "../../parsers/DiffParser";
import { formatToolPath, type ParsedToolInput, summarizeToolInput } from "../../parsers/ToolCallParser";
import { t } from "../../services/AppLanguage";
import { CodeLines, type CodeSpacing } from "../code/CodeRows";
import { UNQUOTED } from "../comment/lib/commentable";
import { splitPath } from "../files/lib/fileTree";
import { LineStats } from "../git/ChangeMark";
import { codeRowOf } from "../git/lib/codeRowOf";
import { diffRows, textDiffRows } from "../git/lib/diffRows";
import { askInsetClass } from "../kit/AskCard";
import { codeBlockClass } from "../kit/lib/styles";
import { tagClass } from "./lib/styles";
import { StepMark } from "./StepMark";

/** How the parts of an input are drawn, wherever it is shown. */
interface InputLook {
  /** Around a file or a page: its header, then its code or text. */
  readonly frameClass: string;
  readonly headerClass: string;
  readonly bodyClass: string;
  /** Around what has no header. */
  readonly compactClass: string;
  /** The room at the sides of what is said in a frame, such as between the parts of the code. */
  readonly insetClass: string;
  /** A path or an address in a header. */
  readonly pathClass: string;
  /** A path, a pattern or a query in a line. */
  readonly nameClass: string;
  readonly commandClass: string;
  /** Text as it is, in its frame and without one. */
  readonly codeClass: string;
  readonly rawClass: string;
  readonly spacing?: CodeSpacing;
  /** The folder of a file is dimmed, so that its name is what is read. */
  readonly dimsFolder: boolean;
}

/** In the timeline, on the page itself: in frames. */
const FRAMED: InputLook = {
  frameClass: "bg-bg border border-ui rounded-xl overflow-hidden",
  headerClass: "flex items-center justify-between gap-2 py-1.25 px-2.5 bg-bg-2 border-b border-ui",
  bodyClass: "py-2 px-2.5 flex flex-col gap-1.5",
  compactClass: "bg-bg border border-ui rounded-xl py-1.75 px-2.5 flex flex-col gap-1.5",
  insetClass: "px-2.5",
  pathClass: "font-mono text-xs font-semibold text-tx truncate",
  nameClass: "font-mono text-xs bg-ui border border-ui-2 rounded-sm py-px px-1.5 wrap-anywhere",
  commandClass: "bg-bg border border-ui rounded-xl py-2 px-2.5 text-xs leading-[1.45]",
  codeClass: codeBlockClass("embedded"),
  rawClass: codeBlockClass(),
  dimsFolder: false,
};

const askedCodeClass =
  "max-h-65 overflow-y-auto bg-bg py-2 pl-9.5 pr-3.5 font-mono text-xs leading-[1.4] whitespace-pre-wrap wrap-anywhere";

/** On the card that asks for the call: flat, with code from edge to edge. Nothing of a path is cut off there. */
const ASKED: InputLook = {
  frameClass: "flex flex-col gap-2",
  headerClass: `flex items-start justify-between gap-2.5 ${askInsetClass}`,
  bodyClass: `flex flex-col gap-1.5 ${askInsetClass}`,
  compactClass: `flex flex-col gap-1.5 ${askInsetClass}`,
  insetClass: askInsetClass,
  pathClass: "font-mono text-xs text-tx wrap-anywhere",
  nameClass: "font-mono text-sm wrap-anywhere",
  commandClass: "text-sm",
  codeClass: askedCodeClass,
  rawClass: `mt-1 ${askedCodeClass}`,
  // The code begins at the title's left, and the signs are below its mark.
  spacing: { signClass: "pl-5 pr-1.25", codeClass: "pl-1.5" },
  dimsFolder: true,
};

const headerLeftClass = "min-w-0 flex items-center flex-wrap gap-1.5";
const headerRightClass = "shrink-0 flex items-center gap-1.5";
const compactRowClass = "flex flex-wrap items-center gap-1.5 min-w-0";
const promptPreClass =
  "font-sans text-xs leading-[1.45] text-tx-2 whitespace-pre-wrap wrap-anywhere max-h-45 overflow-y-auto";
const noteClass = "text-xs text-tx-2 wrap-anywhere";

type Parsed<Tag extends ParsedToolInput["_tag"]> = Extract<ParsedToolInput, { readonly _tag: Tag }>;

const MAX_WRITE_PREVIEW_LINES = 400;

/** A longer diff is shown plain: a card that asks for approval is drawn again with each key typed in it. */
const MAX_HIGHLIGHTED_DIFF = 32 * 1024;

/** What to highlight `code` as, a change to `file`. */
const shownLanguage = (file: string | null, code: string): HighlightLanguage | null =>
  file === null || code.length > MAX_HIGHLIGHTED_DIFF ? null : languageOf(file);

const languageOfEdit = ({ filePath, edits }: Parsed<"Edit">): HighlightLanguage | null =>
  shownLanguage(
    filePath,
    edits.flatMap(({ diff }) => diff.rows.map((row) => (row._tag === "Line" ? row.text : ""))).join("\n"),
  );

/** Whether `parsed` renders syntax-highlighted code lines. */
export const hasHighlightedToolInput = (parsed: ParsedToolInput): boolean =>
  parsed._tag === "Edit" || parsed._tag === "Patch";

const formatTimeout = (ms: number): string => {
  if (ms >= 1000) {
    const secs = ms / 1000;
    return Number.isInteger(secs) ? `${secs}s` : `${secs.toFixed(1)}s`;
  }
  return `${ms}ms`;
};

/** The input of a call, and where and in which language it is shown. */
interface ShownInput {
  readonly parsed: ParsedToolInput;
  readonly cwd: string;
  readonly language?: Language | undefined;
}

/**
 * A structured view of a tool's input (diffs, commands, file paths, ...) with a raw JSON toggle, in the timeline.
 *
 * ```
 * div root
 * ├─ PrimaryView  BashInput | EditInput | PatchInput | ...
 * └─ details raw-details  the raw JSON
 * ```
 */
export const renderToolInput = <Msg>(
  h: Html.H<Msg>,
  { parsed, inputJson, cwd, language }: ShownInput & { readonly inputJson: string },
) =>
  parsed._tag === "Raw"
    ? RawInput(h, inputJson, FRAMED)
    : h.div
        .class("flex flex-col gap-1.5")
        .children(
          PrimaryView(h, parsed, FRAMED, cwd, language),
          h.details
            .class("flex flex-col gap-1")
            .children(
              h.summary.class("text-2xs text-tx-2 cursor-pointer select-none").children("Raw JSON"),
              RawInput(h, inputJson, FRAMED),
            ),
        );

/** The same view on the card that asks for the call. */
export const AskedToolInput = <Msg>(h: Html.H<Msg>, { parsed, cwd, language }: ShownInput) =>
  parsed._tag === "Raw" ? RawInput(h, parsed.inputJson, ASKED) : PrimaryView(h, parsed, ASKED, cwd, language);

/** The JSON of an input, on that card. */
export const AskedRawInput = <Msg>(h: Html.H<Msg>, inputJson: string) => RawInput(h, inputJson, ASKED);

const RawInput = <Msg>(h: Html.H<Msg>, inputJson: string, { rawClass }: InputLook) =>
  h.pre.class(rawClass).children(h.code(inputJson));

/** The view of a parsed tool input. */
const PrimaryView = <Msg>(
  h: Html.H<Msg>,
  parsed: Exclude<ParsedToolInput, { readonly _tag: "Raw" }>,
  look: InputLook,
  cwd: string,
  language?: Language,
) => {
  switch (parsed._tag) {
    case "Bash":
      return BashInput(h, parsed, look, cwd);
    case "Edit":
      return EditInput(h, parsed, look, cwd, language);
    case "Patch":
      return PatchInput(h, parsed, look, cwd, language);
    case "Write":
      return WriteInput(h, parsed, look, cwd, language);
    case "Read":
      return ReadInput(h, parsed, look, cwd);
    case "Grep":
      return GrepInput(h, parsed, look, cwd);
    case "Glob":
      return GlobInput(h, parsed, look, cwd);
    case "WebFetch":
      return WebFetchInput(h, parsed, look);
    case "WebSearch":
      return WebSearchInput(h, parsed, look);
    case "Agent":
      return AgentInput(h, parsed, look);
    case "NotebookEdit":
      return NotebookEditInput(h, parsed, look, cwd);
    case "Todo":
      return TodoInput(h, parsed, look, language);
    case "TaskCreate":
    case "TaskUpdate":
      return TaskInput(h, parsed, look, language);
    case "AskQuestion":
      return AskQuestionInput(h, parsed, language);
    case "Artifact":
      return ArtifactInput(h, parsed, look);
    case "Project":
      return (
        parsed.text !== null &&
        h.div.class(look.compactClass).children(h.pre.class(promptPreClass).children(parsed.text))
      );
  }
};

/** `span`: a file by its path in the thread's folder, and by its whole path outside it. */
const FilePath = <Msg>(h: Html.H<Msg>, filePath: string, { pathClass, dimsFolder }: InputLook, cwd: string) => {
  const shown = formatToolPath(filePath, cwd);
  const { directory, name } = splitPath(shown);
  return h.span
    .attr("title", filePath)
    .class(pathClass)
    .children(dimsFolder && directory !== "" ? [h.span.class("text-tx-2").children(`${directory}/`), name] : shown);
};

/** `div`: a row of pills; nothing when none of them is there. */
const PillsRow = <Msg>(h: Html.H<Msg>, pills: ReadonlyArray<View.Input<Msg> | false>) =>
  pills.some((pill) => pill !== false) && h.div.class("flex flex-wrap items-center gap-1.5").children(...pills);

/**
 * The command, its description, and its sandbox, background, timeout, cwd and domain pills. What is asked for is the
 * command, so on the card it comes first.
 */
const BashInput = <Msg>(h: Html.H<Msg>, parsed: Parsed<"Bash">, look: InputLook, cwd: string) => {
  const folder = parsed.cwd === null ? null : formatToolPath(parsed.cwd, cwd);
  const description = parsed.description !== null && h.div.class(noteClass).children(parsed.description);
  const pills = PillsRow(h, [
    parsed.dangerouslyDisableSandbox && h.span.class(tagClass("danger")).children("no sandbox"),
    parsed.background && h.span.class(tagClass()).children("background"),
    parsed.timeoutMs !== null && h.span.class(tagClass()).children(`timeout ${formatTimeout(parsed.timeoutMs)}`),
    // The thread's own folder goes without saying.
    folder !== null && folder !== "." && h.span.attr("title", parsed.cwd!).class(tagClass()).children(`cwd: ${folder}`),
    parsed.allowedDomains.length > 0 &&
      h.span.class(tagClass()).children(`domains: ${parsed.allowedDomains.join(", ")}`),
  ]);
  const command = h.div
    .attr("data-testid", "tool-bash-command")
    .class("flex items-start gap-2 font-mono max-h-65 overflow-y-auto", look.commandClass)
    .children(
      look === FRAMED && h.span.attr("aria-hidden", "true").class("text-tx-2 select-none shrink-0").children("$"),
      h.pre.class("text-tx whitespace-pre-wrap wrap-anywhere min-w-0 flex-1").children(h.code(parsed.command)),
    );
  return look === FRAMED
    ? h.div.class("flex flex-col gap-1.5").children(description, pills, command)
    : h.div.class("flex flex-col gap-1.5", look.insetClass).children(command, pills, description);
};

/** Each edit as an inline diff, with the file, replace-all and line stats in the header. */
const EditInput = <Msg>(h: Html.H<Msg>, parsed: Parsed<"Edit">, look: InputLook, cwd: string, language?: Language) => {
  const tr = t(language);
  const singleReplaceAll = parsed.edits.length === 1 && parsed.edits[0]?.replaceAll === true;
  const showHeader =
    parsed.filePath !== null ||
    singleReplaceAll ||
    parsed.edits.length > 1 ||
    parsed.totalAdditions > 0 ||
    parsed.totalDeletions > 0;

  return h.div
    .attr("data-testid", "tool-edit-diff")
    .class(look.frameClass)
    .children(
      showHeader &&
        h.div
          .attr(UNQUOTED, "")
          .class(look.headerClass)
          .children(
            h.div
              .class(headerLeftClass)
              .children(
                parsed.filePath !== null && FilePath(h, parsed.filePath, look, cwd),
                singleReplaceAll && h.span.class(tagClass("warning")).children("replace all"),
                parsed.edits.length > 1 &&
                  h.span.class(tagClass()).children(tr("tool.editsCount", { count: parsed.edits.length })),
              ),
            h.div
              .class(headerRightClass)
              .children(LineStats(h, { additions: parsed.totalAdditions, deletions: parsed.totalDeletions })),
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
                      "flex items-center gap-1.5 py-0.75 font-mono text-2xs text-tx-2 bg-bg-2 border-y border-ui",
                      look.insetClass,
                    )
                    .children(
                      h.span(tr("tool.editIndex", { index: editIndex + 1, total: parsed.edits.length })),
                      edit.replaceAll && h.span.class(tagClass("warning")).children("replace all"),
                    ),
                edit.diff.rows.length === 0
                  ? h.div.class("py-0.5 text-2xs text-tx-2", look.insetClass).children(tr("tool.noChanges"))
                  : CodeLines(
                      h,
                      textDiffRows(edit.diff.rows, languageOfEdit(parsed), language).map(codeRowOf),
                      look.spacing,
                    ),
              ),
          ),
        ),
    );
};

const parsedPatches = new WeakMap<Parsed<"Patch">, ParsedDiff>();
const unifiedOf = (parsed: Parsed<"Patch">): ParsedDiff => {
  let unified = parsedPatches.get(parsed);
  if (unified === undefined) {
    unified = parseUnifiedDiff(parsed.patch);
    parsedPatches.set(parsed, unified);
  }
  return unified;
};

/** A unified patch as diff rows, or the raw patch when it has no hunks. */
const PatchInput = <Msg>(
  h: Html.H<Msg>,
  parsed: Parsed<"Patch">,
  look: InputLook,
  cwd: string,
  language?: Language,
) => {
  const unified = unifiedOf(parsed);

  return h.div
    .attr("data-testid", "tool-patch-diff")
    .class(look.frameClass)
    .children(
      parsed.filePath !== null &&
        h.div
          .attr(UNQUOTED, "")
          .class(look.headerClass)
          .children(FilePath(h, parsed.filePath, look, cwd)),
      unified.hunks.length > 0
        ? h.div
            .class("max-h-70 overflow-auto")
            .children(
              CodeLines(
                h,
                diffRows(unified, shownLanguage(parsed.filePath, parsed.patch), language).map(codeRowOf),
                look.spacing,
              ),
            )
        : h.pre.class(look.codeClass).children(h.code(parsed.patch)),
    );
};

/** The written file's first lines, with append / overwrite / line count pills. */
const WriteInput = <Msg>(
  h: Html.H<Msg>,
  parsed: Parsed<"Write">,
  look: InputLook,
  cwd: string,
  language?: Language,
) => {
  const tr = t(language);
  let previewText: string | null = null;
  let truncatedCount = 0;
  if (parsed.content !== null) {
    const lines = splitLines(parsed.content);
    if (lines.length > MAX_WRITE_PREVIEW_LINES) {
      truncatedCount = lines.length - MAX_WRITE_PREVIEW_LINES;
      previewText = lines.slice(0, MAX_WRITE_PREVIEW_LINES).join("\n");
    } else {
      previewText = parsed.content;
    }
  }

  return h.div
    .attr("data-testid", "tool-write-preview")
    .class(look.frameClass)
    .children(
      h.div
        .attr(UNQUOTED, "")
        .class(look.headerClass)
        .children(
          h.div.class(headerLeftClass).children(FilePath(h, parsed.filePath, look, cwd)),
          h.div
            .class(headerRightClass)
            .children(
              parsed.append && h.span.class(tagClass("warning")).children("append"),
              parsed.overwrite && h.span.class(tagClass("warning")).children("overwrite"),
              parsed.lineCount !== null &&
                h.span.class(tagClass()).children(tr("tool.linesCount", { count: parsed.lineCount })),
            ),
        ),
      previewText !== null && h.pre.class(look.codeClass).children(h.code(previewText)),
      truncatedCount > 0 &&
        h.div
          .class("py-1.25 text-2xs text-tx-2 border-t border-ui bg-bg-2", look.insetClass)
          .children(tr("tool.moreLines", { count: truncatedCount })),
    );
};

/** The file and its line range, offset, limit or pages. */
const ReadInput = <Msg>(h: Html.H<Msg>, parsed: Parsed<"Read">, look: InputLook, cwd: string) => {
  const displayPath = formatToolPath(parsed.filePath, cwd);
  const rangeLabel =
    parsed.startLine !== null || parsed.endLine !== null
      ? `L${parsed.startLine ?? 1}${parsed.endLine !== null ? `-${parsed.endLine}` : "+"}`
      : null;

  return h.div
    .attr("data-testid", "tool-read-ref")
    .class(look.compactClass)
    .children(
      h.div
        .class(compactRowClass)
        .children(
          h.span.attr("title", parsed.filePath).class(look.nameClass).children(displayPath),
          rangeLabel !== null && h.span.class(tagClass()).children(rangeLabel),
          parsed.offset !== null && h.span.class(tagClass()).children(`offset ${parsed.offset}`),
          parsed.limit !== null && h.span.class(tagClass()).children(`limit ${parsed.limit}`),
          parsed.pages !== null && h.span.class(tagClass()).children(`pages ${parsed.pages}`),
        ),
    );
};

/** The pattern, where it searches, and its glob, type and mode pills. */
const GrepInput = <Msg>(h: Html.H<Msg>, parsed: Parsed<"Grep">, look: InputLook, cwd: string) => {
  return h.div
    .attr("data-testid", "tool-grep")
    .class(look.compactClass)
    .children(
      h.div.class(compactRowClass).children(
        h.code.class(look.nameClass).children(parsed.pattern),
        parsed.path !== null &&
          h.span
            .attr("title", parsed.path)
            .class(noteClass)
            .children(`in ${formatToolPath(parsed.path, cwd)}`),
      ),
      PillsRow(h, [
        parsed.glob !== null && h.span.class(tagClass()).children(`glob: ${parsed.glob}`),
        parsed.fileType !== null && h.span.class(tagClass()).children(`type: ${parsed.fileType}`),
        parsed.caseInsensitive && h.span.class(tagClass()).children("ignore case"),
        parsed.multiline && h.span.class(tagClass()).children("multiline"),
        parsed.outputMode !== null && h.span.class(tagClass()).children(parsed.outputMode),
      ]),
    );
};

/** The pattern and where it matches. */
const GlobInput = <Msg>(h: Html.H<Msg>, parsed: Parsed<"Glob">, look: InputLook, cwd: string) => {
  return h.div
    .attr("data-testid", "tool-glob")
    .class(look.compactClass)
    .children(
      h.div.class(compactRowClass).children(
        parsed.pattern !== null && h.code.class(look.nameClass).children(parsed.pattern),
        parsed.path !== null &&
          h.span
            .attr("title", parsed.path)
            .class(noteClass)
            .children(
              parsed.pattern !== null ? `in ${formatToolPath(parsed.path, cwd)}` : formatToolPath(parsed.path, cwd),
            ),
      ),
    );
};

/** The URL and the prompt run on the page. */
const WebFetchInput = <Msg>(h: Html.H<Msg>, parsed: Parsed<"WebFetch">, look: InputLook) => {
  return h.div
    .attr("data-testid", "tool-webfetch")
    .class(look.frameClass)
    .children(
      h.div
        .class(look.headerClass)
        .children(h.span.attr("title", parsed.url).class(look.pathClass).children(parsed.url)),
      parsed.prompt !== null &&
        h.div.class(look.bodyClass).children(h.pre.class(promptPreClass).children(parsed.prompt)),
    );
};

/** The query and its allowed or blocked domains. */
const WebSearchInput = <Msg>(h: Html.H<Msg>, parsed: Parsed<"WebSearch">, look: InputLook) => {
  return h.div
    .attr("data-testid", "tool-websearch")
    .class(look.compactClass)
    .children(
      h.div.class(compactRowClass).children(h.code.class(look.nameClass).children(parsed.query)),
      PillsRow(h, [
        parsed.allowedDomains.length > 0 &&
          h.span.class(tagClass()).children(`allow: ${parsed.allowedDomains.join(", ")}`),
        parsed.blockedDomains.length > 0 &&
          h.span.class(tagClass()).children(`block: ${parsed.blockedDomains.join(", ")}`),
      ]),
    );
};

/** The subagent's type, name, model and isolation, its description and prompt. */
const AgentInput = <Msg>(h: Html.H<Msg>, parsed: Parsed<"Agent">, look: InputLook) => {
  const hasHeaderPills =
    parsed.subagentType !== null ||
    parsed.name !== null ||
    parsed.model !== null ||
    parsed.isolation !== null ||
    parsed.background;

  return h.div
    .attr("data-testid", "tool-agent")
    .class(look.frameClass)
    .children(
      hasHeaderPills &&
        h.div
          .class(look.headerClass)
          .children(
            h.div
              .class(headerLeftClass)
              .children(
                parsed.subagentType !== null && h.span.class(tagClass()).children(parsed.subagentType),
                parsed.name !== null && h.span.class(tagClass()).children(parsed.name),
                parsed.model !== null && h.span.class(tagClass()).children(parsed.model),
                parsed.isolation !== null && h.span.class(tagClass()).children(parsed.isolation),
                parsed.background && h.span.class(tagClass()).children("background"),
              ),
          ),
      h.div
        .class(look.bodyClass)
        .children(
          parsed.description !== null && h.div.class(noteClass).children(parsed.description),
          parsed.prompt !== null && h.pre.class(promptPreClass).children(parsed.prompt),
        ),
    );
};

/** The notebook, the cell edited, and its new source. */
const NotebookEditInput = <Msg>(h: Html.H<Msg>, parsed: Parsed<"NotebookEdit">, look: InputLook, cwd: string) => {
  return h.div
    .attr("data-testid", "tool-notebook-edit")
    .class(look.frameClass)
    .children(
      h.div
        .attr(UNQUOTED, "")
        .class(look.headerClass)
        .children(
          h.div.class(headerLeftClass).children(FilePath(h, parsed.notebookPath, look, cwd)),
          h.div
            .class(headerRightClass)
            .children(
              parsed.editMode !== null && h.span.class(tagClass()).children(parsed.editMode),
              parsed.cellType !== null && h.span.class(tagClass()).children(parsed.cellType),
              parsed.cellId !== null && h.span.class(tagClass()).children(`#${parsed.cellId}`),
            ),
        ),
      parsed.newSource !== null && h.pre.class(look.codeClass).children(h.code(parsed.newSource)),
    );
};

/** The todo list with how far each item is. */
const TodoInput = <Msg>(h: Html.H<Msg>, parsed: Parsed<"Todo">, look: InputLook, language?: Language) => {
  return h.div
    .attr("data-testid", "tool-todo-list")
    .class(look.frameClass)
    .children(
      h.ul.class("py-1.5 list-none flex flex-col gap-1", look.insetClass).children(
        parsed.items.map(({ label, status }, idx) =>
          h.li
            .key(`todo-${idx}`)
            .class("flex items-start gap-2 text-xs leading-[1.4]")
            .children(
              h.span.class("shrink-0 inline-flex items-center h-[1.4em]").children(StepMark(h, status, language)),
              h.span.class("min-w-0 wrap-anywhere").children(label),
            ),
        ),
      ),
    );
};

/** The task that is added, with what is to be done, or what changes in one. */
const TaskInput = <Msg>(
  h: Html.H<Msg>,
  parsed: Parsed<"TaskCreate"> | Parsed<"TaskUpdate">,
  look: InputLook,
  language?: Language,
) =>
  h.div
    .attr("data-testid", "tool-task")
    .class(look.frameClass)
    .children(
      h.div
        .class("flex flex-col gap-1 py-1.5 text-xs leading-[1.4]", look.insetClass)
        .children(
          h.span(summarizeToolInput(parsed, undefined, language)),
          parsed._tag === "TaskCreate" &&
            parsed.description !== null &&
            h.span.class("text-tx-2 whitespace-pre-wrap wrap-anywhere").children(parsed.description),
        ),
    );

/** Each question with its options, which only the timeline shows. The answer is not in the input. */
const AskQuestionInput = <Msg>(h: Html.H<Msg>, parsed: Parsed<"AskQuestion">, language?: Language) => {
  const tr = t(language);
  return h.div
    .attr("data-testid", "tool-ask-question")
    .class(FRAMED.frameClass)
    .children(
      h.div.class("flex flex-col gap-2.5 py-2 px-2.5").children(
        parsed.questions.map((q, qIdx) =>
          h.div
            .key(`q-${qIdx}`)
            .class("flex flex-col gap-1.5")
            .children(
              h.div
                .class("flex flex-wrap items-center gap-1.5")
                .children(
                  q.header !== null && h.span.class(tagClass()).children(q.header),
                  h.span.class("text-xs font-semibold text-tx").children(q.question),
                  q.multiSelect && h.span.class(tagClass()).children(tr("question.multiSelect")),
                ),
              h.div.class("flex flex-col gap-1 pl-1").children(
                q.options.map((opt, optIdx) =>
                  h.div
                    .key(`opt-${qIdx}-${optIdx}`)
                    .class("flex flex-wrap items-baseline gap-1.5 text-xs")
                    .children(
                      h.span(`○ ${opt.label}`),
                      opt.description !== null && h.span.class(noteClass).children(`— ${opt.description}`),
                    ),
                ),
              ),
            ),
        ),
      ),
    );
};

/** The source of the page, which itself is in the reply. */
const ArtifactInput = <Msg>(h: Html.H<Msg>, parsed: Parsed<"Artifact">, look: InputLook) =>
  h.pre.class(look.rawClass).children(h.code(parsed.html));
