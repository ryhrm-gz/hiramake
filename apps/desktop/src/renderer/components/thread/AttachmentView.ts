import type { View } from "effect/ui";
import type { Html } from "effect/ui/html";
import { type Attachment, isImageAttachment } from "@hiramake/protocol";
import { FileIcon } from "../icon/FileIcon";
import { AttachedImage, type AttachedImageSize } from "./AttachedImage";

/** `span`: a file's icon and name, with what `end` adds. */
export const FileChip = <M>(h: Html.H<M>, name: string, end?: View.Input<M>) =>
  h.span
    .attr("title", name)
    .class("inline-flex items-center gap-1.5 max-w-60 h-8 px-2.5 rounded-lg border border-ui-2 bg-ui text-sm text-tx")
    .children(
      h.span.attr("aria-hidden", "true").class("shrink-0 inline-flex text-tx-2").children(FileIcon(h, name)),
      h.span.class("min-w-0 truncate").children(name),
      end,
    );

/** An image as itself, any other file as a chip. */
export const AttachmentView = <M>(h: Html.H<M>, attachment: Attachment, size: AttachedImageSize) =>
  isImageAttachment(attachment)
    ? AttachedImage(h, { key: attachment.id, props: { attachment, size } })
    : FileChip(h, attachment.name);
