import {
  COMMON_CATALOG,
  type CatalogEntry,
  type CommonListKey,
  type CommonParams,
  DEFAULT_LANGUAGE,
  LANGUAGE_LOCALES,
  LANGUAGES,
  type Language,
  LanguageCodes,
  PROMPT_CATALOG,
  SERVER_CATALOG,
  type ServerListKey,
  type ServerParams,
  WEB_CATALOG,
  type WebListKey,
  type WebParams,
} from "./catalog.generated";

export {
  DEFAULT_LANGUAGE,
  LANGUAGE_LOCALES,
  LANGUAGES,
  LanguageCodes,
  type CommonListKey,
  type CommonParams,
  type Language,
  type ServerListKey,
  type ServerParams,
  type WebListKey,
  type WebParams,
};

const languageSet: ReadonlySet<string> = new Set(LanguageCodes);

/** Type guard for a supported language code. */
export const isLanguage = (value: unknown): value is Language => typeof value === "string" && languageSet.has(value);

/** Picks the first supported language from BCP-47 preference tags, falling back to `DEFAULT_LANGUAGE`. */
export const resolveLanguage = (preferred: ReadonlyArray<string>): Language => {
  for (const tag of preferred) {
    const normalized = tag.trim().toLowerCase().replaceAll("_", "-");
    const named = (name: string | undefined) => LanguageCodes.find((code) => code.toLowerCase() === name);
    const match = named(normalized) ?? named(normalized.split("-")[0]);
    if (match !== undefined) return match;
  }
  return DEFAULT_LANGUAGE;
};

/** BCP-47 locale tag for `Intl` formatters. */
export const localeTag = (lang: Language): string => LANGUAGE_LOCALES[lang];

const pluralRulesCache = new Map<Language, Intl.PluralRules>();
const pluralRulesOf = (lang: Language): Intl.PluralRules => {
  let rules = pluralRulesCache.get(lang);
  if (rules === undefined) {
    rules = new Intl.PluralRules(localeTag(lang));
    pluralRulesCache.set(lang, rules);
  }
  return rules;
};

const interpolate = (template: string, params?: Record<string, string | number>): string =>
  template
    .replace(/\{\{/g, "\u0000")
    .replace(/\}\}/g, "\u0001")
    .replace(/\{([a-zA-Z][a-zA-Z0-9_]*)\}/g, (match, name: string) => {
      const value = params?.[name];
      return value === undefined ? match : String(value);
    })
    .replace(/\u0000/g, "{")
    .replace(/\u0001/g, "}");

const isList = (entry: CatalogEntry | undefined): entry is ReadonlyArray<string> => Array.isArray(entry);

const formatEntry = (lang: Language, entry: CatalogEntry, params?: Record<string, string | number>): string => {
  if (typeof entry === "string") return interpolate(entry, params);
  if (isList(entry)) return entry.join("\n");
  const count = typeof params?.count === "number" ? params.count : 0;
  return interpolate(entry[pluralRulesOf(lang).select(count)] ?? entry.other, params);
};

export type Translator<ParamsMap, ListKey extends string = never> = {
  <K extends keyof ParamsMap & string>(
    ...args: [ParamsMap[K]] extends [never] ? [key: K] : [key: K, params: ParamsMap[K]]
  ): string;
  readonly lang: Language;
  readonly locale: string;
  readonly list: (key: ListKey) => ReadonlyArray<string>;
};

const makeTranslator = <ParamsMap, ListKey extends string = never>(
  catalogs: Record<Language, Record<string, CatalogEntry>>,
  lang: Language,
): Translator<ParamsMap, ListKey> => {
  const dict = catalogs[lang];
  const fn = (key: string, params?: Record<string, string | number>): string => {
    const entry = dict[key];
    if (entry === undefined) return key;
    return formatEntry(lang, entry, params);
  };
  return Object.assign(fn, {
    lang,
    locale: localeTag(lang),
    list: (key: string) => {
      const entry = dict[key];
      return isList(entry) ? entry : [];
    },
  }) as Translator<ParamsMap, ListKey>;
};

export type CommonTranslator = Translator<CommonParams, CommonListKey>;
export type WebTranslator = Translator<WebParams, WebListKey>;
export type ServerTranslator = Translator<ServerParams, ServerListKey>;

/** Gives the translator into a language, which is made when first asked for. */
const translators = <ParamsMap, ListKey extends string>(catalogs: Record<Language, Record<string, CatalogEntry>>) => {
  const made = new Map<Language, Translator<ParamsMap, ListKey>>();
  return (lang: Language = DEFAULT_LANGUAGE): Translator<ParamsMap, ListKey> => {
    let translator = made.get(lang);
    if (translator === undefined) {
      translator = makeTranslator(catalogs, lang);
      made.set(lang, translator);
    }
    return translator;
  };
};

export const commonT = translators<CommonParams, CommonListKey>(COMMON_CATALOG);
export const webT = translators<WebParams, WebListKey>(WEB_CATALOG);
export const serverT = translators<ServerParams, ServerListKey>(SERVER_CATALOG);

/** The text of a part of a built-in prompt, by `<prompt>.<part>`, with its variables as they are written: `{branch}`. */
export const builtInPrompt = (lang: Language, key: string): string => PROMPT_CATALOG[lang][key] ?? "";
