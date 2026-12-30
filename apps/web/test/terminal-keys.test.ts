import { expect, test } from "bun:test";
import { controlled, sequenceOf } from "../src/components/terminal/lib/terminalKeys";

test("the control key makes a letter its control character, and leaves the rest", () => {
  expect(controlled("c")).toBe("\u0003");
  expect(controlled("R")).toBe("\u0012");
  expect(controlled("[")).toBe("\u001b");
  expect(controlled(" ")).toBe("\0");
  expect(controlled("1")).toBe("1");
  expect(controlled("あ")).toBe("あ");
  expect(controlled("\u001b[A")).toBe("\u001b[A");
});

test("the arrows go by the form that the program asked for", () => {
  expect(sequenceOf("up", false)).toBe("\u001b[A");
  expect(sequenceOf("up", true)).toBe("\u001bOA");
  expect(sequenceOf("control", false)).toBeNull();
});
