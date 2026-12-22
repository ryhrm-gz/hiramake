import { ByteSize, Layer } from "effect";
import type { View } from "effect/ui";
import type { Html } from "effect/ui/html";
import { Button, FileDrop } from "effect/ui/kit";
import { MAX_ATTACHMENT_BYTES } from "@hiramake/protocol";
import { AttachmentUrl, UploadAttachment } from "../../services/Attachments";
import { CloseIcon, PlusIcon } from "../icon/glyphs";
import { roundFilledButtonClass } from "../kit/lib/styles";
import { withTip } from "../kit/Tip";
import { AttachmentView, FileChip } from "./AttachmentView";
import { type DraftAttachment, pastedFiles, tooLargeMessage } from "./lib/draftAttachments";
import { composerCardClass, composerFooterClass, removeAttachmentClass } from "./lib/styles";

interface PromptCardOptions<M, R> {
  /** The card's id, which the prompt's menu lines up with. */
  readonly id: string;
  readonly attachments: ReadonlyArray<DraftAttachment>;
  /** No file can be added or removed, as while the message is being sent. */
  readonly disabled: boolean;
  readonly onAdded: (files: ReadonlyArray<File>) => M;
  readonly onRejected: (message: string) => M;
  readonly onRemoved: (key: number) => M;
  readonly input: View.Input<M, R>;
  /** What the bottom row holds right of the attach button. */
  readonly footer: ReadonlyArray<View.Input<M, R>>;
}

/**
 * The card a message is written in. Files come in through its button, a drop anywhere on it, or a paste.
 *
 * ```
 * div card
 * ├─ AttachmentTray (while files are attached)
 * ├─ input
 * └─ div composer-footer
 *    ├─ button  attach files
 *    └─ footer
 * ```
 */
export const PromptCard = <M, R>(h: Html.H<M>, options: PromptCardOptions<M, R>) =>
  FileDrop(h, {
    key: "card",
    props: {
      multiple: true,
      maxSize: ByteSize.bytes(MAX_ATTACHMENT_BYTES),
      disabled: options.disabled,
    },
    onEmit: {
      Picked: ({ files }) => options.onAdded(files),
      Rejected: ({ files }) => options.onRejected(tooLargeMessage(files)),
    },
    view: (drop) =>
      drop
        .root(h.div)
        .id(options.id)
        .class(composerCardClass)
        .on(
          "paste",
          (paste) => {
            const files = options.disabled ? [] : pastedFiles(paste);
            if (files.length === 0) return undefined;
            const tooLarge = files.filter(({ size }) => size > MAX_ATTACHMENT_BYTES);
            return tooLarge.length > 0 ? options.onRejected(tooLargeMessage(tooLarge)) : options.onAdded(files);
          },
          { preventDefault: true },
        )
        .children(
          options.attachments.length > 0 && AttachmentTray(h, options),
          options.input,
          h.div.class(composerFooterClass).children(
            withTip(h, {
              key: "attach",
              label: "ファイルを添付",
              side: "top",
              trigger: drop
                .trigger(h.button)
                .attr("aria-label", "ファイルを添付")
                .class(roundFilledButtonClass)
                .children(PlusIcon(h)),
            }),
            ...options.footer,
          ),
        ),
  });

/** `ul`: the files the message will carry, each with a button that takes it out. */
const AttachmentTray = <M>(
  h: Html.H<M>,
  { attachments, disabled, onRemoved }: Pick<PromptCardOptions<M, never>, "attachments" | "disabled" | "onRemoved">,
) =>
  h.ul
    .attr("aria-label", "添付ファイル")
    .class("flex flex-wrap items-end gap-2 px-3 pt-3")
    .children(
      attachments.map(({ key, name, attachment }) =>
        h.li
          .key(String(key))
          .class("relative group/attachment max-w-full")
          .children(
            attachment === null ? UploadingFile(h, name) : AttachmentView(h, attachment, "draft"),
            Button(h, { props: { disabled }, onPress: onRemoved(key) })
              .attr("aria-label", `${name} を外す`)
              .class(removeAttachmentClass)
              .children(CloseIcon(h, { size: 12 })),
          ),
      ),
    );

const UploadingFile = <M>(h: Html.H<M>, name: string) =>
  h.span
    .attr("aria-busy", "true")
    .class("block motion-safe:animate-pulse")
    .children(FileChip(h, name, h.span.class("sr-only").children("アップロード中")));

export const attachmentsLayer = Layer.mergeAll(UploadAttachment.layer, AttachmentUrl.layer);
