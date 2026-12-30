import { expect, test } from "bun:test";
import { flexokiColors } from "../src/flexoki";

test("a color has its light shade, then its dark one", () => {
  const palette = "--color-paper: #fffcf0; --color-black: #100f0f;";
  const css = `${palette} --color-bg-2: light-dark(var(--color-paper), var(--color-black));`;
  expect(flexokiColors(css)).toContain("static let bg2 = color(light: 0xfffcf0, dark: 0x100f0f)");
});

test("a color outside the palette is an error", () => {
  expect(() => flexokiColors("--color-bg: light-dark(var(--color-paper), var(--color-black));")).toThrow("--color-bg");
});
