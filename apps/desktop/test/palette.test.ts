import { describe, expect, test } from "bun:test";
import { Effect, type Scope } from "effect";
import { HtmlPlay } from "effect/ui/html/testing";
import { Case, TestHost } from "effect/ui/testing";
import {
  collectColorProperties,
  composite,
  contrast,
  grade,
  groupTokens,
  isGround,
  isInk,
  PAIRS,
  parseColor,
  parseColorTokens,
  type Token,
} from "../src/workbench/palette";
import { PalettePage } from "../src/workbench/PalettePage";
import { hrefFor, isPalettePage } from "../src/workbench/registry";

const token = (name: string, value: string): Token => ({
  name,
  ref: `var(${name})`,
  value,
  rgba: parseColor(value),
});

describe("parseColor", () => {
  test("reads hex in every length", () => {
    expect(parseColor("#fff")).toEqual({ r: 255, g: 255, b: 255, a: 1 });
    expect(parseColor("#0f1115")).toEqual({ r: 15, g: 17, b: 21, a: 1 });
    expect(parseColor("#ff000080")?.a).toBeCloseTo(0.5, 2);
  });

  test("reads rgb and rgba in comma and space syntax", () => {
    expect(parseColor("rgb(16, 15, 15)")).toEqual({ r: 16, g: 15, b: 15, a: 1 });
    expect(parseColor("rgba(63, 185, 80, 0.12)")).toEqual({ r: 63, g: 185, b: 80, a: 0.12 });
    expect(parseColor("rgb(63 185 80 / 50%)")).toEqual({ r: 63, g: 185, b: 80, a: 0.5 });
  });

  test("gives null for what it cannot read", () => {
    expect(parseColor("oklch(0.7 0.1 200)")).toBeNull();
    expect(parseColor("#12")).toBeNull();
  });
});

describe("contrast", () => {
  const black = { r: 0, g: 0, b: 0, a: 1 };
  const white = { r: 255, g: 255, b: 255, a: 1 };

  test("is 21 for black on white, either way round", () => {
    expect(contrast(black, white)).toBeCloseTo(21, 5);
    expect(contrast(white, black)).toBeCloseTo(21, 5);
  });

  test("paints a translucent color over what is under it", () => {
    expect(composite({ ...white, a: 0.5 }, black)).toEqual({ r: 127.5, g: 127.5, b: 127.5, a: 1 });
    // White at 0 alpha over white is invisible.
    expect(contrast({ ...black, a: 0 }, white)).toBeCloseTo(1, 5);
  });

  test("grades by the WCAG thresholds", () => {
    expect([7, 4.5, 3, 2.9].map(grade)).toEqual(["AAA", "AA", "AA large", "fail"]);
  });
});

test("groups tokens by role and keeps unknown names", () => {
  const groups = groupTokens([
    token("--color-red-50", "#ffe1d5"),
    token("--color-bg", "#000"),
    token("--color-tx", "#fff"),
    token("--color-re-bg", "#200"),
    token("--color-re", "#f00"),
    token("--color-bg-2", "#111"),
    token("--color-brand-pink", "#f0f"),
  ]);
  expect(groups.map((g) => [g.title, g.tokens.map((t) => t.name)])).toEqual([
    ["Background", ["--color-bg", "--color-bg-2"]],
    ["Text", ["--color-tx"]],
    ["Accents", ["--color-re"]],
    ["Tints", ["--color-re-bg"]],
    ["Red", ["--color-red-50"]],
    ["Other", ["--color-brand-pink"]],
  ]);
});

test("picks fills and text colors for the contrast table", () => {
  const names = [
    "--color-bg",
    "--color-ui",
    "--color-ui-2",
    "--color-re-bg",
    "--color-tx-2",
    "--color-bl",
    "--color-re-tx",
    "--color-blue-400",
  ];
  expect(names.filter((n) => isGround(token(n, "#000")))).toEqual(["--color-bg", "--color-ui"]);
  expect(names.filter((n) => isInk(token(n, "#fff")))).toEqual(["--color-tx-2", "--color-bl"]);
});

describe("theme.css", async () => {
  const css = await Bun.file(new URL("../src/renderer/styles/theme.css", import.meta.url)).text();
  const tokens = new Map(parseColorTokens(css).map((t) => [t.name, t.value]));
  const semantic = /^light-dark\(var\((--color-[\w-]+)\), var\((--color-[\w-]+)\)\)$/;

  /** A token's color in a scheme, through the palette color it points at. */
  const resolve = (name: string, scheme: "light" | "dark") => {
    const value = tokens.get(name) ?? "";
    const match = semantic.exec(value);
    const color = parseColor(match === null ? value : (tokens.get(match[scheme === "light" ? 1 : 2]!) ?? ""));
    if (color === null) throw new Error(`${name} has no ${scheme} color`);
    return color;
  };

  test("every token is a palette color, or a light and a dark one", () => {
    expect([...tokens.keys()]).toEqual(
      expect.arrayContaining(["--color-base-950", "--color-bg", "--color-tx", "--color-bl"]),
    );
    for (const name of tokens.keys()) {
      expect(() => [resolve(name, "light"), resolve(name, "dark")]).not.toThrow();
    }
  });

  test("text on a tint passes WCAG AA in both schemes", () => {
    const tints = PAIRS.filter((pair) => pair.fg.endsWith("-tx"));
    expect(tints.length).toBeGreaterThan(0);
    for (const { label, fg, bg } of tints) {
      for (const scheme of ["light", "dark"] as const) {
        const ratio = contrast(resolve(fg, scheme), resolve(bg, scheme));
        expect(ratio, `${label}, ${scheme}`).toBeGreaterThanOrEqual(4.5);
      }
    }
  });
});

test("links to the palette page", () => {
  expect(hrefFor({ page: "palette" }, { width: "full", os: "mac", theme: "dark" })).toBe("?page=palette");
  expect(hrefFor({ page: "palette" }, { width: "480", os: "mac", theme: "dark" })).toBe("?page=palette&w=480");
  expect(hrefFor({ page: "palette" }, { width: "full", os: "mac", theme: "light" })).toBe("?page=palette&theme=light");
  expect(isPalettePage(new URLSearchParams("page=palette&w=480"))).toBe(true);
  expect(isPalettePage(new URLSearchParams("case=App/empty"))).toBe(false);
});

test("the palette page mounts with every token", async () => {
  const tokens = [
    token("--color-bg", "rgb(16, 15, 15)"),
    token("--color-bg-2", "rgb(28, 27, 26)"),
    token("--color-tx", "rgb(206, 205, 195)"),
    token("--color-bl-bg-2", "rgba(76, 130, 251, 0.16)"),
    token("--color-bl-tx", "#8cb4ff"),
    { ...token("--color-bl", "oklch(0.7 0.1 200)"), rgba: null },
  ];
  const cases = Case.make(PalettePage, { tokens: { props: { tokens } } });
  const mount = HtmlPlay.fromCase(cases.tokens) as Effect.Effect<unknown, unknown, Scope.Scope | TestHost.TestHost>;
  await mount.pipe(Effect.scoped, Effect.provide(TestHost.layer()), Effect.runPromise);
});

test("collectColorProperties reads :root rules that also carry cssRules (CSS nesting)", () => {
  const ruleList = (rules: ReadonlyArray<object>) => Object.assign([...rules], { item: (i: number) => rules[i] });
  const styleRule = (selectorText: string, props: ReadonlyArray<string>, children: ReadonlyArray<object> = []) => ({
    selectorText,
    style: { length: props.length, item: (i: number) => props[i]! },
    cssRules: ruleList(children),
  });
  const layer = {
    cssRules: ruleList([
      styleRule(":root", ["--color-bg", "--font-sans", "--color-tx"]),
      styleRule(".btn", ["--color-ignored"]),
    ]),
  };
  const sheet = { cssRules: ruleList([layer]) } as unknown as CSSStyleSheet;
  expect(collectColorProperties([sheet])).toEqual(["--color-bg", "--color-tx"]);
});
