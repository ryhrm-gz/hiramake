import type { ToolOutput } from "@hiramake/protocol";

/** The most of an output that goes with its event, to every client and each time the thread is opened. */
export const MAX_PREVIEW_CHARS = 8 * 1024;
/** The most of an output that is kept at all. */
export const MAX_KEPT_CHARS = 1024 * 1024;

/** How much of the start of `text` to take: `chars`, or less to end at the end of a line or of a character. */
const headLength = (text: string, chars: number): number => {
  const line = text.lastIndexOf("\n", chars - 1) + 1;
  if (line > chars / 2) return line;
  return isHighSurrogate(text, chars - 1) ? chars - 1 : chars;
};

/** Where the end of `text` to take begins: `chars` from the end, or later to begin with a line or a character. */
const tailStart = (text: string, chars: number): number => {
  const start = text.length - chars;
  const line = text.indexOf("\n", start - 1) + 1;
  if (line > 0 && line < start + chars / 2) return line;
  return isHighSurrogate(text, start - 1) ? start + 1 : start;
};

const isHighSurrogate = (text: string, index: number): boolean => {
  const code = text.charCodeAt(index);
  return code >= 0xd800 && code <= 0xdbff;
};

/** `text`, or its start and end when it is longer than `maxChars`: what matters is at either end more often than not. */
export const cutOutput = (text: string, maxChars: number): ToolOutput => {
  if (text.length <= maxChars) return { output: text };
  const head = headLength(text, maxChars / 2);
  const tail = tailStart(text, maxChars / 2);
  return { output: text.slice(0, head), cut: { tail: text.slice(tail), omittedChars: tail - head } };
};
