import { describe, expect, test } from "bun:test";
import settingsSvg from "@tabler/icons/outline/settings.svg" with { type: "text" };
import starFilledSvg from "@tabler/icons/filled/star.svg" with { type: "text" };
import { DEFAULT_VIEW_BOX, parseSvg } from "../src/renderer/parsers/SvgParser";

describe("SvgParser", () => {
  test("parses an outline icon, leaving out Tabler's transparent spacer path", () => {
    const parsed = parseSvg(settingsSvg);
    expect(parsed.viewBox).toBe("0 0 24 24");
    expect(parsed.fill).toBe("none");
    expect(parsed.stroke).toBe("currentColor");
    expect(parsed.strokeLinecap).toBe("round");
    expect(parsed.strokeLinejoin).toBe("round");
    expect(parsed.children.map((c) => c.tag)).toEqual(["path", "path"]);
    expect(parsed.children.every((c) => c.attrs["stroke"] === undefined)).toBe(true);
    expect(parsed.children[0]?.attrs["d"]).toBeString();
  });

  test("parses a filled icon, which has no stroke", () => {
    const parsed = parseSvg(starFilledSvg);
    expect(parsed.viewBox).toBe("0 0 24 24");
    expect(parsed.fill).toBe("currentColor");
    expect(parsed.stroke).toBeUndefined();
    expect(parsed.children.map((c) => c.tag)).toEqual(["path"]);
  });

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
<svg width='24px' height='24px' viewBox='0 0 24 24' fill="none" stroke="currentColor" xmlns="http://www.w3.org/2000/svg">
  <path d="M6 12H18" data-note="a &amp; b &lt; c &quot;d&quot;"/>
  <path d="M12 6V18" stroke="white"/>
</svg>`);
    expect(parsed.viewBox).toBe("0 0 24 24");
    expect(parsed.stroke).toBe("currentColor");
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
      expect(parsed.stroke).toBeUndefined();
      expect(parsed.children).toEqual([]);
    }
  });

  test("memoizes identical SVG strings", () => {
    const first = parseSvg(settingsSvg);
    const second = parseSvg(settingsSvg);
    expect(first).toBe(second);
  });

  test("parses every SVG in the installed @tabler/icons package", async () => {
    const iconsDir = new URL("icons/", import.meta.resolve("@tabler/icons/package.json")).pathname;
    const files = [...new Bun.Glob("**/*.svg").scanSync(iconsDir)].sort();
    expect(files.length).toBeGreaterThan(7000);

    for (const relPath of files) {
      const source = await Bun.file(`${iconsDir}${relPath}`).text();
      const parsed = parseSvg(source);
      expect(parsed.viewBox).toBe("0 0 24 24");
      expect(parsed.children.length).toBeGreaterThan(0);
    }
  });
});
