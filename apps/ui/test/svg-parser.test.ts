import { describe, expect, test } from "bun:test";
import settingsSvg from "../src/components/icon/svg/settings.svg" with { type: "text" };
import { DEFAULT_VIEW_BOX, parseSvg } from "../src/parsers/SvgParser";

describe("SvgParser", () => {
  test("parses nested clipPath elements", () => {
    const parsed = parseSvg(`<svg viewBox="0 0 24 24" fill="none">
  <g clip-path="url(#clip0)"><path d="M0 0h24"/><path d="M0 12h24"></path></g>
  <defs><clipPath id="clip0"><rect width="24" height="24" fill="white"/></clipPath></defs>
</svg>`);
    expect(parsed.children).toEqual([
      {
        tag: "g",
        attrs: { "clip-path": "url(#clip0)" },
        children: [
          { tag: "path", attrs: { d: "M0 0h24" }, children: [] },
          { tag: "path", attrs: { d: "M0 12h24" }, children: [] },
        ],
      },
      {
        tag: "defs",
        attrs: {},
        children: [
          {
            tag: "clipPath",
            attrs: { id: "clip0" },
            children: [{ tag: "rect", attrs: { width: "24", height: "24", fill: "white" }, children: [] }],
          },
        ],
      },
    ]);
  });

  test("parses raw SVG with an XML declaration, comments, single quotes, and entities", () => {
    const parsed = parseSvg(`<?xml version="1.0" encoding="UTF-8"?>
<!-- a <path> in a comment -->
<svg width='24px' height='24px' viewBox='0 0 24 24' fill="none" xmlns="http://www.w3.org/2000/svg">
  <path d="M6 12H18" data-note="a &amp; b &lt; c &quot;d&quot;"/>
  <path d="M12 6V18" stroke="white"/>
</svg>`);
    expect(parsed.viewBox).toBe("0 0 24 24");
    expect(parsed.children).toHaveLength(2);
    expect(parsed.children[0]?.attrs["data-note"]).toBe('a & b < c "d"');
    expect(parsed.children[1]?.attrs["stroke"]).toBe("white");
  });

  test("strips disallowed tags and unsafe attributes", () => {
    const unsafeSvg = `<svg viewBox="0 0 24 24" fill="none" xmlns="http://www.w3.org/2000/svg">
  <title>Unsafe</title>
  <script>alert(1)</script>
  <foreignObject><div><path d="M0 0"/></div></foreignObject>
  <image href="https://example.com/x.png"/>
  <g onclick="alert(1)" onload="evil()" xmlns:custom="http://example.com">
    <use href="javascript:alert(1)" xlink:href="  data:text/html,<script>" x="0"/>
    <path d="M1 1" onmouseover="steal()"/>
  </g>
</svg>`;

    const parsed = parseSvg(unsafeSvg);
    expect(parsed.children).toHaveLength(1);
    const group = parsed.children[0]!;
    expect(group.tag).toBe("g");
    expect(group.attrs).toEqual({});
    expect(group.children).toHaveLength(2);
    expect(group.children[0]).toEqual({ tag: "use", attrs: { x: "0" }, children: [] });
    expect(group.children[1]).toEqual({ tag: "path", attrs: { d: "M1 1" }, children: [] });
  });

  test("handles empty and malformed SVG input gracefully", () => {
    for (const bad of ["", "   ", "not svg", "<svg", '<svg><path d="M0 0"', "<div/>"]) {
      const parsed = parseSvg(bad);
      expect(parsed.viewBox).toBe(DEFAULT_VIEW_BOX);
      expect(parsed.fill).toBe("none");
      expect(parsed.children).toEqual([]);
    }
  });

  test("memoizes identical SVG strings", () => {
    const first = parseSvg(settingsSvg);
    const second = parseSvg(settingsSvg);
    expect(first).toBe(second);
  });

  test("every icon is a single path on the shared canvas, in the color of the text", async () => {
    const iconsDir = `${import.meta.dir}/../src/components/icon/svg`;
    const files = [...new Bun.Glob("*.svg").scanSync(iconsDir)];
    expect(files.length).toBeGreaterThan(0);

    for (const file of files) {
      const parsed = parseSvg(await Bun.file(`${iconsDir}/${file}`).text());
      expect(parsed).toEqual({
        viewBox: "0 0 16 16",
        fill: "currentColor",
        children: [{ tag: "path", attrs: { "fill-rule": "evenodd", d: expect.stringMatching(/^M/) }, children: [] }],
      });
    }
  });
});
