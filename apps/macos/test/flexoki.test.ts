import { expect, test } from "bun:test";
import { themeCssPath } from "@hiramake/design";
import { flexokiSwift, target } from "../flexoki";

test("Flexoki.swift has the theme's colors (bun apps/macos/flexoki.ts writes it)", async () => {
  expect(await Bun.file(target).text()).toBe(flexokiSwift(await Bun.file(themeCssPath).text()));
});

test("a color has its light shade, then its dark one", () => {
  const palette = "--color-paper: #fffcf0; --color-black: #100f0f;";
  const css = `${palette} --color-bg-2: light-dark(var(--color-paper), var(--color-black));`;
  expect(flexokiSwift(css)).toContain("static let bg2 = color(light: 0xfffcf0, dark: 0x100f0f)");
});
