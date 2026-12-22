import { Effect, Option, Schema } from "effect";
import { Command } from "effect/ui";
import { defaultPreferences, Preferences, type Theme } from "../state/Preferences";
import { DesktopBridge } from "./DesktopBridge";

const STORAGE_KEY = "hiramake:preferences";

const PreferencesJson = Schema.fromJsonString(Preferences);
const decode = Schema.decodeUnknownOption(PreferencesJson);
const encode = Schema.encodeSync(PreferencesJson);

/** The saved preferences, or the defaults when none are saved or they don't parse. */
export const loadPreferences = (): Preferences =>
  Option.getOrElse(decode(localStorage.getItem(STORAGE_KEY)), () => defaultPreferences);

/** Sets the page's `color-scheme`, which every `light-dark()` color follows. */
export const applyTheme = (theme: Theme): void => {
  document.documentElement.style.colorScheme = theme === "system" ? "light dark" : theme;
};

/** Keeps the preferences for the next start, and draws the page and the window in their theme. */
export class SavePreferences extends Command.Service<SavePreferences>()("hiramake/desktop/SavePreferences", {
  args: { preferences: Preferences },
}) {
  static readonly layer = this.toLayer(
    Effect.gen(function* () {
      const bridge = yield* DesktopBridge;
      return ({ preferences }) =>
        Effect.sync(() => {
          localStorage.setItem(STORAGE_KEY, encode(preferences));
          applyTheme(preferences.theme);
        }).pipe(Effect.andThen(bridge.setTheme(preferences.theme)));
    }),
  );
}
