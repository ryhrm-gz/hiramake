import { Schema } from "effect";
import { AsyncResult } from "effect/reactivity";
import { UiSchema } from "effect/ui";
import { Html } from "effect/ui/html";
import { Dialog } from "effect/ui/kit";
import { Attachment } from "@hiramake/protocol";
import { AppLocale, t } from "../../services/AppLanguage";
import { AttachmentUrl } from "../../services/Attachments";
import { fadeClass, focusRingClass } from "../kit/lib/styles";
import { overThreadPaneClass } from "./lib/styles";

export const AttachedImageMessage = UiSchema.TaggedEnum({
  ClickedThumbnail: {},
  RequestedClose: {},
});

/**
 * An image sent with a message, which a click enlarges over its thread's pane. Another click anywhere, or Escape, closes it.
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
  props: Schema.Struct({ attachment: Attachment }),
  model: Schema.Struct({ open: Schema.Boolean }),
  message: AttachedImageMessage,
  reads: { lang: { provider: AppLocale, optional: true } },
  queries: {
    thumbnailUrl: { query: AttachmentUrl, args: ({ props }) => ({ id: props.attachment.id, thumbnail: true }) },
    /** Full-resolution image is loaded only while the user opens the enlarged dialog. */
    url: { query: AttachmentUrl, args: ({ props, model }) => (model.open ? { id: props.attachment.id } : undefined) },
  },
}).make({
  init: () => ({ open: false }),
  update: {
    ClickedThumbnail: ($) => $.evolve({ open: true }),
    RequestedClose: ($) => $.evolve({ open: false }),
  },
  view: (h, { open }) => {
    const tr = t(h.reads.lang);
    const { name } = h.props.attachment;
    const thumbnailUrl = AsyncResult.getOrElse(h.queries.thumbnailUrl, () => undefined);
    const fullUrl = AsyncResult.getOrElse(h.queries.url, () => undefined);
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
            .attrs({ type: "button", "aria-label": tr("thread.enlargeImage", { name }) })
            .class("block max-w-full rounded-lg cursor-zoom-in", focusRingClass)
            .children(
              h.img
                .attrs({ src: thumbnailUrl, alt: name, title: name, loading: "lazy", decoding: "async" })
                .class("block h-28 max-w-60 object-cover rounded-lg border border-ui-2 bg-ui"),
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
                    .attrs({ type: "button", "aria-label": tr("thread.closeEnlarged") })
                    .class("block rounded-xl cursor-zoom-out", focusRingClass)
                    .children(EnlargedImage(h, name, fullUrl)),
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
    .attrs({ src: url, alt: name, decoding: "async" })
    .class("block max-w-[calc(100cqw-48px)] max-h-[calc(100cqh-48px)] rounded-xl shadow-menu");
