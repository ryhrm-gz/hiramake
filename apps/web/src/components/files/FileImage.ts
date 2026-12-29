import { Schema } from "effect";
import { Mount, UiSchema } from "effect/ui";
import { Html } from "effect/ui/html";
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
    file: Schema.String,
    url: Schema.String,
    /** In bytes. */
    size: Schema.Finite,
  }),
  model: Schema.Struct({ picture: Schema.NullOr(PictureSize) }),
  message: FileImageMessage,
}).make({
  init: () => ({ picture: null }),
  update: {
    LoadedImage: ($, { width, height }) => $.evolve({ picture: { width, height } }),
  },
  view: (h, { picture }) => {
    const { file, url, size } = h.props;
    return h.figure.class("flex-1 min-h-0 flex flex-col items-center gap-3 p-6").children(
      h.div.class("flex-1 min-h-0 w-full flex items-center justify-center").children(
        h.img
          .attrs({ src: url, alt: splitPath(file).name })
          .class("max-w-full max-h-full rounded-xl border border-ui bg-checkers")
          .onMount(ReadImageSize().pipe(Mount.map((picture) => FileImageMessage.LoadedImage(picture)))),
      ),
      h.figcaption
        .class("shrink-0 text-xs text-tx-2 tabular-nums")
        .children(picture !== null && `${picture.width} × ${picture.height} · `, fileSize(size)),
    );
  },
});
