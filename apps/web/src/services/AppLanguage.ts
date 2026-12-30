import { Stream } from "effect";
import { Component, Subscription, UiSchema } from "effect/ui";
import { DEFAULT_LANGUAGE, isLanguage, type Language, webT } from "@hiramake/i18n";
import { Language as LanguageSchema } from "@hiramake/protocol";
import { WindowBridge } from "@hiramake/protocol/window";
import { dataAttribute, rootAttribute } from "./rootAttribute";

/** The current UI language, as set on the page's root (`data-language`), falling back to `DEFAULT_LANGUAGE`. */
export const currentLanguage = (): Language => {
  if (typeof document === "undefined") return DEFAULT_LANGUAGE;
  const raw = document.documentElement.dataset[WindowBridge.dataset.language] ?? document.documentElement.lang;
  return raw !== undefined && isLanguage(raw) ? raw : DEFAULT_LANGUAGE;
};

/** Sets the page's language attribute (used by workbench and tests). */
export const setDocumentLanguage = (language: Language): void => {
  if (typeof document === "undefined") return;
  document.documentElement.lang = language;
  document.documentElement.dataset[WindowBridge.dataset.language] = language;
};

/** Translator for `web` + `common` strings in the given language, defaulting to `currentLanguage()`. */
export const t = (language?: Language) => webT(language ?? currentLanguage());

const AppLocaleMessage = UiSchema.TaggedEnum({
  Changed: { language: LanguageSchema },
});

/**
 * Headless provider sharing the active UI language (`Language`). Subscribes to `data-language` on the page's root
 * element (set by macOS `PageWindow.swift` or the workbench), so every component reading `AppLocale` re-renders
 * immediately when the language changes.
 */
export const AppLocale = Component.define({
  name: "AppLocale",
  model: LanguageSchema,
  message: AppLocaleMessage,
  shares: ({ model }) => model,
}).make({
  init: () => currentLanguage(),
  subscriptions: () =>
    typeof document === "undefined" || typeof MutationObserver === "undefined"
      ? []
      : [
          Subscription.make(
            "app-language",
            rootAttribute(dataAttribute(WindowBridge.dataset.language), currentLanguage).pipe(
              Stream.map((language) => AppLocaleMessage.Changed({ language })),
            ),
          ),
        ],
  update: {
    Changed: (_$, { language }) => language,
  },
});
