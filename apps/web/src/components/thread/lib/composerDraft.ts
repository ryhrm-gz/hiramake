import { formatQuote, type MessageInput } from "@hiramake/protocol";
import { ComposerAction, type ComposerDraft } from "@hiramake/protocol/window";
import type { Stream } from "effect";
import type { PassageComment } from "../../../services/PassageComments";
import { windowActions } from "../../app/lib/windowParts";

/** What the user does in a tab's composer, for as long as the tab is open: an upload may end while another is shown. */
export const composerActions = (id: string): Stream.Stream<ComposerAction> =>
  windowActions("Composer", id, ComposerAction);

export const emptyDraft: ComposerDraft = { text: "", edit: 0, quotes: [], submits: 0, attachments: [] };

export const isEmptyDraft = ({ text, attachments }: ComposerDraft): boolean =>
  text.trim() === "" && attachments.length === 0;

/** The draft once its message is sent. A comment that was added in the meantime stays. */
export const clearDraft = (draft: ComposerDraft, sent: string): ComposerDraft => {
  const text = draft.text.trim();
  const rest = text.startsWith(sent) ? text.slice(sent.length).trim() : "";
  return {
    ...emptyDraft,
    text: rest,
    edit: draft.edit,
    quotes: rest === "" ? [] : draft.quotes,
    submits: draft.submits,
  };
};

/** The draft with a comment on `passage`, if there is one, after what is written, and to be sent at once if `send`. */
export const addComment = (draft: ComposerDraft, { passage, comment, send }: PassageComment): ComposerDraft => {
  const quote = passage === "" ? null : formatQuote(passage);
  return {
    ...draft,
    text: [draft.text.trimEnd(), quote, comment.trim()].filter((part) => part !== null && part !== "").join("\n\n"),
    quotes: quote === null ? draft.quotes : [...draft.quotes, quote],
    submits: draft.submits + (send ? 1 : 0),
  };
};

/** The draft after what the user did in the composer. An upload that ends after its file was removed changes nothing. */
export const editDraft = (draft: ComposerDraft, action: ComposerAction): ComposerDraft => {
  const { attachments } = draft;
  switch (action._tag) {
    case "Edited":
      return { ...draft, text: action.text, edit: action.edit };
    case "AddedFile":
      return { ...draft, attachments: [...attachments, { key: action.key, name: action.name, attachment: null }] };
    case "UploadedFile": {
      const { key, attachment } = action;
      return { ...draft, attachments: attachments.map((file) => (file.key === key ? { ...file, attachment } : file)) };
    }
    case "FailedUpload":
    case "RemovedFile":
      return { ...draft, attachments: attachments.filter(({ key }) => key !== action.key) };
    default:
      return draft;
  }
};

/** The message to send, or null while there is nothing to send or a file is still on its way. */
export const messageToSend = (draft: ComposerDraft): MessageInput | null => {
  const text = draft.text.trim();
  const attachmentIds = draft.attachments.flatMap(({ attachment }) => (attachment === null ? [] : [attachment.id]));
  if (attachmentIds.length < draft.attachments.length || (text === "" && attachmentIds.length === 0)) return null;
  return attachmentIds.length === 0 ? { text } : { text, attachmentIds };
};
