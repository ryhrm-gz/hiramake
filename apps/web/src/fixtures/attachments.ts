/**
 * Files attached to a message, and a fake Layer that shows a drawn picture for each image.
 */
import type { Attachment } from "@hiramake/protocol";
import { Effect } from "effect";
import { AttachmentUrl } from "../services/Attachments";

export const sampleImage: Attachment = { id: "att-image", name: "サイドバー.png", mimeType: "image/png", size: 48_213 };
export const sampleLog: Attachment = {
  id: "att-log",
  name: "server-2026-12-16.log",
  mimeType: "text/plain",
  size: 2_048,
};

const picture = `data:image/svg+xml,${encodeURIComponent(
  '<svg xmlns="http://www.w3.org/2000/svg" width="320" height="200" viewBox="0 0 320 200"><rect width="320" height="200" fill="#205ea6"/><rect width="90" height="200" fill="#1c1b1a"/><rect x="110" y="20" width="190" height="14" rx="7" fill="#fffcf0"/><rect x="110" y="48" width="140" height="10" rx="5" fill="#92bfdb"/></svg>',
)}`;

export const attachmentsLayer = AttachmentUrl.toLayer(() => Effect.succeed(picture));
