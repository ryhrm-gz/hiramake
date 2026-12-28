import { Schema } from "effect";
import { AsyncResult } from "effect/reactivity";
import { Html } from "effect/ui/html";
import { type Language } from "@hiramake/i18n";
import type { GitFileDiff } from "@hiramake/protocol";
import { languageOf } from "../../parsers/CodeHighlighter";
import { type ParsedDiff, parseUnifiedDiff } from "../../parsers/DiffParser";
import { AppLocale, t } from "../../services/AppLanguage";
import { type CommandError, failureMessage } from "../../services/Commands";
import { CodeRows } from "../code/CodeRows";
import { paneErrorClass, paneHeaderClass, paneNoticeClass } from "../files/lib/styles";
import { CopyPathButton } from "../files/PaneActions";
import { PathLabel } from "../files/PathLabel";
import { CenterState, LoadingState } from "../kit/CenterState";
import { ChangeLabel, LineStats } from "./ChangeMark";
import { type DiffFileEntry, entryDisplayPath } from "./lib/diffEntries";
import { codeRowOf } from "./lib/codeRowOf";
import { diffRows } from "./lib/diffRows";
import { GitDiffPanelMessage } from "./lib/GitDiffPanelModel";

type H = Html.H<GitDiffPanelMessage>;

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
    readonly active: DiffFileEntry;
    readonly copyError: string | null;
    readonly diff: AsyncResult.AsyncResult<GitFileDiff, CommandError>;
    readonly language?: Language | undefined;
  },
) => {
  return h.div
    .class("flex-1 min-w-0 min-h-0 flex flex-col overflow-hidden")
    .children(
      DiffPaneHeader(h, options.active, options.language),
      options.copyError !== null && h.div.attr("role", "alert").class(paneErrorClass).children(options.copyError),
      DiffBody(h, options.diff, options.language),
    );
};

/** The file's path and line stats, what happened to it, and Copy path. */
const DiffPaneHeader = (h: H, entry: DiffFileEntry, language?: Language) =>
  h.div
    .class(paneHeaderClass)
    .children(
      h.div
        .class("min-w-0 flex items-center gap-2")
        .children(PathLabel(h, entry.file, entryDisplayPath(entry)), !entry.binary && LineStats(h, entry)),
      h.div
        .class("shrink-0 flex items-center gap-1.5")
        .children(
          entry.kind !== "modified" && ChangeLabel(h, entry.kind, language),
          CopyPathButton(h, GitDiffPanelMessage.ClickedCopyFilePath({ file: entry.file }), language),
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
  reads: { lang: { provider: AppLocale, optional: true } },
}).make({
  init: () => null,
  update: ($) => $.model,
  view: (h) => {
    const lang = h.reads.lang;
    const tr = t(lang);
    const parsed = parseUnifiedDiff(h.props.patch);
    if (h.props.binary || parsed.isBinary) {
      return CenterState(h, {
        heading: tr("diff.binaryHeading"),
        text: tr("diff.binaryText"),
      });
    }
    if (parsed.hunks.length === 0) return NoLineChanges(h, parsed, lang);
    return CodeRows(h, {
      testId: "diff-lines",
      commentable: h.props.file,
      rows: diffRows(parsed, languageOf(h.props.file), lang).map(codeRowOf),
    });
  },
});

/** The loaded diff: a truncation warning, then the parsed diff body. */
const DiffBody = (
  h: H,
  diff: AsyncResult.AsyncResult<GitFileDiff, CommandError>,
  language?: Language,
) => {
  const tr = t(language);
  return AsyncResult.match(diff, {
    onInitial: () => LoadingState(h, tr("diff.loading")),
    onFailure: ({ cause }) =>
      CenterState(h, { heading: tr("diff.loadFailed"), text: failureMessage(cause), alert: true }),
    onSuccess: ({ value }) => [
      value.truncated && h.div.class(paneNoticeClass).children(tr("diff.truncatedNotice")),
      DiffBodyView(h, {
        key: `${value.scope}:${value.file}`,
        props: { file: value.file, patch: value.patch, binary: value.binary },
      }),
    ],
  });
};

/** A diff with headers (such as a mode change) but no hunks. */
const NoLineChanges = <M>(h: Html.H<M>, parsed: ParsedDiff, language?: Language) => {
  const tr = t(language);
  return h.div.class("flex-1 min-h-0 flex flex-col overflow-auto").children(
    parsed.headers.length > 0 &&
      h.pre.class("py-3 px-3 font-mono text-xs text-tx-2 whitespace-pre-wrap").children(parsed.headers.join("\n")),
    CenterState(h, {
      text: parsed.headers.length > 0 ? tr("diff.noTextChanges") : tr("diff.noDiffAvailable"),
    }),
  );
};
