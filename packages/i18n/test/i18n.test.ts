import { describe, expect, test } from "bun:test";
import {
  generateCatalogTs,
  generatePromptsSwift,
  generateStringsSwift,
  loadLocales,
  promptsSwiftTarget,
  swiftTarget,
  tsTarget,
  validateLocales,
  validatePrompts,
  type LoadedLocales,
} from "../generate";
import {
  builtInPrompt,
  commonT,
  DEFAULT_LANGUAGE,
  isLanguage,
  LANGUAGES,
  resolveLanguage,
  serverT,
  webT,
} from "../src/index";

describe("@hiramake/i18n", () => {
  test("generated TypeScript and Swift catalogs match locales/ (bun run i18n writes them)", async () => {
    const loaded = await loadLocales();
    expect(await Bun.file(tsTarget).text()).toBe(generateCatalogTs(loaded));
    expect(await Bun.file(swiftTarget).text()).toBe(generateStringsSwift(loaded));
    expect(await Bun.file(promptsSwiftTarget).text()).toBe(generatePromptsSwift(loaded));
  });

  test("resolveLanguage matches exact and primary BCP-47 tags and falls back to English", () => {
    expect(resolveLanguage(["ja-JP", "en-US"])).toBe("ja");
    expect(resolveLanguage(["ja"])).toBe("ja");
    expect(resolveLanguage(["en-GB", "ja-JP"])).toBe("en");
    expect(resolveLanguage(["fr-FR", "de-DE"])).toBe(DEFAULT_LANGUAGE);
    expect(resolveLanguage([])).toBe(DEFAULT_LANGUAGE);
    expect(isLanguage("en")).toBe(true);
    expect(isLanguage("ja")).toBe(true);
    expect(isLanguage("fr")).toBe(false);
  });

  test("LANGUAGES exposes each language in its own script", () => {
    expect(LANGUAGES.map((l) => [l.code, l.name])).toEqual([
      ["en", "English"],
      ["ja", "日本語"],
    ]);
  });

  test("interpolates placeholders and applies CLDR plural rules per language", () => {
    const enWeb = webT("en");
    const jaWeb = webT("ja");
    expect(enWeb("pr.changedFiles", { count: 1 })).toBe("1 file");
    expect(enWeb("pr.changedFiles", { count: 3 })).toBe("3 files");
    expect(jaWeb("pr.changedFiles", { count: 1 })).toBe("1 ファイル");
    expect(jaWeb("pr.changedFiles", { count: 3 })).toBe("3 ファイル");
    expect(commonT("en")("common.newThread")).toBe("New Thread");
    expect(commonT("ja")("common.newThread")).toBe("新しいスレッド");
    expect(serverT("ja")("gitPrompt.commitTitle")).toBe("コミット");
  });

  test("validateLocales rejects missing keys and mismatched placeholders", () => {
    const valid: LoadedLocales = {
      languages: [
        { code: "en", name: "English", locale: "en-US", pluralRule: "one-other" },
        { code: "ja", name: "日本語", locale: "ja-JP", pluralRule: "other-only" },
      ],
      catalogs: {
        en: { common: { "app.hi": "Hello {name}" }, macos: {}, ios: {}, web: {}, server: {} },
        ja: { common: { "app.hi": "こんにちは {name}" }, macos: {}, ios: {}, web: {}, server: {} },
      },
      prompts: {},
    };
    expect(() => validateLocales(valid)).not.toThrow();

    const missingKey: LoadedLocales = {
      ...valid,
      catalogs: {
        ...valid.catalogs,
        ja: { common: {}, macos: {}, ios: {}, web: {}, server: {} },
      },
    };
    expect(() => validateLocales(missingKey)).toThrow("Missing keys");

    const badPlaceholder: LoadedLocales = {
      ...valid,
      catalogs: {
        ...valid.catalogs,
        ja: { common: { "app.hi": "こんにちは {who}" }, macos: {}, ios: {}, web: {}, server: {} },
      },
    };
    expect(() => validateLocales(badPlaceholder)).toThrow("Placeholder mismatch");
  });

  test("the prompts keep their variables, and every language has the same ones", () => {
    expect(builtInPrompt("en", "createPullRequest.text")).toContain("gh pr create --base {base} ");
    expect(builtInPrompt("ja", "commitAndPush.text")).toContain("@{upstream}");

    const languages: LoadedLocales["languages"] = [
      { code: "en", name: "English", locale: "en-US", pluralRule: "one-other" },
      { code: "ja", name: "日本語", locale: "ja-JP", pluralRule: "other-only" },
    ];
    const check = (ja: Record<string, string>) => () =>
      validatePrompts({ languages, prompts: { en: { "push.text": "Push {branch}" }, ja } });
    expect(check({ "push.text": "{branch} をプッシュ" })).not.toThrow();
    expect(check({})).toThrow("Missing prompts");
    expect(check({ "push.text": "{base} をプッシュ" })).toThrow("Placeholder mismatch");
  });
});
