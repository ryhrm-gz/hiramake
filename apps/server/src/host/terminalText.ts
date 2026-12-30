import { type IBuffer, Terminal } from "@xterm/headless";

/** As many as the page keeps of a terminal. */
const MAX_LINES = 5_000;

/** The end of what a terminal shows, as text. */
export interface TerminalText {
  readonly text: string;
  /** There are more lines above it. */
  readonly hasEarlier: boolean;
}

/**
 * The last lines of what a terminal of that size shows after `output`. Escape sequences can't only be left out: a
 * progress bar writes the same line over and over. Of a program that takes the whole screen, it is the screen as it is
 * now.
 */
export const terminalText = async (
  output: Uint8Array,
  size: { readonly cols: number; readonly rows: number },
  lines: number,
): Promise<TerminalText> => {
  const term = new Terminal({ ...size, scrollback: MAX_LINES, allowProposedApi: true });
  try {
    await new Promise<void>((resolve) => term.write(output, resolve));
    const shown = linesOf(term.buffer.active);
    return { text: shown.slice(-lines).join("\n"), hasEarlier: shown.length > lines };
  } finally {
    term.dispose();
  }
};

/** The lines as they were written, however the terminal wraps them, without the blank ones around them. */
const linesOf = (buffer: IBuffer): ReadonlyArray<string> => {
  const lines: Array<string> = [];
  for (let y = 0; y < buffer.length; y++) {
    const row = buffer.getLine(y)!;
    // A row that goes on in the next one may end in a space that belongs there.
    const text = row.translateToString(buffer.getLine(y + 1)?.isWrapped !== true);
    if (row.isWrapped && lines.length > 0) lines[lines.length - 1] += text;
    else lines.push(text);
  }
  const trimmed = lines.map((line) => line.trimEnd());
  return trimmed.slice(
    Math.max(
      0,
      trimmed.findIndex((line) => line !== ""),
    ),
    trimmed.findLastIndex((line) => line !== "") + 1,
  );
};
