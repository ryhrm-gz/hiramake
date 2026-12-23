import { expect, test } from "bun:test";
import { Effect } from "effect";
import { ConfirmRemoveProject, CopyText } from "../src/renderer/services/Commands";
import { applyTheme, loadPreferences, SavePreferences } from "../src/renderer/services/PreferencesStore";
import { defaultPreferences } from "../src/renderer/state/Preferences";
import { memoryStorage, setGlobal } from "./globals";

test("confirming and copying use the browser's own dialog and clipboard", async () => {
  const copied: Array<string> = [];
  const asked: Array<string> = [];
  setGlobal("confirm", (text: string) => {
    asked.push(text);
    return true;
  });
  setGlobal("navigator", { clipboard: { writeText: async (text: string) => void copied.push(text) } });

  const confirm = ConfirmRemoveProject.make({ name: "hiramake" }).effect.pipe(
    Effect.provide(ConfirmRemoveProject.layer),
    Effect.runPromise,
  );
  expect(await confirm).toBe(true);
  expect(asked).toEqual([expect.stringMatching(/^プロジェクト「hiramake」を削除しますか？\n\n/)]);

  const copy = CopyText.make({ text: "/repo" }).effect.pipe(Effect.provide(CopyText.layer));
  expect(await Effect.runPromise(copy)).toEqual({ text: "/repo" });
  expect(copied).toEqual(["/repo"]);

  const failure = { _tag: "CommandError", message: "テキストをコピーできませんでした" };
  setGlobal("navigator", { clipboard: { writeText: () => Promise.reject(new Error("not allowed")) } });
  expect(await Effect.runPromise(Effect.flip(copy))).toMatchObject(failure);
  // Over plain HTTP, other than from this machine, a browser has no clipboard.
  setGlobal("navigator", {});
  expect(await Effect.runPromise(Effect.flip(copy))).toMatchObject(failure);
});

test("saved preferences are there at the next start, and set the theme of the page", async () => {
  const items = memoryStorage();
  const style = { colorScheme: "" };
  setGlobal("document", { documentElement: { style } });

  expect(loadPreferences()).toEqual(defaultPreferences);
  const preferences = { ...defaultPreferences, theme: "dark" as const };
  await SavePreferences.make({ preferences }).effect.pipe(Effect.provide(SavePreferences.layer), Effect.runPromise);
  expect(loadPreferences()).toEqual(preferences);
  expect(style.colorScheme).toBe("dark");

  applyTheme("system");
  expect(style.colorScheme).toBe("light dark");

  for (const key of items.keys()) items.set(key, "{broken");
  expect(loadPreferences()).toEqual(defaultPreferences);
});
