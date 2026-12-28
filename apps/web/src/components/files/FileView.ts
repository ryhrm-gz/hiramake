import { Schema } from "effect";
import { AsyncResult } from "effect/reactivity";
import { Html } from "effect/ui/html";
import { type Language } from "@hiramake/i18n";
import type { FileContent } from "@hiramake/protocol";
import { t } from "../../services/AppLanguage";
import { highlightLines, languageOf, splitLines } from "../../parsers/CodeHighlighter";
import { type CommandError, failureMessage } from "../../services/Commands";
import { CodeRows } from "../code/CodeRows";
import { CenterState, LoadingState } from "../kit/CenterState";
import { paneNoticeClass } from "./lib/styles";

/** The file's numbered lines, highlighted once per content however often the panel draws. */
export const FileLines = Html.component({
  name: "FileLines",
  props: Schema.Struct({ file: Schema.String, content: Schema.String }),
  model: Schema.Null,
  message: Schema.Never,
}).make({
  init: () => null,
  update: ($) => $.model,
  view: (h) => {
    const lines = highlightLines(splitLines(h.props.content), languageOf(h.props.file));
    return CodeRows(h, {
      testId: "file-lines",
      rows: lines.map((code, index) => ({
        rowClass: "bg-bg",
        number: index + 1,
        numberClass: "text-tx-3",
        code,
      })),
    });
  },
});

/** The loaded file: a notice if it was cut short, then its lines. */
export const FileView = <M>(
  h: Html.H<M>,
  result: AsyncResult.AsyncResult<FileContent, CommandError>,
  language?: Language,
) => {
  const tr = t(language);
  return AsyncResult.match(result, {
    onInitial: () => LoadingState(h, tr("files.loading")),
    onFailure: ({ cause }) =>
      CenterState(h, { heading: tr("files.loadFailed"), text: failureMessage(cause), alert: true }),
    onSuccess: ({ value }) => {
      if (value.binary) {
        return CenterState(h, { heading: tr("files.binaryHeading"), text: tr("files.binaryText") });
      }
      if (value.content === "") return CenterState(h, { text: tr("files.emptyFile") });
      return [
        value.truncated && h.div.class(paneNoticeClass).children(tr("files.truncatedNotice")),
        FileLines(h, { key: value.file, props: { file: value.file, content: value.content } }),
      ];
    },
  });
};
