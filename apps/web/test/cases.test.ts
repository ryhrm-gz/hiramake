import { describe, expect, test } from "bun:test";
import { Effect, type Scope } from "effect";
import { HtmlLocator, HtmlPlay, HtmlScene } from "effect/ui/html/testing";
import { Locator, TestHost } from "effect/ui/testing";
import {
  type AnyCase,
  collectCases,
  findCase,
  hrefFor,
  PALETTE_CASES,
  parseTheme,
  parseWidth,
  select,
} from "../workbench/registry";
import { Sidebar } from "../workbench/Sidebar";

const sourceDir = new URL("../src/", import.meta.url).pathname;
const files = [...new Bun.Glob("**/*.cases.ts").scanSync(sourceDir)].sort();
const modules = await Promise.all(files.map((file) => import(`${sourceDir}${file}`)));
const groups = collectCases(modules);

test("the workbench finds the UI's cases", () => {
  expect(groups.map((g) => g.component)).toEqual(
    expect.arrayContaining(["App", "GitDiffPanel", "Icon", "NewThreadPanel", "TerminalPanel", "ThreadPanel"]),
  );
});

test("the palette page's cases are there", () => {
  expect(PALETTE_CASES.filter((name) => findCase(groups, name) === undefined)).toEqual([]);
});

// Every case mounts on TestHost, so a refactor that breaks a fixture fails here
// instead of in the workbench.
describe.each(groups.map((g) => [g.component, g.cases] as const))("%s cases", (_, cases) => {
  test.each(cases.map((c) => [c.name, c] as const))("%s mounts", async (_name, c: AnyCase) => {
    // A case's requirements are `unknown` once collected; each one provides its own Layer.
    const mount = HtmlPlay.fromCase(c as Parameters<typeof HtmlPlay.fromCase>[0]) as Effect.Effect<
      unknown,
      unknown,
      Scope.Scope | TestHost.TestHost
    >;
    await mount.pipe(Effect.scoped, Effect.provide(TestHost.layer()), Effect.runPromise);
  });
});

describe("workbench selection", () => {
  test("picks a case, a component, or falls back to the first case", () => {
    const first = groups[0]!.cases[0]!;
    expect(select(groups, new URLSearchParams("case=ThreadPanel/empty"))).toMatchObject({
      _tag: "Case",
      case: { name: "ThreadPanel/empty" },
    });
    expect(select(groups, new URLSearchParams("component=GitDiffPanel"))).toMatchObject({
      _tag: "Component",
      group: { component: "GitDiffPanel" },
    });
    expect(select(groups, new URLSearchParams("case=Nope/nothing"))).toEqual({ _tag: "Case", case: first });
    expect(select([], new URLSearchParams())).toBeNull();
  });

  test("keeps only known widths and drops the default from links", () => {
    expect(parseWidth(new URLSearchParams("w=480"))).toBe("480");
    expect(parseWidth(new URLSearchParams("w=123"))).toBe("full");
    expect(hrefFor({ case: "ThreadPanel/empty" }, { width: "full", theme: "dark", lang: "en" })).toBe(
      "?case=ThreadPanel%2Fempty",
    );
    expect(hrefFor({ component: "ThreadPanel" }, { width: "720", theme: "dark", lang: "en" })).toBe(
      "?component=ThreadPanel&w=720",
    );
  });

  test("keeps only known themes and languages and drops the defaults from links", () => {
    expect(parseTheme(new URLSearchParams("theme=light"))).toBe("light");
    expect(parseTheme(new URLSearchParams("theme=dark"))).toBe("dark");
    expect(parseTheme(new URLSearchParams("theme=sepia"))).toBe("dark");
    expect(parseTheme(new URLSearchParams(""))).toBe("dark");
    expect(hrefFor({ case: "App/empty" }, { width: "960", theme: "light", lang: "en" })).toBe(
      "?case=App%2Fempty&w=960&theme=light",
    );
    expect(hrefFor({ case: "App/empty" }, { width: "full", theme: "dark", lang: "ja" })).toBe(
      "?case=App%2Fempty&lang=ja",
    );
  });
});

describe("workbench sidebar", () => {
  test("renders Theme and Language links, marks active ones, and keeps them in links", () => {
    const themeNav = HtmlLocator.role("navigation", { name: "Theme" });
    const lightLink = HtmlLocator.role("link", { name: "light" }).pipe(Locator.inside(themeNav));
    const darkLink = HtmlLocator.role("link", { name: "dark" }).pipe(Locator.inside(themeNav));
    const langNav = HtmlLocator.role("navigation", { name: "Language" });
    const enLink = HtmlLocator.role("link", { name: "English" }).pipe(Locator.inside(langNav));
    const jaLink = HtmlLocator.role("link", { name: "日本語" }).pipe(Locator.inside(langNav));
    const paletteLink = HtmlLocator.role("link", { name: "Palette" });

    Effect.gen(function* () {
      const darkScene = yield* HtmlScene.make(Sidebar, {
        groups: [{ component: "App", keys: ["empty"] }],
        selected: "App/empty",
        palette: false,
        width: "full",
        theme: "dark",
        lang: "en",
      });
      darkScene
        .expect(darkLink)
        .toHaveAttribute("aria-current", "true")
        .expect(enLink)
        .toHaveAttribute("aria-current", "true")
        .expect(darkLink)
        .toHaveAttribute("href", "?case=App%2Fempty")
        .expect(lightLink)
        .toHaveAttribute("href", "?case=App%2Fempty&theme=light")
        .expect(jaLink)
        .toHaveAttribute("href", "?case=App%2Fempty&lang=ja")
        .expect(paletteLink)
        .toHaveAttribute("href", "?page=palette");

      const lightScene = yield* HtmlScene.make(Sidebar, {
        groups: [{ component: "App", keys: ["empty"] }],
        selected: "App/empty",
        palette: false,
        width: "full",
        theme: "light",
        lang: "ja",
      });
      lightScene
        .expect(lightLink)
        .toHaveAttribute("aria-current", "true")
        .expect(jaLink)
        .toHaveAttribute("aria-current", "true")
        .expect(darkLink)
        .toHaveAttribute("href", "?case=App%2Fempty&lang=ja")
        .expect(lightLink)
        .toHaveAttribute("href", "?case=App%2Fempty&theme=light&lang=ja")
        .expect(paletteLink)
        .toHaveAttribute("href", "?page=palette&theme=light&lang=ja");
    }).pipe(Effect.scoped, Effect.runSync);
  });
});
