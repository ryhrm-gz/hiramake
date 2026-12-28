import { Option, Schema } from "effect";
import { AsyncResult } from "effect/reactivity";
import { UiSchema } from "effect/ui";
import { Html } from "effect/ui/html";
import { Button } from "effect/ui/kit";
import { type Language, localeTag } from "@hiramake/i18n";
import type { OutputCut } from "@hiramake/protocol";
import { AppLocale, currentLanguage, t } from "../../services/AppLanguage";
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
  reads: { lang: { provider: AppLocale, optional: true } },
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
    const lang = h.reads.lang;
    const tr = t(lang);
    const { output, cut, isError } = h.props;
    const full = AsyncResult.getOrElse(h.queries.full, () => null);
    const error = Option.getOrNull(AsyncResult.error(h.queries.full));
    return h.div.children(
      h.div
        .attr(UNQUOTED, "")
        .class("flex items-center justify-between gap-2 mb-1")
        .children(
          OutputLabel(h, isError, lang),
          full === null &&
            error === null &&
            Button(h, { onPress: CutToolOutputMessage.ClickedShowAll(), props: { disabled: showsAll } })
              .class(buttonClass("secondary", "xs"))
              .children(showsAll ? tr("common.loading") : tr("tool.showAll")),
        ),
      full === null &&
        error !== null &&
        h.p
          .attr("role", "alert")
          .class("mb-1 text-xs text-re-tx wrap-anywhere")
          .children(tr("tool.fullOutputFailed", { message: error.message })),
      full === null
        ? OutputText(h, { output, cut, isError }, "preview", lang)
        : OutputText(h, { ...full, isError }, "truncated", lang),
    );
  },
});

/** What a tool gave back, whole or cut. */
export const ToolCallOutput = <M>(
  h: Html.H<M>,
  output: string,
  { status, cut }: ToolCallItem,
  language?: Language,
) => {
  const isError = status === "error";
  return cut !== undefined
    ? CutToolOutput(h, { props: { output, cut, isError } })
    : h.div.children(
        h.div.attr(UNQUOTED, "").class("mb-0.5").children(OutputLabel(h, isError, language)),
        OutputText(h, { output, isError }, "preview", language),
      );
};

const OutputLabel = <M>(h: Html.H<M>, isError: boolean, language?: Language) => {
  const tr = t(language);
  return h.div.class("text-2xs text-tx-2").children(isError ? tr("tool.errorOutput") : tr("tool.output"));
};

/** `pre`: the text, with a line that says how much of it is omitted between the ends of one that was cut. */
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
  kind: "preview" | "truncated",
  language?: Language,
) => {
  const lang = language ?? currentLanguage();
  const tr = t(lang);
  return h.pre
    .class(codeBlockClass(isError ? "error" : "card"))
    .children(
      h.code(output),
      cut !== undefined && [
        h.div
          .class("my-1.5 font-sans text-2xs text-tx-2")
          .children(
            tr(kind === "preview" ? "tool.omittedTail" : "tool.omittedTruncated", {
              chars: cut.omittedChars.toLocaleString(localeTag(lang)),
            }),
          ),
        h.code(cut.tail),
      ],
    );
};
