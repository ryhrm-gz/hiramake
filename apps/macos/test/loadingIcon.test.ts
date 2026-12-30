import { expect, test } from "bun:test";
import { join } from "node:path";
import { iconsDir } from "@hiramake/design";

const numbers = (text: string) => Array.from(text.matchAll(/\d+(\.\d+)?/g), ([number]) => Number(number));

test("the loading icon has the same shape in the app as in the page", async () => {
  const svg = await Bun.file(join(iconsDir, "loading.svg")).text();
  const swift = await Bun.file(join(import.meta.dir, "../Sources/hiramake/LoadingIcon.swift")).text();
  const page = Array.from(svg.matchAll(/ d="([^"]+)"/g), ([, d]) => d!).join(" ");
  const app = Array.from(swift.matchAll(/\bpolygon\((\(.+\))\)/g), ([, points]) => points!).join(" ");
  expect(numbers(app)).toEqual(numbers(page));
});
