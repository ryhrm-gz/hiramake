import { DEFAULT_LANGUAGE, type Language, resolveLanguage, serverT, type ServerTranslator } from "@hiramake/i18n";

let current: Language =
  process.env.HIRAMAKE_LANGUAGE === undefined ? DEFAULT_LANGUAGE : resolveLanguage([process.env.HIRAMAKE_LANGUAGE]);
delete process.env.HIRAMAKE_LANGUAGE;

/** The active display language of the server. */
export const getServerLanguage = (): Language => current;

/** Updates the active display language of the server (called by `PUT /host/language`). */
export const setServerLanguage = (language: Language): void => {
  current = language;
};

/** Translator for the server's active language (or an explicit one). */
export const serverMessages = (lang: Language = current): ServerTranslator => serverT(lang);
