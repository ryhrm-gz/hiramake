import { Schema } from "effect";
import { Attachment, MAX_ATTACHMENT_BYTES, type MessageInput } from "@hiramake/protocol";

/** A file added to a message that is being written. */
export const DraftAttachment = Schema.Struct({
  key: Schema.Int,
  name: Schema.String,
  /** The server's copy, or null while the file is on its way there. */
  attachment: Schema.NullOr(Attachment),
});
export type DraftAttachment = typeof DraftAttachment.Type;

export const DraftAttachments = Schema.Struct({
  items: Schema.Array(DraftAttachment),
  /** Never reused, so an upload that ends after its file was removed finds nothing. */
  nextKey: Schema.Int,
});
export type DraftAttachments = typeof DraftAttachments.Type;

export const noAttachments: DraftAttachments = { items: [], nextKey: 0 };

/** `draft` with `files` in it, and the key each one got. */
export const addFiles = (
  draft: DraftAttachments,
  files: ReadonlyArray<File>,
): {
  readonly attachments: DraftAttachments;
  readonly added: ReadonlyArray<{ readonly key: number; readonly file: File }>;
} => {
  const added = files.map((file, index) => ({ key: draft.nextKey + index, file }));
  return {
    added,
    attachments: {
      items: [...draft.items, ...added.map(({ key, file }) => ({ key, name: file.name, attachment: null }))],
      nextKey: draft.nextKey + files.length,
    },
  };
};

export const setUploaded = (draft: DraftAttachments, key: number, attachment: Attachment): DraftAttachments => ({
  ...draft,
  items: draft.items.map((item) => (item.key === key ? { ...item, attachment } : item)),
});

export const removeItem = (draft: DraftAttachments, key: number): DraftAttachments => ({
  ...draft,
  items: draft.items.filter((item) => item.key !== key),
});

export const clearItems = (draft: DraftAttachments): DraftAttachments => ({ ...draft, items: [] });

/** The message to send, or null while there is nothing to send or a file is still on its way. */
export const messageToSend = (draft: string, { items }: DraftAttachments): MessageInput | null => {
  const text = draft.trim();
  const attachmentIds = items.flatMap(({ attachment }) => (attachment === null ? [] : [attachment.id]));
  if (attachmentIds.length < items.length || (text === "" && items.length === 0)) return null;
  return attachmentIds.length === 0 ? { text } : { text, attachmentIds };
};

export const tooLargeMessage = (files: ReadonlyArray<File>): string =>
  `${MAX_ATTACHMENT_BYTES / 1024 / 1024}MB を超えるファイルは添付できません: ${files.map(({ name }) => name).join("、")}`;

/**
 * The files a paste adds, none when its text is what the user wants: an app that copies a table or a
 * paragraph also offers a picture of it. A copied file comes with its name as text.
 */
export const pastedFiles = ({
  text,
  files,
}: {
  readonly text: string;
  readonly files: ReadonlyArray<File>;
}): ReadonlyArray<File> => {
  const names = text.split(/\r?\n|\r/).filter((line) => line !== "");
  return names.every((line) => files.some(({ name }) => name === line)) ? files : [];
};
