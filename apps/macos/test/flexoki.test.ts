import { expect, test } from "bun:test";
import { join } from "node:path";
import { flexokiSwift, target } from "../flexoki";

const theme = Bun.file(join(import.meta.dir, "../../web/src/styles/theme.css"));

test("Flexoki.swift has the theme's colors (bun apps/macos/flexoki.ts writes it)", async () => {
  expect(await Bun.file(target).text()).toBe(flexokiSwift(await theme.text()));
});

test("a color has its light shade, then its dark one", () => {
  const palette = "--color-paper: #fffcf0; --color-black: #100f0f;";
  const css = `${palette} --color-bg-2: light-dark(var(--color-paper), var(--color-black));`;
  expect(flexokiSwift(css)).toContain("static let bg2 = color(light: 0xfffcf0, dark: 0x100f0f)");
});

test("a color outside the palette is an error", () => {
  expect(() => flexokiSwift("--color-bg: light-dark(var(--color-paper), var(--color-black));")).toThrow("--color-bg");
});
