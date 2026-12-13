import { describe, expect, test } from "bun:test"
import gitSvg from "iconoir/icons/regular/git.svg" with { type: "text" }
import settingsSvg from "iconoir/icons/regular/settings.svg" with { type: "text" }
import starSolidSvg from "iconoir/icons/solid/star.svg" with { type: "text" }
import { DEFAULT_VIEW_BOX, parseSvg } from "../src/renderer/parsers/SvgParser"

describe("SvgParser", () => {
  test("parses Iconoir regular/settings.svg", () => {
    const parsed = parseSvg(settingsSvg)
    expect(parsed.viewBox).toBe("0 0 24 24")
    expect(parsed.fill).toBe("none")
    expect(parsed.strokeWidth).toBe("1.5")
    expect(parsed.children).toHaveLength(2)
    expect(parsed.children[0]?.tag).toBe("path")
    expect(parsed.children[0]?.attrs["stroke"]).toBe("currentColor")
    expect(parsed.children[0]?.attrs["stroke-linecap"]).toBe("round")
    expect(parsed.children[0]?.attrs["stroke-linejoin"]).toBe("round")
    expect(parsed.children[0]?.attrs["d"]).toBeString()
    expect(parsed.children[1]?.tag).toBe("path")
  })

  test("parses Iconoir solid/star.svg preserving child stroke-width", () => {
    const parsed = parseSvg(starSolidSvg)
    expect(parsed.viewBox).toBe("0 0 24 24")
    expect(parsed.fill).toBe("none")
    expect(parsed.strokeWidth).toBeUndefined()
    expect(parsed.children).toHaveLength(1)
    expect(parsed.children[0]?.tag).toBe("path")
    expect(parsed.children[0]?.attrs["fill"]).toBe("currentColor")
    expect(parsed.children[0]?.attrs["stroke"]).toBe("currentColor")
    expect(parsed.children[0]?.attrs["stroke-width"]).toBe("1.5")
  })

  test("parses nested clipPath elements in Iconoir regular/git.svg", () => {
    const parsed = parseSvg(gitSvg)
    expect(parsed.viewBox).toBe("0 0 24 24")
    expect(parsed.strokeWidth).toBe("1.5")
    expect(parsed.children.map((c) => c.tag)).toEqual(["g", "defs"])

    const group = parsed.children[0]!
    expect(group.attrs["clip-path"]).toMatch(/^url\(#clip0_/)
    expect(group.children.length).toBe(7)
    expect(group.children.every((c) => c.tag === "path")).toBe(true)

    const defs = parsed.children[1]!
    expect(defs.children).toHaveLength(1)
    const clipPath = defs.children[0]!
    expect(clipPath.tag).toBe("clipPath")
    expect(clipPath.attrs["id"]).toMatch(/^clip0_/)
    expect(clipPath.children).toHaveLength(1)
    expect(clipPath.children[0]?.tag).toBe("rect")
    expect(clipPath.children[0]?.attrs["width"]).toBe("24")
    expect(clipPath.children[0]?.attrs["height"]).toBe("24")
    expect(clipPath.children[0]?.attrs["fill"]).toBe("white")
  })

  test("parses raw SVG copied from iconoir.com and normalizes root color to currentColor", () => {
    const rawFromSite = `<?xml version="1.0" encoding="UTF-8"?>
<!-- copied from iconoir.com -->
<svg width='24px' height='24px' viewBox="0 0 24 24" stroke-width="1.5" fill="none" xmlns="http://www.w3.org/2000/svg" color="#000000">
  <path d="M6 12H18" stroke="#000000" stroke-linecap="round" stroke-linejoin="round" data-note="a &amp; b &lt; c &quot;d&quot;"/>
  <path d="M12 6V18" fill="#000000" stroke="white"/>
</svg>`

    const parsed = parseSvg(rawFromSite)
    expect(parsed.viewBox).toBe("0 0 24 24")
    expect(parsed.fill).toBe("none")
    expect(parsed.strokeWidth).toBe("1.5")
    expect(parsed.children).toHaveLength(2)
    expect(parsed.children[0]?.attrs["stroke"]).toBe("currentColor")
    expect(parsed.children[0]?.attrs["data-note"]).toBe('a & b < c "d"')
    expect(parsed.children[1]?.attrs["fill"]).toBe("currentColor")
    expect(parsed.children[1]?.attrs["stroke"]).toBe("white")
  })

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
</svg>`

    const parsed = parseSvg(unsafeSvg)
    expect(parsed.children).toHaveLength(1)
    const group = parsed.children[0]!
    expect(group.tag).toBe("g")
    expect(group.attrs).toEqual({})
    expect(group.children).toHaveLength(2)
    expect(group.children[0]).toEqual({ tag: "use", attrs: { x: "0" }, children: [] })
    expect(group.children[1]).toEqual({ tag: "path", attrs: { d: "M1 1" }, children: [] })
  })

  test("handles empty and malformed SVG input gracefully", () => {
    for (const bad of ["", "   ", "not svg", "<svg", "<svg><path d=\"M0 0\"", "<div/>"]) {
      const parsed = parseSvg(bad)
      expect(parsed.viewBox).toBe(DEFAULT_VIEW_BOX)
      expect(parsed.fill).toBe("none")
      expect(parsed.strokeWidth).toBeUndefined()
      expect(parsed.children).toEqual([])
    }
  })

  test("memoizes identical SVG strings", () => {
    const first = parseSvg(settingsSvg)
    const second = parseSvg(settingsSvg)
    expect(first).toBe(second)
  })

  test("parses every SVG in the installed iconoir package", async () => {
    const iconsDir = new URL("icons/", import.meta.resolve("iconoir/package.json")).pathname
    const files = [...new Bun.Glob("**/*.svg").scanSync(iconsDir)].sort()
    expect(files.length).toBeGreaterThan(1500)

    for (const relPath of files) {
      const source = await Bun.file(`${iconsDir}${relPath}`).text()
      const parsed = parseSvg(source)
      expect(parsed.viewBox).toBe("0 0 24 24")
      expect(parsed.children.length).toBeGreaterThan(0)
    }
  })
})
