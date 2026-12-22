import { describe, expect, test } from "bun:test";
import { Effect, type Scope } from "effect";
import { HtmlLocator, HtmlPlay, HtmlScene } from "effect/ui/html/testing";
import { Locator, TestHost } from "effect/ui/testing";
import {
  type AnyCase,
  collectCases,
  hrefFor,
  parseOs,
  parseTheme,
  parseWidth,
  select,
} from "../src/workbench/registry";
import { Sidebar } from "../src/workbench/Sidebar";

const rendererDir = new URL("../src/renderer/", import.meta.url).pathname;
const files = [...new Bun.Glob("**/*.cases.ts").scanSync(rendererDir)].sort();
const modules = await Promise.all(files.map((file) => import(`${rendererDir}${file}`)));
const groups = collectCases(modules);

test("the workbench finds the renderer's cases", () => {
  expect(files.length).toBeGreaterThan(0);
  expect(groups.map((g) => g.component)).toEqual(
    expect.arrayContaining([
      "App",
      "GitDiffPanel",
      "Icon",
      "NewThreadPanel",
      "RunningTerminalBadge",
      "SettingsPanel",
      "TerminalPanel",
      "ThreadPanel",
      "WorktreeGitBadge",
    ]),
  );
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
    expect(hrefFor({ case: "ThreadPanel/empty" }, { width: "full", os: "mac", theme: "dark" })).toBe(
      "?case=ThreadPanel%2Fempty",
    );
    expect(hrefFor({ component: "ThreadPanel" }, { width: "720", os: "mac", theme: "dark" })).toBe(
      "?component=ThreadPanel&w=720",
    );
  });

  test("keeps only known OSes and drops the default from links", () => {
    expect(parseOs(new URLSearchParams("os=windows"))).toBe("windows");
    expect(parseOs(new URLSearchParams("os=beos"))).toBe("mac");
    expect(parseOs(new URLSearchParams(""))).toBe("mac");
    expect(hrefFor({ case: "App/empty" }, { width: "960", os: "windows", theme: "dark" })).toBe(
      "?case=App%2Fempty&w=960&os=windows",
    );
    expect(hrefFor({ case: "App/empty" }, { width: "full", os: "browser", theme: "dark" })).toBe(
      "?case=App%2Fempty&os=browser",
    );
  });

  test("keeps only known themes and drops the default from links", () => {
    expect(parseTheme(new URLSearchParams("theme=light"))).toBe("light");
    expect(parseTheme(new URLSearchParams("theme=dark"))).toBe("dark");
    expect(parseTheme(new URLSearchParams("theme=sepia"))).toBe("dark");
    expect(parseTheme(new URLSearchParams(""))).toBe("dark");
    expect(hrefFor({ case: "App/empty" }, { width: "full", os: "mac", theme: "dark" })).toBe("?case=App%2Fempty");
    expect(hrefFor({ case: "App/empty" }, { width: "960", os: "windows", theme: "light" })).toBe(
      "?case=App%2Fempty&w=960&os=windows&theme=light",
    );
  });
});

describe("workbench sidebar", () => {
  test("renders Theme links, marks the active theme, and keeps theme in links", () => {
    const themeNav = HtmlLocator.role("navigation", { name: "Theme" });
    const lightLink = HtmlLocator.role("link", { name: "light" }).pipe(Locator.inside(themeNav));
    const darkLink = HtmlLocator.role("link", { name: "dark" }).pipe(Locator.inside(themeNav));
    const paletteLink = HtmlLocator.role("link", { name: "Palette" });

    Effect.gen(function* () {
      const darkScene = yield* HtmlScene.make(Sidebar, {
        groups: [{ component: "App", keys: ["empty"] }],
        selected: "App/empty",
        palette: false,
        width: "full",
        os: "mac",
        theme: "dark",
      });
      darkScene
        .expect(darkLink)
        .toHaveAttribute("aria-current", "true")
        .expect(darkLink)
        .toHaveAttribute("href", "?case=App%2Fempty")
        .expect(lightLink)
        .toHaveAttribute("href", "?case=App%2Fempty&theme=light")
        .expect(paletteLink)
        .toHaveAttribute("href", "?page=palette");

      const lightScene = yield* HtmlScene.make(Sidebar, {
        groups: [{ component: "App", keys: ["empty"] }],
        selected: "App/empty",
        palette: false,
        width: "full",
        os: "mac",
        theme: "light",
      });
      lightScene
        .expect(lightLink)
        .toHaveAttribute("aria-current", "true")
        .expect(darkLink)
        .toHaveAttribute("href", "?case=App%2Fempty")
        .expect(lightLink)
        .toHaveAttribute("href", "?case=App%2Fempty&theme=light")
        .expect(paletteLink)
        .toHaveAttribute("href", "?page=palette&theme=light");
    }).pipe(Effect.scoped, Effect.runSync);
  });
});
