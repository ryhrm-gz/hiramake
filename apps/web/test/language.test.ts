import { describe, expect, test } from "bun:test";
import { DEFAULT_LANGUAGE } from "@hiramake/i18n";
import { Effect } from "effect";
import { HtmlLocator, HtmlPlay, HtmlScene } from "effect/ui/html/testing";
import { Locator, TestHost } from "effect/ui/testing";
import { LoggedOut } from "../src/components/app/LoggedOut";
import { WorktreeSetupBannerNoDeps } from "../src/components/app/WorktreeSetupBanner";
import { groupByDay } from "../src/components/app/lib/dayGroups";
import { agoLabel } from "../src/components/kit/lib/agoLabel";
import { clockTime } from "../src/components/kit/lib/clockTime";
import { AppLocale, currentLanguage, setDocumentLanguage } from "../src/services/AppLanguage";
import { setGlobal } from "./globals";

/** A fake document root and MutationObserver matching how `AppLocale` watches `data-language`. */
const makeDocumentRoot = () => {
  const dataset: { language?: string } = {};
  const documentElement = { lang: "", dataset };
  setGlobal("document", { documentElement });
  const root = { documentElement, dataset, changed: () => {} };
  setGlobal(
    "MutationObserver",
    class {
      constructor(listener: () => void) {
        root.changed = listener;
      }
      observe() {}
      disconnect() {}
    },
  );
  return root;
};

describe("currentLanguage and setDocumentLanguage", () => {
  test("falls back to DEFAULT_LANGUAGE without a document or with an unsupported language", () => {
    setGlobal("document", undefined);
    expect(currentLanguage()).toBe(DEFAULT_LANGUAGE);
    expect(DEFAULT_LANGUAGE).toBe("en");

    const root = makeDocumentRoot();
    expect(currentLanguage()).toBe("en");

    root.dataset.language = "fr";
    expect(currentLanguage()).toBe("en");
  });

  test("reads data-language, falls back to document lang, and updates both via setDocumentLanguage", () => {
    const root = makeDocumentRoot();

    root.documentElement.lang = "ja";
    expect(currentLanguage()).toBe("ja");

    setDocumentLanguage("en");
    expect(root.documentElement.lang).toBe("en");
    expect(root.dataset.language).toBe("en");
    expect(currentLanguage()).toBe("en");

    setDocumentLanguage("ja");
    expect(root.documentElement.lang).toBe("ja");
    expect(root.dataset.language).toBe("ja");
    expect(currentLanguage()).toBe("ja");
  });
});

describe("bilingual date and time formatting", () => {
  const NOW = "2026-12-27T10:00:00.000Z";

  test("agoLabel renders English and Japanese labels and respects currentLanguage", () => {
    const cases = [
      ["2026-12-27T09:59:30.000Z", "Just now", "たった今"],
      ["2026-12-27T09:45:00.000Z", "15 min ago", "15 分前"],
      ["2026-12-27T07:00:00.000Z", "3 hr ago", "3 時間前"],
      ["2026-12-26T00:00:00.000Z", "1 day ago", "1 日前"],
      ["2026-12-23T00:00:00.000Z", "4 days ago", "4 日前"],
      ["2026-12-20T00:00:00.000Z", "12/20", "12/20"],
    ] as const;

    for (const [at, en, ja] of cases) {
      expect(agoLabel(at, NOW, "en")).toBe(en);
      expect(agoLabel(at, NOW, "ja")).toBe(ja);
    }

    makeDocumentRoot();
    setDocumentLanguage("ja");
    expect(agoLabel("2026-12-27T09:45:00.000Z", NOW)).toBe("15 分前");
    setDocumentLanguage("en");
    expect(agoLabel("2026-12-27T09:45:00.000Z", NOW)).toBe("15 min ago");
  });

  test("groupByDay groups items under localized English and Japanese headings", () => {
    const entries = [
      { id: "today", at: "2026-12-27T09:30:00.000Z" },
      { id: "yesterday", at: "2026-12-26T08:00:00.000Z" },
      { id: "week", at: "2026-12-23T08:00:00.000Z" },
      { id: "month", at: "2026-12-10T08:00:00.000Z" },
      { id: "nov", at: "2026-11-15T08:00:00.000Z" },
      { id: "lastYear", at: "2025-12-15T08:00:00.000Z" },
    ] as const;

    const labelsOf = (language: "en" | "ja") =>
      groupByDay(entries, (item) => item.at, NOW, language).map(({ label, items }) => [
        label,
        items.map(({ id }) => id),
      ]);

    expect(labelsOf("en")).toEqual([
      ["Today", ["today"]],
      ["Yesterday", ["yesterday"]],
      ["Past 7 Days", ["week"]],
      ["Past 30 Days", ["month"]],
      ["November", ["nov"]],
      ["December 2025", ["lastYear"]],
    ]);

    expect(labelsOf("ja")).toEqual([
      ["今日", ["today"]],
      ["昨日", ["yesterday"]],
      ["過去 7 日間", ["week"]],
      ["過去 30 日間", ["month"]],
      ["11月", ["nov"]],
      ["2025年12月", ["lastYear"]],
    ]);
  });

  test("clockTime formats 12-hour time in English and 24-hour time in Japanese", () => {
    const evening = new Date(2026, 11, 27, 21, 30);
    expect(clockTime(evening, "en")).toMatch(/^9:30\s?PM$/);
    expect(clockTime(evening, "ja")).toBe("21:30");

    makeDocumentRoot();
    setDocumentLanguage("ja");
    expect(clockTime(evening)).toBe("21:30");
    setDocumentLanguage("en");
    expect(clockTime(evening)).toMatch(/^9:30\s?PM$/);
  });
});

describe("AppLocale live switching", () => {
  test("WorktreeSetupBanner re-renders immediately when AppLocale switches between en and ja", () => {
    Effect.gen(function* () {
      const running = yield* HtmlScene.make(WorktreeSetupBannerNoDeps, {
        setup: { status: "running", command: "bun install", output: "", error: null },
        connected: true,
        rerunning: false,
        dismissed: false,
      });

      running
        .shared(AppLocale, "en")
        .expect(HtmlLocator.role("status"))
        .toHaveText(/Setting up worktree…/)
        .shared(AppLocale, "ja")
        .expect(HtmlLocator.role("status"))
        .toHaveText(/Worktree をセットアップ中…/)
        .shared(AppLocale, "en")
        .expect(HtmlLocator.role("status"))
        .toHaveText(/Setting up worktree…/);

      const failed = yield* HtmlScene.make(WorktreeSetupBannerNoDeps, {
        setup: { status: "failed", command: "bun install", output: "boom", error: "exit 1" },
        connected: true,
        rerunning: false,
        dismissed: false,
      });

      failed
        .shared(AppLocale, "en")
        .expect(HtmlLocator.role("alert"))
        .toHaveText(/Worktree setup failed/)
        .expect(HtmlLocator.role("button", { name: "Re-run" }))
        .toExist()
        .expect(HtmlLocator.role("button", { name: "Dismiss setup error" }))
        .toExist()
        .expect(Locator.text("Show output"))
        .toExist()
        .shared(AppLocale, "ja")
        .expect(HtmlLocator.role("alert"))
        .toHaveText(/Worktree のセットアップに失敗しました/)
        .expect(HtmlLocator.role("button", { name: "再実行" }))
        .toExist()
        .expect(HtmlLocator.role("button", { name: "セットアップのエラーを閉じる" }))
        .toExist()
        .expect(Locator.text("出力を表示"))
        .toExist();
    }).pipe(Effect.scoped, Effect.runSync);
  });

  test("LoggedOut updates live when data-language changes via AppLocale subscription", () =>
    Effect.gen(function* () {
      const root = makeDocumentRoot();
      setDocumentLanguage("en");

      const play = yield* HtmlPlay.make(LoggedOut, {});
      yield* play.expect(HtmlLocator.role("heading", { name: "Not connected to hiramake" })).toExist();
      yield* play
        .expect(Locator.text('Choose "Open hiramake" from the hiramake icon in the menu bar.'))
        .toExist();

      setDocumentLanguage("ja");
      root.changed();
      yield* play.expect(HtmlLocator.role("heading", { name: "hiramake に接続していません" })).toExist();
      yield* play
        .expect(Locator.text("メニューバーの hiramake アイコンから「hiramake を開く」を選択してください。"))
        .toExist();

      setDocumentLanguage("en");
      root.changed();
      yield* play.expect(HtmlLocator.role("heading", { name: "Not connected to hiramake" })).toExist();
    }).pipe(Effect.scoped, Effect.provide(TestHost.layer()), Effect.runPromise));
});
