import { expect, test } from "bun:test";
import { join } from "node:path";
import { flexokiSwift, target } from "../flexoki";

const theme = Bun.file(join(import.meta.dir, "../../ui/src/styles/theme.css"));

test("Flexoki.swift has the theme's colors (bun apps/macos/flexoki.ts writes it)", async () => {
  expect(await Bun.file(target).text()).toBe(flexokiSwift(await theme.text()));
});

test("a color outside the palette is an error", () => {
  expect(() => flexokiSwift("--color-bg: light-dark(var(--color-paper), var(--color-black));")).toThrow("--color-bg");
});
