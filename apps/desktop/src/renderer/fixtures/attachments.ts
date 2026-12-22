/**
 * Files attached to a message, and fake Layers that upload them and show a drawn picture for each image.
 */
import type { Attachment } from "@hiramake/protocol";
import { Effect, Layer } from "effect";
import { AttachmentUrl, UploadAttachment } from "../services/Attachments";
import { CommandError } from "../services/Commands";

export const sampleImage: Attachment = { id: "att-image", name: "サイドバー.png", mimeType: "image/png", size: 48_213 };
export const sampleLog: Attachment = {
  id: "att-log",
  name: "server-2026-12-16.log",
  mimeType: "text/plain",
  size: 2_048,
};

/** The files a user would pick to get `sampleImage` and `sampleLog`. */
export const sampleAttachedFiles = (): ReadonlyArray<File> =>
  [sampleImage, sampleLog].map(({ name, mimeType }) => new File(["sample"], name, { type: mimeType }));

const picture = `data:image/svg+xml,${encodeURIComponent(
  '<svg xmlns="http://www.w3.org/2000/svg" width="320" height="200" viewBox="0 0 320 200"><rect width="320" height="200" fill="#205ea6"/><rect width="90" height="200" fill="#1c1b1a"/><rect x="110" y="20" width="190" height="14" rx="7" fill="#fffcf0"/><rect x="110" y="48" width="140" height="10" rx="5" fill="#92bfdb"/></svg>',
)}`;

const attachmentUrlLayer = AttachmentUrl.toLayer(() => Effect.succeed(picture));

export const attachmentsLayer = Layer.mergeAll(
  UploadAttachment.toLayer(({ file }) =>
    Effect.succeed({ id: `att-${file.name}`, name: file.name, mimeType: file.type, size: file.size }),
  ),
  attachmentUrlLayer,
);

/** Uploads never finish. */
export const attachmentsPendingLayer = Layer.mergeAll(
  UploadAttachment.toLayer(() => Effect.never),
  attachmentUrlLayer,
);

/** Uploads fail with `message`. */
export const attachmentsFailingLayer = (message: string) =>
  Layer.mergeAll(
    UploadAttachment.toLayer(() => Effect.fail(new CommandError({ message }))),
    attachmentUrlLayer,
  );
