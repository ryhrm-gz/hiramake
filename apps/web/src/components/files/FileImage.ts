import { Schema } from "effect";
import { AsyncResult } from "effect/reactivity";
import { Mount, UiSchema } from "effect/ui";
import { Html } from "effect/ui/html";
import { WorktreeFileImageUrl } from "../../services/FileQueries";
import { fileSize } from "./lib/filePreview";
import { splitPath } from "./lib/fileTree";
import { ReadImageSize } from "./lib/ReadImageSize";

const PictureSize = Schema.Struct({ width: Schema.Finite, height: Schema.Finite });

export const FileImageMessage = UiSchema.TaggedEnum({
  LoadedImage: PictureSize.fields,
});

/**
 * A picture as large as it is, or as there is room for, on a ground that shows where it is transparent.
 *
 * ```
 * figure
 * ├─ div
 * │  └─ img
 * └─ figcaption 512 × 512 · 12 KB
 * ```
 */
export const FileImage = Html.component({
  name: "FileImage",
  props: Schema.Struct({
    /** Worktree path, supplied when the image loads via signed `/git/file-raw` instead of an inline data URL. */
    path: Schema.optional(Schema.String),
    file: Schema.String,
    url: Schema.NullOr(Schema.String),
    /** Cache-busting version for `/git/file-raw`. */
    version: Schema.optional(Schema.String),
    /** In bytes. */
    size: Schema.Finite,
  }),
  model: Schema.Struct({ picture: Schema.NullOr(PictureSize) }),
  message: FileImageMessage,
  queries: {
    rawUrl: {
      query: WorktreeFileImageUrl,
      args: ({ props }) =>
        props.url === null && props.path !== undefined
          ? { path: props.path, file: props.file, ...(props.version === undefined ? {} : { version: props.version }) }
          : undefined,
    },
  },
}).make({
  init: () => ({ picture: null }),
  update: {
    LoadedImage: ($, { width, height }) => $.evolve({ picture: { width, height } }),
  },
  view: (h, { picture }) => {
    const { file, url, size } = h.props;
    const src = url ?? AsyncResult.getOrElse(h.queries.rawUrl, () => undefined);
    return h.figure.class("flex-1 min-h-0 flex flex-col items-center gap-3 p-6").children(
      h.div.class("flex-1 min-h-0 w-full flex items-center justify-center").children(
        src !== undefined &&
          h.img
            .attrs({ src, alt: splitPath(file).name, loading: "lazy", decoding: "async" })
            .class("max-w-full max-h-full rounded-xl border border-ui bg-checkers")
            .onMount(ReadImageSize().pipe(Mount.map((picture) => FileImageMessage.LoadedImage(picture)))),
      ),
      h.figcaption
        .class("shrink-0 text-xs text-tx-2 tabular-nums")
        .children(picture !== null && `${picture.width} × ${picture.height} · `, fileSize(size)),
    );
  },
});
