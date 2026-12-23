import { Schema } from "effect";
import type { Html } from "effect/ui/html";

/** The keys that send a message. Whichever it is, the other Enters break the line. */
export const SendKey = Schema.Literals(["mod-enter", "enter"]);
export type SendKey = typeof SendKey.Type;

export const defaultSendKey: SendKey = "mod-enter";

/** How to send and how to break the line, for a prompt's placeholder. */
export const sendKeyHint = (sendKey: SendKey): string =>
  sendKey === "enter" ? "Enter で送信、Shift+Enter で改行" : "Cmd/Ctrl+Enter で送信、Enter で改行";

/** Whether a key pressed in a prompt sends it. An Enter that ends an IME composition never does. */
export const sendsMessage = (
  sendKey: SendKey,
  { key, shift, meta, ctrl, composing }: Pick<Html.KeyPayload, "key" | "shift" | "meta" | "ctrl" | "composing">,
): boolean => key === "Enter" && !shift && !composing && (sendKey === "enter" || meta || ctrl);
