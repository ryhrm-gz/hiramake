/**
 * Pure helpers for the workbench's palette page: reading color tokens,
 * grouping them, and WCAG contrast between them.
 */

export interface Rgba {
  readonly r: number;
  readonly g: number;
  readonly b: number;
  /** 0–1. */
  readonly a: number;
}

export interface Token {
  /** CSS custom property name (for example `--color-bg`). */
  readonly name: string;
  /** `var(--color-…)`: use it to paint with the live value. */
  readonly ref: string;
  /** The value from `:root` in `theme.css` (or live computed style). */
  readonly value: string;
  /** The value as the browser resolved it; null when it could not be read as sRGB. */
  readonly rgba: Rgba | null;
}

const clamp = (n: number, min: number, max: number) => Math.min(max, Math.max(min, n));

const channel = (part: string): number | null => {
  const trimmed = part.trim();
  const n = Number.parseFloat(trimmed);
  if (!Number.isFinite(n)) return null;
  return clamp(trimmed.endsWith("%") ? (n / 100) * 255 : n, 0, 255);
};

const alpha = (part: string | undefined): number | null => {
  if (part === undefined) return 1;
  const trimmed = part.trim();
  const n = Number.parseFloat(trimmed);
  if (!Number.isFinite(n)) return null;
  return clamp(trimmed.endsWith("%") ? n / 100 : n, 0, 1);
};

/** Reads `#rgb`, `#rgba`, `#rrggbb`, `#rrggbbaa`, `rgb(…)` and `rgba(…)` (comma or space syntax). */
export const parseColor = (input: string): Rgba | null => {
  const text = input.trim().toLowerCase();
  const hex = /^#([0-9a-f]{3,4}|[0-9a-f]{6}|[0-9a-f]{8})$/.exec(text);
  if (hex !== null) {
    const digits = hex[1]!;
    const full = digits.length <= 4 ? [...digits].map((d) => d + d).join("") : digits;
    const at = (i: number) => Number.parseInt(full.slice(i * 2, i * 2 + 2), 16);
    return { r: at(0), g: at(1), b: at(2), a: full.length === 8 ? at(3) / 255 : 1 };
  }
  const fn = /^rgba?\((.*)\)$/.exec(text);
  if (fn === null) return null;
  const [rgb, slashAlpha] = fn[1]!.split("/");
  const parts = rgb!.includes(",") ? rgb!.split(",") : rgb!.trim().split(/\s+/);
  if (parts.length < 3 || parts.length > 4) return null;
  const [r, g, b] = parts.slice(0, 3).map(channel);
  const a = alpha(slashAlpha ?? parts[3]);
  if (r == null || g == null || b == null || a === null) return null;
  return { r, g, b, a };
};

/** `top` painted over `bottom`; the result is as opaque as `bottom`. */
export const composite = (top: Rgba, bottom: Rgba): Rgba => {
  const a = top.a + bottom.a * (1 - top.a);
  if (a === 0) return { r: 0, g: 0, b: 0, a: 0 };
  const mix = (t: number, b: number) => (t * top.a + b * bottom.a * (1 - top.a)) / a;
  return { r: mix(top.r, bottom.r), g: mix(top.g, bottom.g), b: mix(top.b, bottom.b), a };
};

const linear = (c: number) => {
  const s = c / 255;
  return s <= 0.03928 ? s / 12.92 : ((s + 0.055) / 1.055) ** 2.4;
};

export const luminance = ({ r, g, b }: Rgba): number => 0.2126 * linear(r) + 0.7152 * linear(g) + 0.0722 * linear(b);

/**
 * The WCAG 2 contrast ratio of `fg` on `bg`. A translucent `fg` is painted
 * over `bg`, and a translucent `bg` over `base` (the app background).
 */
export const contrast = (fg: Rgba, bg: Rgba, base: Rgba = { r: 0, g: 0, b: 0, a: 1 }): number => {
  const ground = composite(bg, base);
  const ink = composite(fg, ground);
  const [hi, lo] = [luminance(ink), luminance(ground)].sort((x, y) => y - x) as [number, number];
  return (hi + 0.05) / (lo + 0.05);
};

export type ContrastGrade = "AAA" | "AA" | "AA large" | "fail";

/** AA needs 4.5 for body text, 3 for large text and UI parts; AAA needs 7. */
export const grade = (ratio: number): ContrastGrade =>
  ratio >= 7 ? "AAA" : ratio >= 4.5 ? "AA" : ratio >= 3 ? "AA large" : "fail";

export const toHex = ({ r, g, b, a }: Rgba): string => {
  const hex = (n: number) => Math.round(n).toString(16).padStart(2, "0");
  return `#${hex(r)}${hex(g)}${hex(b)}${a < 1 ? hex(a * 255) : ""}`;
};

export interface TokenGroup {
  readonly title: string;
  readonly tokens: ReadonlyArray<Token>;
}

const bare = (name: string) => name.replace(/^--color-/, "");

const hueGroup = (hue: string) =>
  [`${hue[0]!.toUpperCase()}${hue.slice(1)}`, (n: string) => bare(n).startsWith(`${hue}-`)] as const;

const GROUPS: ReadonlyArray<readonly [title: string, test: (name: string) => boolean]> = [
  ["Background", (n) => /^bg(-2)?$/.test(bare(n))],
  ["Sidebar", (n) => /^side(-[23])?$/.test(bare(n))],
  ["Interface", (n) => /^ui(-[23])?$/.test(bare(n))],
  ["Text", (n) => /^tx(-[23])?$/.test(bare(n))],
  ["Accents", (n) => /^(re|or|ye|gr|cy|bl|pu|ma)$/.test(bare(n))],
  ["Tints", (n) => /^(re|or|ye|gr|bl|pu)-(bg|bg-2|ui|tx)$/.test(bare(n))],
  ["Base", (n) => /^(paper|black|base-\d+)$/.test(bare(n))],
  ...["red", "orange", "yellow", "green", "cyan", "blue", "purple", "magenta"].map(hueGroup),
];

/** Tokens by role, in the order they are written; a name no group claims lands in "Other". */
export const groupTokens = (tokens: ReadonlyArray<Token>): ReadonlyArray<TokenGroup> => {
  const buckets = new Map<string, Array<Token>>();
  for (const token of tokens) {
    const title = GROUPS.find(([, test]) => test(token.name))?.[0] ?? "Other";
    const list = buckets.get(title) ?? [];
    list.push(token);
    buckets.set(title, list);
  }
  return [...GROUPS.map(([title]) => title), "Other"]
    .filter((title) => buckets.has(title))
    .map((title) => ({ title, tokens: buckets.get(title)! }));
};

/** The fills that text sits on directly. */
export const isGround = (token: Token): boolean => /^(bg|bg-2|ui|side|side-3)$/.test(bare(token.name));

/** Colors used for text or icons: the rows of the contrast table. */
export const isInk = (token: Token): boolean => /^(tx|tx-2|tx-3|re|or|ye|gr|cy|bl|pu|ma)$/.test(bare(token.name));

/**
 * Foreground/background pairs the UI paints together (badges, buttons, diff
 * lines), by token name. A pair naming a token that is gone is skipped.
 */
export const PAIRS: ReadonlyArray<{ readonly label: string; readonly fg: string; readonly bg: string }> = [
  { label: "primary button", fg: "--color-bg", bg: "--color-tx" },
  { label: "button", fg: "--color-tx", bg: "--color-ui" },
  { label: "badge", fg: "--color-tx-2", bg: "--color-ui" },
  { label: "running badge", fg: "--color-bl-tx", bg: "--color-bl-bg-2" },
  { label: "success badge", fg: "--color-gr-tx", bg: "--color-gr-bg-2" },
  { label: "warning badge", fg: "--color-ye-tx", bg: "--color-ye-bg-2" },
  { label: "warning notice", fg: "--color-ye-tx", bg: "--color-ye-bg" },
  { label: "error badge", fg: "--color-re-tx", bg: "--color-re-bg-2" },
  { label: "error notice", fg: "--color-re-tx", bg: "--color-re-bg" },
  { label: "subagent badge", fg: "--color-pu-tx", bg: "--color-pu-bg-2" },
  { label: "skill chip", fg: "--color-or-tx", bg: "--color-or-bg" },
  { label: "diff added", fg: "--color-gr-tx", bg: "--color-gr-bg" },
  { label: "diff added, inline", fg: "--color-gr-tx", bg: "--color-gr-ui" },
  { label: "diff deleted", fg: "--color-re-tx", bg: "--color-re-bg" },
  { label: "diff deleted, inline", fg: "--color-re-tx", bg: "--color-re-ui" },
  { label: "diff hunk", fg: "--color-bl-tx", bg: "--color-bl-bg" },
];

export interface ParsedColorToken {
  readonly name: string;
  readonly ref: string;
  readonly property: string;
  readonly value: string;
}

/** Extracts `--color-*` declarations from CSS source in declaration order. */
export const parseColorTokens = (css: string): ReadonlyArray<ParsedColorToken> => {
  const stripped = css.replace(/\/\*[\s\S]*?\*\//g, "");
  const byProperty = new Map<string, ParsedColorToken>();
  const re = /(--color-[\w-]+)\s*:\s*([^;{}]+)/g;
  for (let match = re.exec(stripped); match !== null; match = re.exec(stripped)) {
    const property = match[1]!;
    const value = match[2]!.trim();
    byProperty.set(property, { name: property, ref: `var(${property})`, property, value });
  }
  return [...byProperty.values()];
};

const collectFromRules = (rules: CSSRuleList, seen: Set<string>, out: Array<string>): void => {
  for (let i = 0; i < rules.length; i++) {
    const rule = rules[i]!;
    // With CSS nesting a style rule has `cssRules` too, so read its own
    // declarations before walking its children.
    if ("style" in rule && "selectorText" in rule) {
      const styleRule = rule as CSSStyleRule;
      if (/(?:^|,)\s*:root\s*(?:,|$)/.test(styleRule.selectorText)) {
        for (let j = 0; j < styleRule.style.length; j++) {
          const prop = styleRule.style.item(j);
          if (prop.startsWith("--color-") && !seen.has(prop)) {
            seen.add(prop);
            out.push(prop);
          }
        }
      }
    }
    if ("cssRules" in rule && rule.cssRules) {
      collectFromRules(rule.cssRules as CSSRuleList, seen, out);
    }
  }
};

/** Walks loaded stylesheets (including `@layer` blocks) for `:root` `--color-*` custom properties. */
export const collectColorProperties = (sheets: ArrayLike<CSSStyleSheet>): ReadonlyArray<string> => {
  const seen = new Set<string>();
  const out: Array<string> = [];
  for (let i = 0; i < sheets.length; i++) {
    const sheet = sheets[i]!;
    let rules: CSSRuleList;
    try {
      rules = sheet.cssRules;
    } catch {
      continue;
    }
    collectFromRules(rules, seen, out);
  }
  return out;
};
