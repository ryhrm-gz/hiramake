import { describe, expect, test } from "bun:test"
import { Effect, type Scope } from "effect"
import { HtmlPlay } from "effect/ui/html/testing"
import { Case, TestHost } from "effect/ui/testing"
import {
  collectColorProperties,
  composite,
  contrast,
  grade,
  groupTokens,
  isGround,
  isInk,
  parseColor,
  parseColorTokens,
  type Token,
} from "../src/workbench/palette"
import { PalettePage } from "../src/workbench/PalettePage"
import { hrefFor, isPalettePage } from "../src/workbench/registry"

const token = (name: string, value: string): Token => ({
  name,
  ref: `var(${name})`,
  value,
  rgba: parseColor(value),
})

describe("parseColor", () => {
  test("reads hex in every length", () => {
    expect(parseColor("#fff")).toEqual({ r: 255, g: 255, b: 255, a: 1 })
    expect(parseColor("#0f1115")).toEqual({ r: 15, g: 17, b: 21, a: 1 })
    expect(parseColor("#ff000080")?.a).toBeCloseTo(0.5, 2)
  })

  test("reads rgb and rgba in comma and space syntax", () => {
    expect(parseColor("rgb(16, 15, 15)")).toEqual({ r: 16, g: 15, b: 15, a: 1 })
    expect(parseColor("rgba(63, 185, 80, 0.12)")).toEqual({ r: 63, g: 185, b: 80, a: 0.12 })
    expect(parseColor("rgb(63 185 80 / 50%)")).toEqual({ r: 63, g: 185, b: 80, a: 0.5 })
  })

  test("gives null for what it cannot read", () => {
    expect(parseColor("oklch(0.7 0.1 200)")).toBeNull()
    expect(parseColor("#12")).toBeNull()
  })
})

describe("contrast", () => {
  const black = { r: 0, g: 0, b: 0, a: 1 }
  const white = { r: 255, g: 255, b: 255, a: 1 }

  test("is 21 for black on white, either way round", () => {
    expect(contrast(black, white)).toBeCloseTo(21, 5)
    expect(contrast(white, black)).toBeCloseTo(21, 5)
  })

  test("paints a translucent color over what is under it", () => {
    expect(composite({ ...white, a: 0.5 }, black)).toEqual({ r: 127.5, g: 127.5, b: 127.5, a: 1 })
    // White at 0 alpha over white is invisible.
    expect(contrast({ ...black, a: 0 }, white)).toBeCloseTo(1, 5)
  })

  test("grades by the WCAG thresholds", () => {
    expect([7, 4.5, 3, 2.9].map(grade)).toEqual(["AAA", "AA", "AA large", "fail"])
  })
})

test("groups tokens by role and keeps unknown names", () => {
  const groups = groupTokens([
    token("--color-bg-app", "#000"),
    token("--color-text-primary", "#fff"),
    token("--color-bg-surface", "#111"),
    token("--color-brand-pink", "#f0f"),
  ])
  expect(groups.map((g) => [g.title, g.tokens.map((t) => t.name)])).toEqual([
    ["Surfaces", ["--color-bg-app", "--color-bg-surface"]],
    ["Text", ["--color-text-primary"]],
    ["Other", ["--color-brand-pink"]],
  ])
})

test("picks opaque backgrounds and text colors for the contrast table", () => {
  expect(isGround(token("--color-bg-app", "#000"))).toBe(true)
  expect(isGround(token("--color-bg-tint", "rgba(0, 0, 0, 0.5)"))).toBe(false)
  expect(
    [
      "--color-text-muted",
      "--color-danger-text",
      "--color-link",
      "--color-accent",
      "--color-danger-bg",
    ].filter((n) => isInk(token(n, "#fff"))),
  ).toEqual([
    "--color-text-muted",
    "--color-danger-text",
    "--color-link",
    "--color-accent",
  ])
})

test("reads every color token from tokens.css", async () => {
  const css = await Bun.file(new URL("../src/renderer/styles/tokens.css", import.meta.url)).text()
  const tokens = parseColorTokens(css)
  expect(tokens.map((t) => t.name)).toEqual(expect.arrayContaining([
    "--color-bg-app",
    "--color-text-primary",
    "--color-accent",
    "--color-diff-add-bg",
  ]))
  for (const t of tokens) {
    expect(t.ref).toBe(`var(${t.property})`)
    expect(t.value.length).toBeGreaterThan(0)
    expect(parseColor(t.value)).not.toBeNull()
  }
})

test("links to the palette page", () => {
  expect(hrefFor({ page: "palette" }, { width: "full", os: "mac", theme: "dark" })).toBe("?page=palette")
  expect(hrefFor({ page: "palette" }, { width: "480", os: "mac", theme: "dark" })).toBe("?page=palette&w=480")
  expect(hrefFor({ page: "palette" }, { width: "full", os: "mac", theme: "light" })).toBe("?page=palette&theme=light")
  expect(isPalettePage(new URLSearchParams("page=palette&w=480"))).toBe(true)
  expect(isPalettePage(new URLSearchParams("case=App/empty"))).toBe(false)
})

test("the palette page mounts with every token", async () => {
  const tokens = [
    token("--color-bg-app", "rgb(16, 15, 15)"),
    token("--color-bg-surface", "rgb(28, 27, 26)"),
    token("--color-text-primary", "rgb(206, 205, 195)"),
    token("--color-running-bg", "rgba(76, 130, 251, 0.16)"),
    token("--color-running-text", "#8cb4ff"),
    { ...token("--color-accent", "oklch(0.7 0.1 200)"), rgba: null },
  ]
  const cases = Case.make(PalettePage, { tokens: { props: { tokens } } })
  const mount = HtmlPlay.fromCase(cases.tokens) as Effect.Effect<unknown, unknown, Scope.Scope | TestHost.TestHost>
  await mount.pipe(Effect.scoped, Effect.provide(TestHost.layer()), Effect.runPromise)
})

test("collectColorProperties reads :root rules that also carry cssRules (CSS nesting)", () => {
  const ruleList = (rules: ReadonlyArray<object>) => Object.assign([...rules], { item: (i: number) => rules[i] })
  const styleRule = (selectorText: string, props: ReadonlyArray<string>, children: ReadonlyArray<object> = []) => ({
    selectorText,
    style: { length: props.length, item: (i: number) => props[i]! },
    cssRules: ruleList(children),
  })
  const layer = { cssRules: ruleList([
    styleRule(":root", ["--color-bg-app", "--font-sans", "--color-text-primary"]),
    styleRule(".btn", ["--color-ignored"]),
  ]) }
  const sheet = { cssRules: ruleList([layer]) } as unknown as CSSStyleSheet
  expect(collectColorProperties([sheet])).toEqual(["--color-bg-app", "--color-text-primary"])
})
