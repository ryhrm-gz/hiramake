import { Predicate } from "effect"

/**
 * Pure helpers for the workbench's palette page: reading color tokens,
 * grouping them, and WCAG contrast between them.
 */

export interface Rgba {
  readonly r: number
  readonly g: number
  readonly b: number
  /** 0–1. */
  readonly a: number
}

export interface Token {
  readonly name: string
  /** `var(--x…)`, as `stylex.defineVars` hands it out: use it to paint with the live value. */
  readonly ref: string
  /** The value as `tokens.stylex.ts` writes it. */
  readonly value: string
  /** The value as the browser resolved it; null when it could not be read as sRGB. */
  readonly rgba: Rgba | null
}

const clamp = (n: number, min: number, max: number) => Math.min(max, Math.max(min, n))

const channel = (part: string): number | null => {
  const trimmed = part.trim()
  const n = Number.parseFloat(trimmed)
  if (!Number.isFinite(n)) return null
  return clamp(trimmed.endsWith("%") ? (n / 100) * 255 : n, 0, 255)
}

const alpha = (part: string | undefined): number | null => {
  if (part === undefined) return 1
  const trimmed = part.trim()
  const n = Number.parseFloat(trimmed)
  if (!Number.isFinite(n)) return null
  return clamp(trimmed.endsWith("%") ? n / 100 : n, 0, 1)
}

/** Reads `#rgb`, `#rgba`, `#rrggbb`, `#rrggbbaa`, `rgb(…)` and `rgba(…)` (comma or space syntax). */
export const parseColor = (input: string): Rgba | null => {
  const text = input.trim().toLowerCase()
  const hex = /^#([0-9a-f]{3,4}|[0-9a-f]{6}|[0-9a-f]{8})$/.exec(text)
  if (hex !== null) {
    const digits = hex[1]!
    const full = digits.length <= 4 ? [...digits].map((d) => d + d).join("") : digits
    const at = (i: number) => Number.parseInt(full.slice(i * 2, i * 2 + 2), 16)
    return { r: at(0), g: at(1), b: at(2), a: full.length === 8 ? at(3) / 255 : 1 }
  }
  const fn = /^rgba?\((.*)\)$/.exec(text)
  if (fn === null) return null
  const [rgb, slashAlpha] = fn[1]!.split("/")
  const parts = rgb!.includes(",") ? rgb!.split(",") : rgb!.trim().split(/\s+/)
  if (parts.length < 3 || parts.length > 4) return null
  const [r, g, b] = parts.slice(0, 3).map(channel)
  const a = alpha(slashAlpha ?? parts[3])
  if (r == null || g == null || b == null || a === null) return null
  return { r, g, b, a }
}

/** `top` painted over `bottom`; the result is as opaque as `bottom`. */
export const composite = (top: Rgba, bottom: Rgba): Rgba => {
  const a = top.a + bottom.a * (1 - top.a)
  if (a === 0) return { r: 0, g: 0, b: 0, a: 0 }
  const mix = (t: number, b: number) => (t * top.a + b * bottom.a * (1 - top.a)) / a
  return { r: mix(top.r, bottom.r), g: mix(top.g, bottom.g), b: mix(top.b, bottom.b), a }
}

const linear = (c: number) => {
  const s = c / 255
  return s <= 0.03928 ? s / 12.92 : ((s + 0.055) / 1.055) ** 2.4
}

export const luminance = ({ r, g, b }: Rgba): number => 0.2126 * linear(r) + 0.7152 * linear(g) + 0.0722 * linear(b)

/**
 * The WCAG 2 contrast ratio of `fg` on `bg`. A translucent `fg` is painted
 * over `bg`, and a translucent `bg` over `base` (the app background).
 */
export const contrast = (fg: Rgba, bg: Rgba, base: Rgba = { r: 0, g: 0, b: 0, a: 1 }): number => {
  const ground = composite(bg, base)
  const ink = composite(fg, ground)
  const [hi, lo] = [luminance(ink), luminance(ground)].sort((x, y) => y - x) as [number, number]
  return (hi + 0.05) / (lo + 0.05)
}

export type ContrastGrade = "AAA" | "AA" | "AA large" | "fail"

/** AA needs 4.5 for body text, 3 for large text and UI parts; AAA needs 7. */
export const grade = (ratio: number): ContrastGrade =>
  ratio >= 7 ? "AAA" : ratio >= 4.5 ? "AA" : ratio >= 3 ? "AA large" : "fail"

export const toHex = ({ r, g, b, a }: Rgba): string => {
  const hex = (n: number) => Math.round(n).toString(16).padStart(2, "0")
  return `#${hex(r)}${hex(g)}${hex(b)}${a < 1 ? hex(a * 255) : ""}`
}

export interface TokenGroup {
  readonly title: string
  readonly tokens: ReadonlyArray<Token>
}

const GROUPS: ReadonlyArray<readonly [title: string, test: (name: string) => boolean]> = [
  ["Surfaces", (n) => n.startsWith("bg")],
  ["Borders", (n) => n.startsWith("border")],
  ["Text", (n) => n.startsWith("text")],
  ["Accent & links", (n) => /^(accent|link|white)/.test(n)],
  ["Running", (n) => n.startsWith("running")],
  ["Success", (n) => n.startsWith("success")],
  ["Warning", (n) => n.startsWith("warning")],
  ["Danger", (n) => n.startsWith("danger")],
  ["Subagent & thinking", (n) => /^(subagent|thinking)/.test(n)],
  ["Diff", (n) => n.startsWith("diff")],
]

/** Tokens by role, in the order they are written; a name no group claims lands in "Other". */
export const groupTokens = (tokens: ReadonlyArray<Token>): ReadonlyArray<TokenGroup> => {
  const buckets = new Map<string, Array<Token>>()
  for (const token of tokens) {
    const title = GROUPS.find(([, test]) => test(token.name))?.[0] ?? "Other"
    const list = buckets.get(title) ?? []
    list.push(token)
    buckets.set(title, list)
  }
  return [...GROUPS.map(([title]) => title), "Other"]
    .filter((title) => buckets.has(title))
    .map((title) => ({ title, tokens: buckets.get(title)! }))
}

/** Opaque backgrounds that text sits on directly. */
export const isGround = (token: Token): boolean => token.name.startsWith("bg") && token.rgba?.a === 1

/** Colors used for text or icons: the rows of the contrast table. */
export const isInk = (token: Token): boolean =>
  token.name.startsWith("text") || /^(accent|link|success|warning|danger)$/.test(token.name) ||
  /^(link\w+|\w+Text)$/.test(token.name)

/**
 * Foreground/background pairs the UI paints together (badges, buttons, diff
 * lines), by token name. A pair naming a token that is gone is skipped.
 */
export const PAIRS: ReadonlyArray<{ readonly label: string; readonly fg: string; readonly bg: string }> = [
  { label: "primary button", fg: "white", bg: "accent" },
  { label: "button", fg: "textPrimary", bg: "bgElevated" },
  { label: "running badge", fg: "runningText", bg: "runningBg" },
  { label: "success badge", fg: "successText", bg: "successBgSoft" },
  { label: "allow button", fg: "successText", bg: "successBgStrong" },
  { label: "warning badge", fg: "warningText", bg: "warningBgStrong" },
  { label: "warning notice", fg: "warningText", bg: "warningBg" },
  { label: "error badge", fg: "dangerText", bg: "dangerBgStrong" },
  { label: "deny button", fg: "dangerText", bg: "dangerBgSoft" },
  { label: "subagent badge", fg: "subagentText", bg: "subagentBg" },
  { label: "diff added", fg: "diffAddText", bg: "diffAddBg" },
  { label: "diff deleted", fg: "diffDelText", bg: "diffDelBg" },
  { label: "diff hunk", fg: "diffHunkText", bg: "diffHunkBg" },
]

/**
 * The color tokens of a `stylex.defineVars` object: every entry whose value is
 * a `var(--…)` reference, with the custom property it names.
 */
export const tokenRefs = (vars: Readonly<Record<string, unknown>>): ReadonlyArray<{
  readonly name: string
  readonly ref: string
  readonly property: string
}> =>
  Object.entries(vars).flatMap(([name, ref]) => {
    if (!Predicate.isString(ref)) return []
    const match = /^var\((--[\w-]+)/.exec(ref)
    return match === null ? [] : [{ name, ref, property: match[1]! }]
  })
