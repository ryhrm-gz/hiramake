import { Schema } from "effect";
import type { Markdown } from "effect/ui/html";

/** How long a word takes to come in, as the `duration-400` of `arrivingClass`. */
const FADE = 400;
/** The words of a piece come in one after another, by the characters before them. */
const PER_CHARACTER = 14;
const LONGEST_SPREAD = 240;
/** The most that a character comes in after it was there. */
const LONGEST_LAG = 400;

/** How long after its last piece all of a text has come in. */
export const ARRIVED_AFTER = LONGEST_LAG + FADE;

const Piece = Schema.Struct({ length: Schema.Int, at: Schema.Number });
type Piece = typeof Piece.Type;

/** How the end of a text comes in that is still being written. Its pieces come unevenly, and each is several words. */
export const ArrivingText = Schema.Struct({
  /** The pieces before the last one that may still be on their way in. */
  earlier: Schema.Array(Piece),
  last: Piece,
  /** How long after it was there the last piece begins to come in: once the one before has begun to with all its words. */
  wait: Schema.Number,
  /** How long it then takes until the last of its words begins to. */
  spread: Schema.Number,
});
export type ArrivingText = typeof ArrivingText.Type;

/** `before`, with another piece. */
export const arrive = (before: ArrivingText | null, piece: Piece): ArrivingText => {
  const free = before === null ? piece.at : before.last.at + before.wait + before.spread;
  const wait = Math.min(LONGEST_LAG, Math.max(0, free - piece.at));
  const pieces = before === null ? [] : [...before.earlier, before.last];
  return {
    earlier: pieces.filter(({ at }) => at > piece.at - ARRIVED_AFTER),
    last: piece,
    wait,
    spread: Math.min(piece.length * PER_CHARACTER, LONGEST_SPREAD, LONGEST_LAG - wait),
  };
};

export interface ArrivingWord {
  /** Where it begins in the text, which it goes by as the text grows. */
  readonly offset: number;
  readonly text: string;
  /** How many ms it waits; null for one of an earlier piece, which is on its way already. */
  readonly delay: number | null;
}

/** What the nodes of a document are to do while its text comes in. */
export interface Arrival {
  /** How many ms what begins with the node waits; null for one that was there before the last piece. */
  readonly delayOf: (node: object) => number | null;
  /** The part of the node's text that is there, and the words after it that are on their way in. */
  readonly partsOf: (node: { readonly value: string }) => {
    readonly there: string;
    readonly words: ReadonlyArray<ArrivingWord>;
  };
}

const segmenter = new Intl.Segmenter(undefined, { granularity: "word" });

/**
 * Finds the pieces in the document from its end, by how long they are. That is in Markdown, so the marks in it count
 * some characters of an earlier piece in, which only matters where one of those is drawn anew.
 */
export const arrivalOf = (document: Markdown.Document, { earlier, last, wait, spread }: ArrivingText): Arrival => {
  const { offsets, length } = offsetsOf(document);
  const lastFrom = length - last.length;
  const from = earlier.reduce((left, piece) => left - piece.length, lastFrom);
  const delayAt = (offset: number) =>
    offset < lastFrom || last.length === 0 ? null : Math.round(wait + (spread * (offset - lastFrom)) / last.length);
  return {
    delayOf: (node) => delayAt(offsets.get(node) ?? 0),
    partsOf: (node) => {
      const start = offsets.get(node) ?? 0;
      const there = Math.min(node.value.length, Math.max(0, from - start));
      return {
        there: node.value.slice(0, there),
        words: Array.from(segmenter.segment(node.value.slice(there)), ({ segment, index }) => {
          const offset = start + there + index;
          return { offset, text: segment, delay: delayAt(offset) };
        }),
      };
    },
  };
};

/** Where the text of each node begins in that of the whole document, and how long that is. */
const offsetsOf = (document: Markdown.Document) => {
  const offsets = new Map<object, number>();
  let length = 0;
  const inlines = (nodes: ReadonlyArray<Markdown.Inline>): void => {
    for (const node of nodes) {
      offsets.set(node, length);
      if (node._tag === "Text" || node._tag === "InlineCode") length += node.value.length;
      else if (node._tag === "Image") length += node.alt.length;
      else if (node._tag !== "HardBreak") inlines(node.content);
    }
  };
  const blocks = (nodes: ReadonlyArray<Markdown.Block | Markdown.ListItem>): void => {
    for (const node of nodes) {
      offsets.set(node, length);
      switch (node._tag) {
        case "Heading":
        case "Paragraph":
          inlines(node.content);
          break;
        case "CodeBlock":
          length += node.value.length;
          break;
        case "List":
          blocks(node.items);
          break;
        case "ListItem":
        case "Blockquote":
          blocks(node.blocks);
          break;
        case "Table":
          for (const row of [node.headerRow, ...node.bodyRows]) for (const cell of row.cells) inlines(cell.content);
          break;
      }
    }
  };
  blocks(document.blocks);
  return { offsets, length };
};
