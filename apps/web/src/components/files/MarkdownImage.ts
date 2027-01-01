import { Schema } from "effect";
import { AsyncResult } from "effect/reactivity";
import { Html } from "effect/ui/html";
import { WorktreeFileContent } from "../../services/FileQueries";
import { previewOf } from "./lib/filePreview";

const ImageAlign = Schema.Literals(["left", "right", "top", "middle", "bottom"]);

const alignClass = {
  left: "float-left mr-3 mb-2",
  right: "float-right ml-3 mb-2",
  top: "align-top",
  middle: "align-middle",
  bottom: "align-bottom",
} as const;

const sizeStyle = (width: string | null, height: string | null): Readonly<Record<string, string>> => ({
  ...(width !== null && { width }),
  ...(height !== null && { height }),
});

/**
 * An image file of the worktree rendered inline inside a Markdown preview. Reads the file through `WorktreeFileContent`
 * so PNG/JPEG/GIF/WebP/SVG images work under the page's strict CSP and in the workbench.
 */
export const MarkdownImage = Html.component({
  name: "MarkdownImage",
  props: Schema.Struct({
    /** The worktree's folder. */
    path: Schema.String,
    /** The resolved image file path inside the worktree. */
    file: Schema.String,
    alt: Schema.String,
    title: Schema.NullOr(Schema.String),
    width: Schema.NullOr(Schema.String),
    height: Schema.NullOr(Schema.String),
    align: Schema.NullOr(ImageAlign),
  }),
  model: Schema.Null,
  message: Schema.Never,
  queries: {
    content: {
      query: WorktreeFileContent,
      args: ({ props }) => ({ path: props.path, file: props.file }),
    },
  },
}).make({
  init: () => null,
  update: {},
  view: (h) => {
    const { file, alt, title, width, height, align } = h.props;
    const style = sizeStyle(width, height);
    const placement = align === null ? "align-middle" : alignClass[align];
    const fallback = () =>
      h.span
        .attr("title", title ?? file)
        .class("text-tx-2")
        .children(alt === "" ? file : alt);

    return AsyncResult.match(h.queries.content, {
      onInitial: () =>
        width !== null || height !== null
          ? h.span.attr("aria-hidden", "true").class("inline-block max-w-full rounded-sm bg-ui", placement).style(style)
          : fallback(),
      onFailure: fallback,
      onSuccess: ({ value }) => {
        const preview = previewOf(value);
        if (preview?._tag !== "Image") return fallback();
        const sizing =
          width !== null && height !== null
            ? "object-contain"
            : width !== null
              ? "h-auto"
              : height !== null
                ? "w-auto"
                : "h-auto";
        return h.img
          .attrs({ src: preview.url, alt, title: title ?? undefined })
          .class("inline-block max-w-full", placement, sizing)
          .style(style);
      },
    });
  },
});
