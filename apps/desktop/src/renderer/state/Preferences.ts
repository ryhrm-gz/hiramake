import { Schema } from "effect";
import type { Html } from "effect/ui/html";

/** The color scheme the app is drawn in; `system` follows the OS. */
export const Theme = Schema.Literals(["system", "light", "dark"]);
export type Theme = typeof Theme.Type;

/** The keys that send a message. Whichever it is, the other Enters break the line. */
export const SendKey = Schema.Literals(["mod-enter", "enter"]);
export type SendKey = typeof SendKey.Type;

/** Settings of this app rather than the server: they apply before it connects, and stay on this computer. */
export const Preferences = Schema.Struct({
  theme: Theme,
  sendKey: SendKey,
});
export type Preferences = typeof Preferences.Type;

export const defaultPreferences: Preferences = { theme: "system", sendKey: "mod-enter" };

export const themeOptions: ReadonlyArray<{ readonly value: Theme; readonly label: string }> = [
  { value: "system", label: "システム" },
  { value: "light", label: "ライト" },
  { value: "dark", label: "ダーク" },
];

export const sendKeyOptions: ReadonlyArray<{ readonly value: SendKey; readonly label: string }> = [
  { value: "mod-enter", label: "Cmd/Ctrl+Enter" },
  { value: "enter", label: "Enter" },
];

/** How to send and how to break the line, for a prompt's placeholder. */
export const sendKeyHint = (sendKey: SendKey): string =>
  sendKey === "enter" ? "Enter で送信、Shift+Enter で改行" : "Cmd/Ctrl+Enter で送信、Enter で改行";

/** Whether a key pressed in a prompt sends it. An Enter that ends an IME composition never does. */
export const sendsMessage = (
  sendKey: SendKey,
  { key, shift, meta, ctrl, composing }: Pick<Html.KeyPayload, "key" | "shift" | "meta" | "ctrl" | "composing">,
): boolean => key === "Enter" && !shift && !composing && (sendKey === "enter" || meta || ctrl);
