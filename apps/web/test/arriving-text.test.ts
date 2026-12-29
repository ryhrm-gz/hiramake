import { expect, test } from "bun:test";
import { MarkdownParser } from "effect/ui/html";
import { arrivalOf, arrive, type ArrivingText } from "../src/components/thread/lib/arrivingText";

const arriveAll = (...pieces: ReadonlyArray<readonly [length: number, at: number]>): ArrivingText =>
  pieces.reduce<ArrivingText | null>((before, [length, at]) => arrive(before, { length, at }), null)!;

/** What is there of each text in `markdown`, and the words after it with how long each waits. */
const partsIn = (markdown: string, arriving: ArrivingText) => {
  const { document } = MarkdownParser.parseMarkdownLenient(markdown, { islands: {}, inlineIslands: {} });
  const arrival = arrivalOf(document, arriving);
  return document.blocks.flatMap((block) =>
    block._tag === "Paragraph"
      ? block.content.flatMap((node) => (node._tag === "Text" ? [arrival.partsOf(node)] : []))
      : block._tag === "CodeBlock"
        ? [arrival.partsOf(block)]
        : [],
  );
};

test("a piece begins once the one before it has begun with all its words, and never lags far behind", () => {
  expect(arriveAll([10, 1000])).toMatchObject({ wait: 0, spread: 140 });
  // The one before is done with its words 140 ms after it came.
  expect(arriveAll([10, 1000], [10, 1050])).toMatchObject({ wait: 90, spread: 140 });
  expect(arriveAll([10, 1000], [10, 1500])).toMatchObject({ wait: 0, spread: 140 });
  // A long one is not drawn out, and many at once do not add up.
  expect(arriveAll([1000, 1000])).toMatchObject({ wait: 0, spread: 240 });
  const { wait, spread } = arriveAll([1000, 1000], [1000, 1000], [1000, 1000]);
  expect(wait + spread).toBeLessThanOrEqual(400);
});

test("only the pieces that may still be on their way in are kept", () => {
  expect(arriveAll([1, 0], [2, 500], [3, 1000]).earlier).toEqual([{ length: 2, at: 500 }]);
});

test("a text is there but for its last pieces, whose words wait by where they are in it", () => {
  const [text] = partsIn("One two three four", arriveAll([6, 1000], [5, 2000]));
  expect(text).toEqual({
    there: "One two three",
    words: [
      { offset: 13, text: " ", delay: 0 },
      { offset: 14, text: "four", delay: 14 },
    ],
  });
  // The piece before the last one is on its way already, and waits for nothing more.
  const [both] = partsIn("One two three four", arriveAll([6, 1900], [5, 2000]));
  expect(both!.there).toBe("One two");
  expect(both!.words.map(({ text, delay }) => [text, delay])).toEqual([
    [" ", null],
    ["three", null],
    [" ", 0],
    ["four", 14],
  ]);
});

test("the pieces reach over the parts of a text, code too", () => {
  const parts = partsIn("One\n\nTwo\n\n```ts\nthree\n```", arriveAll([7, 1000]));
  expect(parts).toEqual([
    { there: "One", words: [] },
    { there: "T", words: [{ offset: 4, text: "wo", delay: 0 }] },
    { there: "", words: [{ offset: 6, text: "three", delay: 28 }] },
  ]);
});

test("an end without a new character brings nothing in", () => {
  const [text] = partsIn("One two", arriveAll([3, 1000], [0, 1010]));
  expect(text!.words.every(({ delay }) => delay === null)).toBe(true);
});
