import { Schema } from "effect";
import { AsyncResult } from "effect/reactivity";
import { Html } from "effect/ui/html";
import type { GitFileDiff } from "@hiramake/protocol";
import { languageOf } from "../../parsers/CodeHighlighter";
import { type DiffLineKind, type ParsedDiff, parseUnifiedDiff } from "../../parsers/DiffParser";
import { type CommandError, failureMessage } from "../../services/Commands";
import { type CodeRow, CodeRows } from "../code/CodeRows";
import { paneErrorClass, paneHeaderClass, paneNoticeClass } from "../files/lib/styles";
import { CopyPathButton } from "../files/PaneActions";
import { PathLabel } from "../files/PathLabel";
import { CenterState, LoadingState } from "../kit/CenterState";
import { ChangeLabel, LineStats } from "./ChangeMark";
import { type DiffFileEntry, entryDisplayPath } from "./lib/diffEntries";
import { type DiffRow, diffRows } from "./lib/diffRows";
import { GitDiffPanelMessage } from "./lib/GitDiffPanelModel";

type H = Html.H<GitDiffPanelMessage>;

/** A deleted line's bar is dashed, so it differs from an added one's by more than its color. */
const LINE_LOOKS: Record<DiffLineKind, Pick<CodeRow, "rowClass" | "numberClass" | "barClass">> = {
  add: { rowClass: "bg-gr-bg", numberClass: "text-gr", barClass: "bg-gr" },
  delete: {
    rowClass: "bg-re-bg",
    numberClass: "text-re",
    barClass: "bg-[repeating-linear-gradient(to_bottom,var(--color-re)_0_2px,transparent_2px_4px)]",
  },
  context: { rowClass: "bg-bg", numberClass: "text-tx-3", barClass: "" },
  meta: { rowClass: "bg-bg text-tx-2 italic", numberClass: "text-tx-3", barClass: "" },
};

const codeRowOf = (row: DiffRow): CodeRow =>
  row._tag === "Line"
    ? { ...LINE_LOOKS[row.kind], number: row.number, sign: row.sign, code: row.code }
    : {
        rowClass: "bg-bg-2 text-tx-2",
        numberClass: "",
        barClass: "",
        number: null,
        code: [{ text: row.text, scope: null }],
      };

/**
 * ```
 * div pane
 * ├─ DiffPaneHeader
 * ├─ div banner-error (copy failed)
 * └─ DiffBody
 * ```
 */
export const DiffPane = (
  h: H,
  options: {
    readonly active: DiffFileEntry | undefined;
    readonly copyError: string | null;
    readonly diff: AsyncResult.AsyncResult<GitFileDiff, CommandError>;
  },
) => {
  const { active } = options;
  if (active === undefined) return CenterState(h, { text: "ファイルを選択すると Diff を表示します。" });
  return h.div
    .class("flex-1 min-w-0 min-h-0 flex flex-col overflow-hidden")
    .children(
      DiffPaneHeader(h, active),
      options.copyError !== null && h.div.attr("role", "alert").class(paneErrorClass).children(options.copyError),
      DiffBody(h, options.diff),
    );
};

/** The file's path and line stats, what happened to it, and Copy path. */
const DiffPaneHeader = (h: H, entry: DiffFileEntry) =>
  h.div
    .class(paneHeaderClass)
    .children(
      h.div
        .class("min-w-0 flex items-center gap-2")
        .children(PathLabel(h, entry.file, entryDisplayPath(entry)), !entry.binary && LineStats(h, entry)),
      h.div
        .class("shrink-0 flex items-center gap-1.5")
        .children(
          entry.kind !== "modified" && ChangeLabel(h, entry.kind),
          CopyPathButton(h, GitDiffPanelMessage.ClickedCopyFilePath({ file: entry.file })),
        ),
    );

/** The parsed and highlighted diff, kept apart so copy errors or filter changes do not work it out again. */
export const DiffBodyView = Html.component({
  name: "DiffBodyView",
  props: Schema.Struct({
    file: Schema.String,
    patch: Schema.String,
    binary: Schema.Boolean,
  }),
  model: Schema.Null,
  message: Schema.Never,
}).make({
  init: () => null,
  update: ($) => $.model,
  view: (h) => {
    const parsed = parseUnifiedDiff(h.props.patch);
    if (h.props.binary || parsed.isBinary) {
      return CenterState(h, {
        heading: "バイナリファイルが変更されています",
        text: "バイナリファイルのテキスト Diff は表示できません。",
      });
    }
    if (parsed.hunks.length === 0) return NoLineChanges(h, parsed);
    return CodeRows(h, {
      key: "lines",
      testId: "diff-lines",
      commentable: h.props.file,
      rows: diffRows(parsed, languageOf(h.props.file)).map(codeRowOf),
    });
  },
});

/** The loaded diff: a truncation warning, then the parsed diff body. */
const DiffBody = (h: H, diff: AsyncResult.AsyncResult<GitFileDiff, CommandError>) =>
  AsyncResult.match(diff, {
    onInitial: () => LoadingState(h, "Diff を読み込み中…"),
    onFailure: ({ cause }) =>
      CenterState(h, { heading: "Diff を読み込めませんでした", text: failureMessage(cause), alert: true }),
    onSuccess: ({ value }) => [
      value.truncated &&
        h.div
          .class(paneNoticeClass)
          .children("Diff は 256 KB で省略されました。変更全体を確認するにはエディタで開いてください。"),
      DiffBodyView(h, {
        key: `${value.scope}:${value.file}`,
        props: { file: value.file, patch: value.patch, binary: value.binary },
      }),
    ],
  });

/** A diff with headers (such as a mode change) but no hunks. */
const NoLineChanges = <M>(h: Html.H<M>, parsed: ParsedDiff) =>
  h.div.class("flex-1 min-h-0 flex flex-col overflow-auto").children(
    parsed.headers.length > 0 &&
      h.pre.class("py-3 px-3 font-mono text-xs text-tx-2 whitespace-pre-wrap").children(parsed.headers.join("\n")),
    CenterState(h, {
      text: parsed.headers.length > 0 ? "テキスト行の変更はありません。" : "表示できる Diff がありません。",
    }),
  );
