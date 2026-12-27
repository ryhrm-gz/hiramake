import { Option, Schema } from "effect";
import { AsyncResult } from "effect/reactivity";
import { UiSchema } from "effect/ui";
import { Html } from "effect/ui/html";
import { Button } from "effect/ui/kit";
import type { OutputCut } from "@hiramake/protocol";
import { FullToolOutput } from "../../services/ToolOutputs";
import { PreviewCut, type ToolCallItem } from "../../state/Timeline";
import { UNQUOTED } from "../comment/lib/commentable";
import { buttonClass, codeBlockClass } from "../kit/lib/styles";

export const CutToolOutputMessage = UiSchema.TaggedEnum({
  ClickedShowAll: {},
});

/**
 * An output that the timeline has only the start and end of, and the whole of it once asked for.
 *
 * ```
 * div
 * ├─ div
 * │  ├─ OutputLabel
 * │  └─ button show-all (until the whole output is here or could not be loaded)
 * ├─ p alert (if it could not be loaded)
 * └─ OutputText
 * ```
 */
export const CutToolOutput = Html.component({
  name: "CutToolOutput",
  props: Schema.Struct({
    output: Schema.String,
    cut: PreviewCut,
    isError: Schema.Boolean,
  }),
  model: Schema.Struct({ showsAll: Schema.Boolean }),
  message: CutToolOutputMessage,
  queries: {
    full: {
      query: FullToolOutput,
      args: ({ props, model }) => (model.showsAll ? { seq: props.cut.seq } : undefined),
    },
  },
}).make({
  init: () => ({ showsAll: false }),
  update: {
    ClickedShowAll: ($) => $.evolve({ showsAll: true }),
  },
  view: (h, { showsAll }) => {
    const { output, cut, isError } = h.props;
    const full = AsyncResult.getOrElse(h.queries.full, () => null);
    const error = Option.getOrNull(AsyncResult.error(h.queries.full));
    return h.div.children(
      h.div
        .attr(UNQUOTED, "")
        .class("flex items-center justify-between gap-2 mb-1")
        .children(
          OutputLabel(h, isError),
          full === null &&
            error === null &&
            Button(h, { onPress: CutToolOutputMessage.ClickedShowAll(), props: { disabled: showsAll } })
              .class(buttonClass("secondary", "xs"))
              .children(showsAll ? "読み込み中…" : "すべて表示"),
        ),
      full === null &&
        error !== null &&
        h.p
          .attr("role", "alert")
          .class("mb-1 text-xs text-re-tx wrap-anywhere")
          .children(`出力全体を読み込めませんでした: ${error.message}`),
      full === null
        ? OutputText(h, { output, cut, isError }, "を省略")
        : OutputText(h, { ...full, isError }, "省略（出力が長すぎるため保存されていません）"),
    );
  },
});

/** What a tool gave back, whole or cut. */
export const ToolCallOutput = <M>(h: Html.H<M>, output: string, { status, cut }: ToolCallItem) => {
  const isError = status === "error";
  return cut !== undefined
    ? CutToolOutput(h, { props: { output, cut, isError } })
    : h.div.children(
        h.div.attr(UNQUOTED, "").class("mb-0.5").children(OutputLabel(h, isError)),
        OutputText(h, { output, isError }, ""),
      );
};

const OutputLabel = <M>(h: Html.H<M>, isError: boolean) =>
  h.div.class("text-2xs text-tx-2").children(isError ? "エラー出力" : "出力");

/** `pre`: the text, with a line that says how much of it `isMissing` between the ends of one that was cut. */
const OutputText = <M>(
  h: Html.H<M>,
  {
    output,
    cut,
    isError,
  }: {
    readonly output: string;
    readonly cut?: OutputCut | undefined;
    readonly isError: boolean;
  },
  isMissing: string,
) =>
  h.pre
    .class(codeBlockClass(isError ? "error" : "card"))
    .children(
      h.code(output),
      cut !== undefined && [
        h.div
          .class("my-1.5 font-sans text-2xs text-tx-2")
          .children(`… ${cut.omittedChars.toLocaleString("ja-JP")} 文字${isMissing} …`),
        h.code(cut.tail),
      ],
    );
