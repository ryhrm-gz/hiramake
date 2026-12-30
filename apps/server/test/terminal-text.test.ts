import { expect, test } from "bun:test";
import { terminalText } from "../src/host/terminalText";

const show = (output: string, { lines = 100, cols = 20, rows = 5 } = {}) =>
  terminalText(new TextEncoder().encode(output), { cols, rows }, lines);

test("the text is what the terminal shows, not what was sent to draw it", async () => {
  const { text, hasEarlier } = await show(
    "\r\n\x1b[31mfail\x1b[0m a.test.ts\r\n 10%\r 100%\r\n\r\n行 \x1b[1mbold\x1b[0m  \r\n\r\n",
  );
  expect(text).toBe("fail a.test.ts\n 100%\n\n行 bold");
  expect(hasEarlier).toBe(false);
});

test("a line that the terminal wraps stays one", async () => {
  const line = "a line that is far longer than the terminal is wide";
  expect((await show(`${line}\r\n$ `)).text).toBe(`${line}\n$`);
});

test("only the last lines are given, also of what has scrolled away", async () => {
  const output = Array.from({ length: 50 }, (_, index) => `line ${index + 1}`).join("\r\n");
  expect(await show(output, { lines: 2 })).toEqual({ text: "line 49\nline 50", hasEarlier: true });
  expect((await show(output)).text).toStartWith("line 1\n");
});

test("of a program that takes the whole screen it is the screen", async () => {
  const { text } = await show("$ vim\r\n\x1b[?1049h\x1b[2J\x1b[1;1Hfirst\x1b[3;1Hthird");
  expect(text).toBe("first\n\nthird");
});

test("there is nothing on an empty one", async () => {
  expect(await show("\r\n  \r\n")).toEqual({ text: "", hasEarlier: false });
});
