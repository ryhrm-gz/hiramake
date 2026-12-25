const BLOCK_BYTES = 64 * 1024;
/** How far the start of a tail may move to a place where drawing starts anew. */
const MAX_START_SEARCH = 64 * 1024;
/** Colors and styles kept since the last reset. A program that never resets them sets the same ones over and over. */
const MAX_STYLES = 64;

/** The sequences that change how a screen takes what comes after them. */
const SEQUENCE = /\x1b(?:\[(\??)([\d;]*)([ !]?)([hlrqp])|([=>c])|(\([0-9A-Za-z]))/g;
/** Those for colors and styles, and those that reset the terminal. Output has far more of them than of the others. */
const STYLE = /\x1b(?:\[([\d;:]*)m|c|\[!p)/g;
/** One that the next bytes go on with. */
const UNFINISHED = /\x1b(?:\(|\[[ -?]*)?$/;
const MAX_UNFINISHED = 64;
const LINE_START = /\n/g;
const CURSOR_PLACED = /\x1b\[[\d;]*[Hf]/g;
/** The rest of a sequence and of a character, for a start in the middle of one. */
const REST_OF_SEQUENCE = /^[ -?]*[@-~]/;
const REST_OF_CHARACTER = /^[\x80-\xbf]+/;

/** Which modes take the place of each other, by the number that a program gives them. */
const MODES: Readonly<Record<string, string>> = {
  "?1": "cursorKeys",
  "?6": "origin",
  "?7": "wrap",
  "?9": "mouse",
  "?12": "cursorBlink",
  "?25": "cursor",
  "?45": "reverseWrap",
  "?66": "keypad",
  "?1000": "mouse",
  "?1002": "mouse",
  "?1003": "mouse",
  "?1004": "focus",
  "?1006": "mouseEncoding",
  "?1016": "mouseEncoding",
  "?2004": "paste",
  "4": "insert",
};
const ALTERNATE_SCREEN = new Set(["?47", "?1047", "?1049"]);

const DEFAULT_MODES: ReadonlyArray<readonly [string, string]> = [
  ["cursorKeys", "\x1b[?1l"],
  ["wrap", "\x1b[?7h"],
  ["cursor", "\x1b[?25h"],
  ["reverseWrap", "\x1b[?45l"],
  ["keypad", "\x1b>"],
  ["mouse", "\x1b[?1000l"],
  ["mouseEncoding", "\x1b[?1006l"],
  ["focus", "\x1b[?1004l"],
  ["paste", "\x1b[?2004l"],
  ["insert", "\x1b[4l"],
  ["charset", "\x1b(B"],
];
const ALL_LINES = "\x1b[r";

/** What a terminal's output has set on the screen that shows it. Reads latin1, so a character is a byte. */
class ScreenState {
  #modes = new Map(DEFAULT_MODES);
  #origin = "\x1b[?6l";
  alternate = false;
  /** The lines that scroll, of the screen shown and of the other one. */
  #lines = ALL_LINES;
  #otherLines = ALL_LINES;
  #styles: Array<string> = [];
  /** The start of a sequence that the output so far ends in. */
  unfinished = "";

  clone(): ScreenState {
    const copy = new ScreenState();
    copy.#modes = new Map(this.#modes);
    copy.#origin = this.#origin;
    copy.alternate = this.alternate;
    copy.#lines = this.#lines;
    copy.#otherLines = this.#otherLines;
    copy.#styles = [...this.#styles];
    copy.unfinished = this.unfinished;
    return copy;
  }

  read(output: string): void {
    const text = this.unfinished + output;
    this.unfinished = "";
    if (!text.includes("\x1b")) return;
    for (const [sequence, prefix, params, middle, final, single, charset] of text.matchAll(SEQUENCE)) {
      if (final === "h" || final === "l") {
        for (const mode of params!.split(";")) this.#mode(prefix! + mode, final);
      } else if (final === "r") {
        if (prefix === "") this.#lines = sequence;
      } else if (final === "q") {
        if (middle === " ") this.#modes.set("cursorShape", sequence);
      } else if (final === "p") {
        if (middle === "!") this.#reset(false);
      } else if (single === "c") this.#reset(true);
      else if (single !== undefined) this.#modes.set("keypad", sequence);
      else if (charset !== undefined) this.#modes.set("charset", sequence);
    }
    this.#readStyles(text);
    this.unfinished = UNFINISHED.exec(text.slice(-MAX_UNFINISHED))?.[0] ?? "";
  }

  #readStyles(text: string): void {
    // None from before a reset is left.
    STYLE.lastIndex = Math.max(0, text.lastIndexOf("\x1b[0m"), text.lastIndexOf("\x1b[m"));
    for (let match = STYLE.exec(text); match !== null; match = STYLE.exec(text)) {
      const [sequence, params] = match;
      if (params === undefined || params === "" || params === "0") this.#styles = [];
      else {
        if (params.startsWith("0;")) this.#styles = [];
        if (this.#styles.length === MAX_STYLES) this.#styles.splice(0, MAX_STYLES / 2);
        this.#styles.push(sequence);
      }
    }
  }

  #mode(mode: string, final: "h" | "l"): void {
    if (ALTERNATE_SCREEN.has(mode)) this.#show(final === "h");
    else if (mode === "?6") this.#origin = `\x1b[?6${final}`;
    else if (MODES[mode] !== undefined) this.#modes.set(MODES[mode], `\x1b[${mode}${final}`);
  }

  #show(alternate: boolean): void {
    if (alternate === this.alternate) return;
    this.alternate = alternate;
    // The alternate screen is a new one each time.
    [this.#lines, this.#otherLines] = alternate ? [ALL_LINES, this.#lines] : [this.#otherLines, ALL_LINES];
  }

  #reset(whole: boolean): void {
    const { mouse, mouseEncoding } = Object.fromEntries(this.#modes);
    this.#modes = new Map(DEFAULT_MODES);
    this.#origin = "\x1b[?6l";
    this.#lines = ALL_LINES;
    if (whole) {
      this.alternate = false;
      this.#otherLines = ALL_LINES;
    } else this.#modes.set("mouse", mouse!).set("mouseEncoding", mouseEncoding!);
  }

  /** Brings a screen to this state, whatever was cut off in it and whatever it was in. */
  restore(): string {
    return [
      // Ends a sequence that was cut off, and an update that would hold back what is drawn.
      "\x18\x1b[?2026l",
      this.alternate ? "\x1b[?1049h" : "\x1b[?1049l",
      // These two also put the cursor at the top.
      this.#origin,
      this.#lines,
      "\x1b[0m",
      // What the alternate screen shows may still hold; it is the program's to draw over.
      this.alternate ? "" : "\x1b[J",
      ...this.#modes.values(),
      ...this.#styles,
    ].join("");
  }
}

/** The end of a terminal's output, and what the output before it has set on the screen. */
export class TerminalHistory {
  readonly #maxBytes: number;
  readonly #blocks: Array<Uint8Array> = [];
  /** Where in the output the first block starts, and what was set by then. */
  #start = 0;
  readonly #before = new ScreenState();
  /** How much output there was. */
  end = 0;

  constructor(maxBytes: number) {
    this.#maxBytes = maxBytes;
  }

  append(data: Uint8Array): void {
    for (let from = 0; from < data.byteLength;) {
      const used = (this.end - this.#start) % BLOCK_BYTES;
      if (used === 0) this.#blocks.push(new Uint8Array(BLOCK_BYTES));
      const part = data.subarray(from, from + BLOCK_BYTES - used);
      this.#blocks.at(-1)!.set(part, used);
      from += part.byteLength;
      this.end += part.byteLength;
    }
    while (this.end - this.#start - BLOCK_BYTES >= this.#maxBytes) {
      this.#before.read(latin1(this.#blocks.shift()!));
      this.#start += BLOCK_BYTES;
    }
  }

  /** The output from there on, unless it no longer has all of it. */
  since(offset: number): Uint8Array | undefined {
    return offset < this.#start ? undefined : this.#slice(offset);
  }

  /** The end of the output, for a screen in any state: what was set before it comes first. */
  tail(maxBytes: number): Uint8Array {
    const kept = this.#slice(this.#start);
    const from = Math.max(0, kept.byteLength - maxBytes);
    if (this.#start + from === 0) return kept;
    const text = latin1(kept);
    const state = this.#before.clone();
    state.read(text.slice(0, from));
    const start = from + startOfDrawing(text.slice(from, from + MAX_START_SEARCH), state);
    state.read(text.slice(from, start));
    return Buffer.concat([Buffer.from(state.restore(), "latin1"), kept.subarray(start)]);
  }

  #slice(offset: number): Uint8Array {
    const out = new Uint8Array(this.end - offset);
    let at = this.#start;
    for (const block of this.#blocks) {
      const part = block.subarray(Math.max(0, offset - at), Math.min(BLOCK_BYTES, this.end - at));
      if (at + BLOCK_BYTES > offset) out.set(part, Math.max(0, at - offset));
      at += BLOCK_BYTES;
    }
    return out;
  }
}

const latin1 = (bytes: Uint8Array): string =>
  Buffer.from(bytes.buffer, bytes.byteOffset, bytes.byteLength).toString("latin1");

/** Where a line starts, or on the alternate screen, where the cursor is placed. Never within a sequence or a character. */
const startOfDrawing = (text: string, state: ScreenState): number => {
  const rest = state.unfinished === "" ? 0 : (REST_OF_SEQUENCE.exec(text)?.[0].length ?? 0);
  const place = state.alternate ? CURSOR_PLACED : LINE_START;
  place.lastIndex = rest;
  const found = place.exec(text);
  if (found !== null) return state.alternate ? found.index : found.index + 1;
  return rest + (REST_OF_CHARACTER.exec(text.slice(rest))?.[0].length ?? 0);
};
