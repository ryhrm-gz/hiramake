import { expect, test } from "bun:test";
import { parseSvg } from "../src/parsers/SvgParser";

test("every icon is a single path on the shared canvas, in the color of the text", async () => {
  const iconsDir = `${import.meta.dir}/../src/components/icon/svg`;
  const files = [...new Bun.Glob("*.svg").scanSync(iconsDir)];
  expect(files.length).toBeGreaterThan(0);

  for (const file of files) {
    expect(parseSvg(await Bun.file(`${iconsDir}/${file}`).text())).toEqual({
      viewBox: "0 0 16 16",
      fill: "currentColor",
      paths: [{ "fill-rule": "evenodd", d: expect.stringMatching(/^M/) }],
    });
  }
});

test("a file that is not an icon is refused", () => {
  for (const bad of [
    "",
    '<svg viewBox="0 0 16 16"><path d="M0 0"/></svg>',
    '<svg viewBox="0 0 16 16" fill="none"></svg>',
  ]) {
    expect(() => parseSvg(bad)).toThrow("Not an icon");
  }
});
