import { expect, test } from "bun:test";
import { TerminalHistory } from "../src/host/TerminalHistory";

const KEPT = 64 * 1024;
const encode = (text: string) => new TextEncoder().encode(text);
const decode = (bytes: Uint8Array) => new TextDecoder("utf-8", { fatal: true }).decode(bytes);

/** Lines of output, more than is kept. */
const manyLines = (last: string) => `${"行 of output\r\n".repeat(20_000)}${last}`;

const historyOf = (...output: ReadonlyArray<string | Uint8Array>) => {
  const history = new TerminalHistory(KEPT);
  for (const part of output) history.append(typeof part === "string" ? encode(part) : part);
  return history;
};

/** What a tail sets before the output, and the output. */
const splitTail = (tail: string) => {
  const start = tail.search(/行|\r\n|\x1b\[\d+;1Hrow/);
  return { set: tail.slice(0, start), output: tail.slice(start) };
};

test("output that is all kept comes back as it was", () => {
  const history = historyOf("\x1b[31mred", encode("行").subarray(0, 1), encode("行").subarray(1), "\r\nnext");
  expect(decode(history.tail(KEPT))).toBe("\x1b[31mred行\r\nnext");
  expect(decode(history.since(8)!)).toBe("行\r\nnext");
  expect(history.since(history.end)).toHaveLength(0);
});

test("output is given from a place on for as long as it is kept", () => {
  const output = encode(manyLines("$ "));
  const history = new TerminalHistory(KEPT);
  // In pieces of a size that no block is a multiple of
  for (let at = 0; at < output.byteLength; at += 1000) history.append(output.subarray(at, at + 1000));
  expect(history.end).toBe(output.byteLength);
  expect(history.since(0)).toBeUndefined();
  const from = output.byteLength - KEPT;
  expect(history.since(from)).toEqual(output.subarray(from));
});

test("a tail starts with a line, and with the modes and colors set before it", () => {
  const history = historyOf(
    "\x1b[?2004h\x1b[?25l\x1b[?1h\x1b[1m\x1b[0m\x1b[32m\x1b[4",
    "4m\x1b[3;20r",
    manyLines("$ "),
  );
  const { set, output } = splitTail(decode(history.tail(KEPT / 2)));
  expect(output.length).toBeGreaterThan(10_000);
  expect(output).toMatch(/^(行 of output\r\n)+\$ $/);
  for (const sequence of ["\x1b[?2004h", "\x1b[?25l", "\x1b[?1h", "\x1b[3;20r", "\x1b[32m\x1b[44m"]) {
    expect(set).toContain(sequence);
  }
  expect(set).not.toContain("\x1b[1m");
  // Whatever the screen was in is ended first
  expect(set).toStartWith("\x18");
  expect(set).toContain("\x1b[?1049l");
  expect(set.indexOf("\x1b[0m")).toBeLessThan(set.indexOf("\x1b[32m"));
});

test("a tail knows the screen of a full-screen program that it no longer has the start of", () => {
  const rows = Array.from({ length: 24 }, (_, row) => `\x1b[${row + 1};1Hrow ${row}`).join("");
  const start = "\x1b[?1049h\x1b[?1002;1006h\x1b=";
  const running = historyOf("\x1b[5;10r", start, "\x1b[2;23r", rows.repeat(1_000));
  const { set, output } = splitTail(decode(running.tail(KEPT)));
  expect(output).toMatch(/^(\x1b\[\d+;1Hrow \d+)+$/);
  for (const sequence of ["\x1b[?1049h", "\x1b[?1002h", "\x1b[?1006h", "\x1b=", "\x1b[2;23r"]) {
    expect(set).toContain(sequence);
  }

  // Once it has ended, the lines that scroll are those from before it
  running.append(encode(`\x1b[?1002l\x1b[?1006l\x1b>\x1b[?1049l${manyLines("$ ")}`));
  const after = splitTail(decode(running.tail(KEPT))).set;
  for (const sequence of ["\x1b[?1049l", "\x1b[?1002l", "\x1b[?1006l", "\x1b>", "\x1b[5;10r"]) {
    expect(after).toContain(sequence);
  }

  // Or none of it, once the terminal is reset
  running.append(encode(`\x1b[31m${start}\x1bc${manyLines("$ ")}`));
  const reset = splitTail(decode(running.tail(KEPT))).set;
  for (const sequence of ["\x1b[?1049l", "\x1b[?1000l", "\x1b>", "\x1b[r"]) expect(reset).toContain(sequence);
  expect(reset).not.toContain("\x1b[31m");
});

test("a tail of one long line starts with a whole character, out of any sequence", () => {
  for (let shift = 0; shift < 6; shift++) {
    // The tail starts in the character, and in the sequence
    const text = historyOf("a".repeat(shift), "行".repeat(KEPT)).tail(KEPT);
    expect(decode(text)).toMatch(/行{1000}$/);
    const colors = decode(historyOf("a".repeat(shift), "\x1b[31mx".repeat(KEPT)).tail(KEPT));
    expect(colors.replaceAll(/\x1b\[[?\d;]*[a-zA-Z]|\x1b\(B|\x1b>|\x18/g, "")).toMatch(/^x+$/);
  }
});
