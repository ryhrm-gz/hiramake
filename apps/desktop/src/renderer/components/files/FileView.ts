import { Schema } from "effect";
import { AsyncResult } from "effect/reactivity";
import { Html } from "effect/ui/html";
import type { FileContent } from "@hiramake/protocol";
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
      key: "lines",
      testId: "file-lines",
      rows: lines.map((code, index) => ({
        rowClass: "bg-bg",
        number: index + 1,
        numberClass: "text-tx-3",
        barClass: "",
        code,
      })),
    });
  },
});

/** The loaded file: a notice if it was cut short, then its lines. */
export const FileView = <M>(h: Html.H<M>, result: AsyncResult.AsyncResult<FileContent, CommandError>) =>
  AsyncResult.match(result, {
    onInitial: () => LoadingState(h, "ファイルを読み込み中…"),
    onFailure: ({ cause }) =>
      CenterState(h, { heading: "ファイルを読み込めませんでした", text: failureMessage(cause), alert: true }),
    onSuccess: ({ value }) => {
      if (value.binary) {
        return CenterState(h, { heading: "バイナリファイル", text: "バイナリファイルの内容は表示できません。" });
      }
      if (value.content === "") return CenterState(h, { text: "空のファイルです。" });
      return [
        value.truncated &&
          h.div.class(paneNoticeClass).children("大きなファイルのため、先頭の 512 KB だけを表示しています。"),
        FileLines(h, { key: value.file, props: { file: value.file, content: value.content } }),
      ];
    },
  });
