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
  type PluralCategory,
  type PluralEntry,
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
export const isLanguage = (value: unknown): value is Language =>
  typeof value === "string" && languageSet.has(value);

/** Picks the first supported language from BCP-47 preference tags, falling back to `DEFAULT_LANGUAGE`. */
export const resolveLanguage = (preferred: ReadonlyArray<string>): Language => {
  for (const tag of preferred) {
    const normalized = tag.trim().toLowerCase().replace(/_/g, "-");
    if (normalized === "") continue;
    const exact = LanguageCodes.find((code) => code.toLowerCase() === normalized);
    if (exact !== undefined) return exact;
    const primary = normalized.split("-")[0];
    if (primary !== undefined) {
      const match = LanguageCodes.find((code) => code.toLowerCase() === primary);
      if (match !== undefined) return match;
    }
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

const formatEntry = (
  lang: Language,
  entry: CatalogEntry,
  params?: Record<string, string | number>,
): string => {
  if (typeof entry === "string") return interpolate(entry, params);
  if (Array.isArray(entry)) return entry.join("\n");
  const plural = entry as PluralEntry;
  const count = typeof params?.count === "number" ? params.count : 0;
  const category = pluralRulesOf(lang).select(count) as PluralCategory;
  const chosen = plural[category] ?? plural.other;
  return interpolate(chosen, params);
};

export type Translator<ParamsMap, ListKey extends string = never> = {
  <K extends keyof ParamsMap & string>(
    ...args: [ParamsMap[K]] extends [never] ? [key: K] : [key: K, params: ParamsMap[K]]
  ): string;
  readonly lang: Language;
  readonly locale: string;
  readonly list: [ListKey] extends [never] ? never : (key: ListKey) => ReadonlyArray<string>;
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
    list: ((key: string) => {
      const entry = dict[key];
      return Array.isArray(entry) ? entry : [];
    }) as unknown as Translator<ParamsMap, ListKey>["list"],
  }) as Translator<ParamsMap, ListKey>;
};

export type CommonTranslator = Translator<CommonParams, CommonListKey>;
export type WebTranslator = Translator<WebParams, WebListKey>;
export type ServerTranslator = Translator<ServerParams, ServerListKey>;

const commonCache = new Map<Language, CommonTranslator>();
const webCache = new Map<Language, WebTranslator>();
const serverCache = new Map<Language, ServerTranslator>();

export const commonT = (lang: Language = DEFAULT_LANGUAGE): CommonTranslator => {
  let cached = commonCache.get(lang);
  if (cached === undefined) {
    cached = makeTranslator<CommonParams, CommonListKey>(COMMON_CATALOG, lang);
    commonCache.set(lang, cached);
  }
  return cached;
};

export const webT = (lang: Language = DEFAULT_LANGUAGE): WebTranslator => {
  let cached = webCache.get(lang);
  if (cached === undefined) {
    cached = makeTranslator<WebParams, WebListKey>(WEB_CATALOG, lang);
    webCache.set(lang, cached);
  }
  return cached;
};

export const serverT = (lang: Language = DEFAULT_LANGUAGE): ServerTranslator => {
  let cached = serverCache.get(lang);
  if (cached === undefined) {
    cached = makeTranslator<ServerParams, ServerListKey>(SERVER_CATALOG, lang);
    serverCache.set(lang, cached);
  }
  return cached;
};

/** The text of a part of a built-in prompt, by `<prompt>.<part>`, with its variables as they are written: `{branch}`. */
export const builtInPrompt = (lang: Language, key: string): string => PROMPT_CATALOG[lang][key] ?? "";
