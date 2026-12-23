import type { PromptCaret } from "./promptTrigger";
import { splitPath } from "../../files/lib/fileTree";

/** A file, folder or skill the message names: `text` is what the agent reads, such as `@src/a.ts` or `/review`. */
export interface PromptMention {
  readonly _tag: "Mention";
  readonly kind: "file" | "directory" | "skill";
  readonly text: string;
}

/** A message as the text box shows it: plain text, and the mentions it draws as chips. */
export type PromptPart = { readonly _tag: "Text"; readonly text: string } | PromptMention;

// The forms the server reads, as whole words (`parseFileMentions` in `@hiramake/protocol`).
const FILE_MENTION = /(?<=^|\s)@(?:"[^"\n]+"|[^\s"]+)(?=\s|$)/g;
// Agents run a skill only at the start of the message. A second slash makes it a path.
const SKILL_MENTION = /^(\s*)(\/[^\s/／]+)(?=\s|$)/;
// `@effect/ui` or `@layer` is more likely a package or code than a file, so a path needs an extension or a last slash.
const PATH_LIKE = /(?:\.\w+|\/)$/;

const textPart = (text: string): PromptPart => ({ _tag: "Text", text });

/** The path in a file mention, without its `@` and quotes. */
const mentionedPath = (text: string): string => text.replace(/^@"?|"$/g, "");

/** A chip's short name, and the whole path or skill name behind it. */
export const mentionLabel = ({ kind, text }: PromptMention): { readonly name: string; readonly title: string } => {
  if (kind === "skill") return { name: text.slice(1), title: text };
  const title = mentionedPath(text);
  return { name: splitPath(title.replace(/\/$/, "")).name, title };
};

/** Splits `value` into text and mentions. A file that doesn't look like a path is one only when in `picked`. */
export const parsePrompt = (value: string, picked: ReadonlySet<string>): ReadonlyArray<PromptPart> => {
  const mentions: Array<{ readonly start: number; readonly mention: PromptMention }> = [];
  const skill = SKILL_MENTION.exec(value);
  if (skill !== null) {
    mentions.push({ start: skill[1]!.length, mention: { _tag: "Mention", kind: "skill", text: skill[2]! } });
  }
  for (const match of value.matchAll(FILE_MENTION)) {
    const text = match[0];
    const path = mentionedPath(text);
    if (!picked.has(text) && !PATH_LIKE.test(path)) continue;
    const kind = path.endsWith("/") ? "directory" : "file";
    mentions.push({ start: match.index, mention: { _tag: "Mention", kind, text } });
  }
  const parts: Array<PromptPart> = [];
  let end = 0;
  for (const { start, mention } of mentions) {
    parts.push(textPart(value.slice(end, start)), mention);
    end = start + mention.text.length;
  }
  return tidyParts([...parts, textPart(value.slice(end))]);
};

/** Joins neighboring text, drops empty text, and turns a skill that no longer starts the message back into text. */
export const tidyParts = (parts: ReadonlyArray<PromptPart>): ReadonlyArray<PromptPart> => {
  const tidy: Array<PromptPart> = [];
  let blank = true;
  for (const part of parts) {
    if (part.text === "") continue;
    const next: PromptPart = part._tag === "Mention" && part.kind === "skill" && !blank ? textPart(part.text) : part;
    const last = tidy.at(-1);
    if (next._tag === "Text" && last?._tag === "Text") tidy[tidy.length - 1] = textPart(last.text + next.text);
    else tidy.push(next);
    blank &&= next._tag === "Text" && next.text.trim() === "";
  }
  return tidy;
};

/** Where each part starts in the message, and the message. */
const layOut = (
  parts: ReadonlyArray<PromptPart>,
): { readonly starts: ReadonlyArray<number>; readonly value: string } => {
  const starts: Array<number> = [];
  let value = "";
  parts.forEach((part, index) => {
    const touchesMention = part._tag === "Mention" || parts[index - 1]?._tag === "Mention";
    if (value !== "" && touchesMention && !/\s$/.test(value) && !/^\s/.test(part.text)) value += " ";
    starts.push(value.length);
    value += part.text;
  });
  return { starts, value };
};

/** The message the agent gets. It puts a space around a mention that touches text, which would hide it otherwise. */
export const formatPrompt = (parts: ReadonlyArray<PromptPart>): string => layOut(parts).value;

/** The caret after `before`, the parts that precede it. */
export const caretAfter = (before: ReadonlyArray<PromptPart>): PromptCaret => {
  const { starts, value } = layOut(before);
  const ends = before.flatMap((part, index) => (part._tag === "Mention" ? [starts[index]! + part.text.length] : []));
  return { at: value.length, typedFrom: ends.at(-1) ?? 0 };
};

/** The part a caret is in and how far, or null for one after the last part. A mention holds it at neither side but its start. */
export const locateCaret = (
  parts: ReadonlyArray<PromptPart>,
  at: number,
): { readonly index: number; readonly offset: number } | null => {
  const { starts } = layOut(parts);
  for (const [index, part] of parts.entries()) {
    const offset = Math.max(0, at - starts[index]!);
    if (part._tag === "Text" ? offset <= part.text.length : offset === 0) return { index, offset };
  }
  return null;
};
