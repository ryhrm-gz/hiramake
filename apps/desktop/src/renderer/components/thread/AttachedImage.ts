import { Schema } from "effect";
import { AsyncResult } from "effect/reactivity";
import { UiSchema } from "effect/ui";
import { Html } from "effect/ui/html";
import { Dialog } from "effect/ui/kit";
import { Attachment } from "@hiramake/protocol";
import { AttachmentUrl } from "../../services/Attachments";
import { fadeClass } from "../kit/lib/styles";
import { overThreadPaneClass } from "./lib/styles";

const THUMBNAIL_SIZES = {
  /** In the composer. */
  draft: "size-14 object-cover",
  /** In a sent message. */
  sent: "h-28 max-w-60 object-cover",
} as const;

const AttachedImageSize = Schema.Literals(["draft", "sent"]);
export type AttachedImageSize = typeof AttachedImageSize.Type;

export const AttachedImageMessage = UiSchema.TaggedEnum({
  ClickedThumbnail: {},
  RequestedClose: {},
});

/**
 * An attached image, which a click enlarges over its thread's pane. Another click anywhere, or Escape, closes it.
 *
 * ```
 * button thumbnail
 * div portal (while open)
 * └─ div viewport
 *    └─ div popup
 *       └─ button close
 *          └─ EnlargedImage
 * ```
 */
export const AttachedImage = Html.component({
  name: "AttachedImage",
  props: Schema.Struct({
    attachment: Attachment,
    size: AttachedImageSize,
  }),
  model: Schema.Struct({ open: Schema.Boolean }),
  message: AttachedImageMessage,
  queries: {
    url: { query: AttachmentUrl, args: ({ props }) => ({ id: props.attachment.id }) },
  },
}).make({
  init: () => ({ open: false }),
  update: {
    ClickedThumbnail: ($) => $.evolve({ open: true }),
    RequestedClose: ($) => $.evolve({ open: false }),
  },
  view: (h, { open }) => {
    const {
      attachment: { name },
      size,
    } = h.props;
    const url = AsyncResult.getOrElse(h.queries.url, () => undefined);
    return Dialog(h, {
      props: { open },
      onEmit: {
        RequestedOpen: () => AttachedImageMessage.ClickedThumbnail(),
        RequestedClose: () => AttachedImageMessage.RequestedClose(),
        Settled: () => undefined,
      },
      view: (dialog) =>
        h.div.class("contents").children(
          dialog
            .trigger(h.button)
            .attrs({ type: "button", "aria-label": `${name} を拡大` })
            .class("block max-w-full rounded-lg cursor-zoom-in focus-visible:outline-2 focus-visible:outline-bl")
            .children(
              h.img
                .attrs({ src: url, alt: name, title: name })
                .class("block rounded-lg border border-ui-2 bg-ui", THUMBNAIL_SIZES[size]),
            ),
          dialog.portal(h.div)?.children(
            dialog
              .viewport(
                h.div.class(
                  "grid place-items-center bg-bg cursor-zoom-out [container-type:size]",
                  overThreadPaneClass,
                  fadeClass,
                ),
              )
              .children(
                dialog.popup(h.div.attr("aria-label", name).class("outline-none", fadeClass)).children(
                  dialog
                    .close(h.button)
                    .attrs({ type: "button", "aria-label": "拡大表示を閉じる" })
                    .class("block rounded-xl cursor-zoom-out focus-visible:outline-2 focus-visible:outline-bl")
                    .children(EnlargedImage(h, name, url)),
                ),
              ),
          ),
        ),
    });
  },
});

/** `img`: the image at its own size, or as large as the pane lets it be. */
const EnlargedImage = <M>(h: Html.H<M>, name: string, url: string | undefined) =>
  h.img
    .attrs({ src: url, alt: name })
    .class("block max-w-[calc(100cqw-48px)] max-h-[calc(100cqh-48px)] rounded-xl shadow-menu");
