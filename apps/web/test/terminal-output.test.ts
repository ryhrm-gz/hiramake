import { expect, test } from "bun:test";
import { TERMINAL_READ_BYTES } from "@hiramake/protocol";
import { outputReader } from "../src/components/terminal/lib/TerminalMounts";

test("the server hears of output once the terminal is done with it, and not of every bit", () => {
  const parsing: Array<() => void> = [];
  const told: Array<number> = [];
  const show = outputReader({ write: (_data, done) => void parsing.push(done!) }, (bytes) => void told.push(bytes));
  const half = new Uint8Array(TERMINAL_READ_BYTES / 2);
  for (let i = 0; i < 5; i++) show(half);
  expect(told).toEqual([]);
  for (const done of parsing) done();
  // What is left over is less than the server lets it leave untold
  expect(told).toEqual([TERMINAL_READ_BYTES, TERMINAL_READ_BYTES]);
});
