/**
 * Validates `packages/i18n/locales/` and generates:
 *   1. `packages/i18n/src/catalog.generated.ts` (typed TypeScript catalogs for web, server, protocol)
 *   2. `apps/macos/Sources/HiramakeCore/Strings.swift` (typed Swift `AppLanguage` and `Strings` for macOS and iOS)
 *   3. `apps/macos/Sources/HiramakeCore/BuiltInPrompts.swift` (the built-in prompts, which the settings show)
 */
import { basename, join } from "node:path";

export type PluralCategory = "zero" | "one" | "two" | "few" | "many" | "other";
export type PluralRule = "one-other" | "other-only" | "one-other-zero" | "slavic";

export interface LanguageMeta {
  readonly code: string;
  readonly name: string;
  readonly locale: string;
  readonly pluralRule: PluralRule;
}

export type PluralEntry = Partial<Record<PluralCategory, string>> & { readonly other: string };
export type CatalogEntry = string | PluralEntry | ReadonlyArray<string>;
export type Namespace = "common" | "macos" | "ios" | "web" | "server";
export type LocaleCatalog = Record<Namespace, Record<string, CatalogEntry>>;

/** The text of each part of the built-in prompts, by `<prompt>.<part>`. */
export type PromptCatalog = Record<string, string>;

export interface LoadedLocales {
  readonly languages: ReadonlyArray<LanguageMeta>;
  readonly catalogs: Record<string, LocaleCatalog>;
  readonly prompts: Record<string, PromptCatalog>;
}

const NAMESPACES: ReadonlyArray<Namespace> = ["common", "macos", "ios", "web", "server"];
const PLURAL_CATEGORIES: ReadonlySet<string> = new Set<PluralCategory>(["zero", "one", "two", "few", "many", "other"]);
const PLURAL_RULES: ReadonlySet<string> = new Set<PluralRule>(["one-other", "other-only", "one-other-zero", "slavic"]);
const KEY_PATTERN = /^[a-z][a-zA-Z0-9]*\.[a-z][a-zA-Z0-9]*$/;
const PLACEHOLDER_PATTERN = /(?<!\{)\{([a-zA-Z][a-zA-Z0-9_]*)\}(?!\})/g;

const SWIFT_KEYWORDS = new Set([
  "associatedtype",
  "class",
  "deinit",
  "enum",
  "extension",
  "fileprivate",
  "func",
  "import",
  "init",
  "inout",
  "internal",
  "let",
  "open",
  "operator",
  "private",
  "precedencegroup",
  "protocol",
  "public",
  "rethrows",
  "static",
  "struct",
  "subscript",
  "typealias",
  "var",
  "break",
  "case",
  "catch",
  "continue",
  "default",
  "defer",
  "do",
  "else",
  "fallthrough",
  "for",
  "guard",
  "if",
  "in",
  "repeat",
  "return",
  "throw",
  "switch",
  "where",
  "while",
  "as",
  "false",
  "is",
  "nil",
  "self",
  "Self",
  "super",
  "throws",
  "true",
  "try",
  "any",
  "some",
]);

export const localesDir = join(import.meta.dir, "locales");
export const tsTarget = join(import.meta.dir, "src/catalog.generated.ts");
export const swiftTarget = join(import.meta.dir, "../../apps/macos/Sources/HiramakeCore/Strings.swift");
export const promptsSwiftTarget = join(import.meta.dir, "../../apps/macos/Sources/HiramakeCore/BuiltInPrompts.swift");

export const extractPlaceholders = (text: string): Array<string> => {
  const names = new Set<string>();
  const stripped = text.replace(/\{\{|\}\}/g, "");
  for (const match of stripped.matchAll(PLACEHOLDER_PATTERN)) {
    names.add(match[1]!);
  }
  return [...names].sort();
};

const isPluralEntry = (value: unknown): value is PluralEntry =>
  typeof value === "object" && value !== null && !Array.isArray(value);

const entryKind = (value: CatalogEntry): "string" | "plural" | "list" =>
  typeof value === "string" ? "string" : Array.isArray(value) ? "list" : "plural";

const validateEntry = (lang: string, ns: Namespace, key: string, value: unknown): CatalogEntry => {
  if (!KEY_PATTERN.test(key)) {
    throw new Error(`[i18n] Invalid key "${key}" in ${lang}/${ns}.json (expected "section.name" in camelCase)`);
  }
  if (typeof value === "string") {
    if (value.length === 0) throw new Error(`[i18n] Empty string for "${key}" in ${lang}/${ns}.json`);
    return value;
  }
  if (Array.isArray(value)) {
    if (value.length === 0 || !value.every((item) => typeof item === "string" && item.length > 0)) {
      throw new Error(`[i18n] List entry "${key}" in ${lang}/${ns}.json must be a non-empty array of strings`);
    }
    return value;
  }
  if (isPluralEntry(value)) {
    const entries = Object.entries(value);
    if (
      typeof (value as Record<string, unknown>).other !== "string" ||
      (value as Record<string, unknown>).other === ""
    ) {
      throw new Error(`[i18n] Plural entry "${key}" in ${lang}/${ns}.json must include a non-empty "other" form`);
    }
    for (const [cat, text] of entries) {
      if (!PLURAL_CATEGORIES.has(cat)) {
        throw new Error(`[i18n] Unknown plural category "${cat}" for "${key}" in ${lang}/${ns}.json`);
      }
      if (typeof text !== "string" || text.length === 0) {
        throw new Error(`[i18n] Plural form "${cat}" for "${key}" in ${lang}/${ns}.json must be a non-empty string`);
      }
    }
    return value;
  }
  throw new Error(`[i18n] Unsupported entry type for "${key}" in ${lang}/${ns}.json`);
};

const entryPlaceholders = (entry: CatalogEntry): Array<string> => {
  if (typeof entry === "string") return extractPlaceholders(entry);
  if (Array.isArray(entry)) return [];
  const all = new Set<string>(["count"]);
  for (const text of Object.values(entry)) {
    if (text === undefined) continue;
    for (const p of extractPlaceholders(text)) all.add(p);
  }
  return [...all].sort();
};

export const validateLocales = (loaded: LoadedLocales): void => {
  const { languages, catalogs } = loaded;
  if (languages.length === 0) throw new Error("[i18n] languages.json must not be empty");
  const seenCodes = new Set<string>();
  for (const lang of languages) {
    if (!lang.code || !lang.name || !lang.locale) {
      throw new Error(`[i18n] Invalid language entry: ${JSON.stringify(lang)}`);
    }
    if (!PLURAL_RULES.has(lang.pluralRule)) {
      throw new Error(`[i18n] Invalid pluralRule "${lang.pluralRule}" for language "${lang.code}"`);
    }
    if (seenCodes.has(lang.code)) throw new Error(`[i18n] Duplicate language code "${lang.code}"`);
    seenCodes.add(lang.code);
  }
  if (!seenCodes.has("en")) throw new Error('[i18n] Base language "en" must be present in languages.json');

  const base = catalogs.en!;
  // Ensure no key collisions between `common` and any specific namespace
  for (const ns of ["macos", "ios", "web", "server"] as const) {
    for (const key of Object.keys(base[ns])) {
      if (key in base.common) {
        throw new Error(`[i18n] Key "${key}" exists in both common.json and ${ns}.json`);
      }
    }
  }

  // The apps have both in one place (`swiftCatalog`).
  for (const key of Object.keys(base.ios)) {
    if (key in base.macos) throw new Error(`[i18n] Key "${key}" exists in both macos.json and ios.json`);
  }

  for (const { code } of languages) {
    const cat = catalogs[code];
    if (cat === undefined) throw new Error(`[i18n] Missing catalog for language "${code}"`);
    for (const ns of NAMESPACES) {
      const baseKeys = Object.keys(base[ns]).sort();
      const langKeys = Object.keys(cat[ns]).sort();
      const baseSet = new Set(baseKeys);
      const langSet = new Set(langKeys);
      const missing = baseKeys.filter((k) => !langSet.has(k));
      const extra = langKeys.filter((k) => !baseSet.has(k));
      if (missing.length > 0) {
        throw new Error(`[i18n] Missing keys in ${code}/${ns}.json: ${missing.join(", ")}`);
      }
      if (extra.length > 0) {
        throw new Error(`[i18n] Extra keys in ${code}/${ns}.json: ${extra.join(", ")}`);
      }
      for (const key of baseKeys) {
        const baseEntry = base[ns][key]!;
        const langEntry = cat[ns][key]!;
        const bKind = entryKind(baseEntry);
        const lKind = entryKind(langEntry);
        if (bKind !== lKind) {
          throw new Error(
            `[i18n] Entry kind mismatch for "${key}" in ${code}/${ns}.json: expected ${bKind}, got ${lKind}`,
          );
        }
        if (bKind === "string") {
          const bp = extractPlaceholders(baseEntry as string);
          const lp = extractPlaceholders(langEntry as string);
          if (bp.join(",") !== lp.join(",")) {
            throw new Error(
              `[i18n] Placeholder mismatch for "${key}" in ${code}/${ns}.json: expected [${bp.join(", ")}], got [${lp.join(", ")}]`,
            );
          }
        } else if (bKind === "plural") {
          const bp = entryPlaceholders(baseEntry);
          const lp = entryPlaceholders(langEntry);
          const bpOther = bp.filter((p) => p !== "count");
          const lpOther = lp.filter((p) => p !== "count");
          if (bpOther.join(",") !== lpOther.join(",")) {
            throw new Error(
              `[i18n] Plural placeholder mismatch for "${key}" in ${code}/${ns}.json: expected [${bpOther.join(", ")}], got [${lpOther.join(", ")}]`,
            );
          }
        }
      }
    }
  }
};

/** Every language has the same parts, with the same variables in each. */
export const validatePrompts = ({ languages, prompts }: Pick<LoadedLocales, "languages" | "prompts">): void => {
  const base = prompts.en!;
  for (const { code } of languages) {
    const own = prompts[code] ?? {};
    const missing = Object.keys(base).filter((key) => !(key in own));
    const extra = Object.keys(own).filter((key) => !(key in base));
    if (missing.length > 0) throw new Error(`[i18n] Missing prompts in ${code}/prompts: ${missing.join(", ")}`);
    if (extra.length > 0) throw new Error(`[i18n] Extra prompts in ${code}/prompts: ${extra.join(", ")}`);
    for (const [key, text] of Object.entries(own)) {
      if (!KEY_PATTERN.test(key)) {
        throw new Error(`[i18n] Invalid prompt file "${code}/prompts/${key}.md" (expected "<prompt>.<part>.md")`);
      }
      if (text === "") throw new Error(`[i18n] Empty prompt "${code}/prompts/${key}.md"`);
      const expected = extractPlaceholders(base[key]!).join(", ");
      const found = extractPlaceholders(text).join(", ");
      if (expected !== found) {
        throw new Error(
          `[i18n] Placeholder mismatch in ${code}/prompts/${key}.md: expected [${expected}], got [${found}]`,
        );
      }
    }
  }
};

const loadPrompts = async (dir: string): Promise<PromptCatalog> => {
  const files = [...new Bun.Glob("*.md").scanSync(dir)].sort();
  return Object.fromEntries(
    await Promise.all(
      files.map(async (file) => [basename(file, ".md"), (await Bun.file(join(dir, file)).text()).trim()]),
    ),
  );
};

export const loadLocales = async (dir: string = localesDir): Promise<LoadedLocales> => {
  const languages = (await Bun.file(join(dir, "languages.json")).json()) as Array<LanguageMeta>;
  const catalogs: Record<string, LocaleCatalog> = {};
  for (const { code } of languages) {
    const entries = await Promise.all(
      NAMESPACES.map(async (ns) => {
        const raw = (await Bun.file(join(dir, code, `${ns}.json`)).json()) as Record<string, unknown>;
        const validated: Record<string, CatalogEntry> = {};
        for (const [k, v] of Object.entries(raw)) {
          validated[k] = validateEntry(code, ns, k, v);
        }
        return [ns, validated] as const;
      }),
    );
    catalogs[code] = Object.fromEntries(entries) as LocaleCatalog;
  }
  const prompts = Object.fromEntries(
    await Promise.all(
      languages.map(async ({ code }) => [code, await loadPrompts(join(dir, code, "prompts"))] as const),
    ),
  );
  const loaded: LoadedLocales = { languages, catalogs, prompts };
  validateLocales(loaded);
  validatePrompts(loaded);
  return loaded;
};

const paramsTypeFor = (entry: CatalogEntry): string => {
  if (typeof entry === "string") {
    const ps = extractPlaceholders(entry);
    if (ps.length === 0) return "never";
    return `{ ${ps.map((p) => `readonly ${p}: string | number`).join("; ")} }`;
  }
  if (Array.isArray(entry)) return "never";
  const ps = entryPlaceholders(entry);
  return `{ ${ps.map((p) => `readonly ${p}: ${p === "count" ? "number" : "string | number"}`).join("; ")} }`;
};

const emitMergedCatalog = (
  loaded: LoadedLocales,
  namespaces: ReadonlyArray<Namespace>,
  typeName: string,
  listTypeName: string,
  constName: string,
): string => {
  const baseMerged: Record<string, CatalogEntry> = {};
  for (const ns of namespaces) Object.assign(baseMerged, loaded.catalogs.en![ns]);
  const sortedKeys = Object.keys(baseMerged).sort();

  const textKeys = sortedKeys.filter((k) => !Array.isArray(baseMerged[k]));
  const listKeys = sortedKeys.filter((k) => Array.isArray(baseMerged[k]));

  const paramLines = textKeys.map((k) => `  readonly ${JSON.stringify(k)}: ${paramsTypeFor(baseMerged[k]!)};`);
  const listType = listKeys.length === 0 ? "never" : listKeys.map((k) => JSON.stringify(k)).join(" | ");

  const langBlocks = loaded.languages.map(({ code }) => {
    const merged: Record<string, CatalogEntry> = {};
    for (const ns of namespaces) Object.assign(merged, loaded.catalogs[code]![ns]);
    const ordered: Record<string, CatalogEntry> = {};
    for (const k of sortedKeys) ordered[k] = merged[k]!;
    return `  ${JSON.stringify(code)}: ${JSON.stringify(ordered, null, 2).replace(/\n/g, "\n  ")}`;
  });

  return `export interface ${typeName} {
${paramLines.join("\n")}
}

export type ${listTypeName} = ${listType};

export const ${constName}: Record<Language, Record<string, CatalogEntry>> = {
${langBlocks.join(",\n")}
};`;
};

export const generateCatalogTs = (loaded: LoadedLocales): string => {
  const langsJson = JSON.stringify(
    loaded.languages.map(({ code, name, locale }) => ({ code, name, locale })),
    null,
    2,
  );
  const codesUnion = loaded.languages.map(({ code }) => JSON.stringify(code)).join(" | ");
  const codesTuple = `[${loaded.languages.map(({ code }) => JSON.stringify(code)).join(", ")}]`;
  const localeMap = loaded.languages
    .map(({ code, locale }) => `  ${JSON.stringify(code)}: ${JSON.stringify(locale)}`)
    .join(",\n");

  return `// Written by \`packages/i18n/generate.ts\` from \`packages/i18n/locales/\`. Do not edit by hand.

export type PluralCategory = "zero" | "one" | "two" | "few" | "many" | "other";
export type PluralEntry = Partial<Record<PluralCategory, string>> & { readonly other: string };
export type CatalogEntry = string | PluralEntry | ReadonlyArray<string>;

export const LANGUAGES = ${langsJson} as const;

export type Language = ${codesUnion};

export const LanguageCodes: readonly [Language, ...Array<Language>] = ${codesTuple} as const;

export const DEFAULT_LANGUAGE: Language = "en";

export const LANGUAGE_LOCALES: Record<Language, string> = {
${localeMap}
};

${emitMergedCatalog(loaded, ["common"], "CommonParams", "CommonListKey", "COMMON_CATALOG")}

${emitMergedCatalog(loaded, ["common", "web"], "WebParams", "WebListKey", "WEB_CATALOG")}

${emitMergedCatalog(loaded, ["common", "server"], "ServerParams", "ServerListKey", "SERVER_CATALOG")}

/** The built-in prompts, by \`<prompt>.<part>\`. */
export const PROMPT_CATALOG: Record<Language, Record<string, string>> = ${JSON.stringify(loaded.prompts, null, 2)};
`;
};

const swiftCaseName = (code: string): string => code.replace(/-([a-zA-Z])/g, (_, ch: string) => ch.toUpperCase());

const swiftIdent = (name: string): string => (SWIFT_KEYWORDS.has(name) ? `\`${name}\`` : name);

const swiftTypeName = (section: string): string => section[0]!.toUpperCase() + section.slice(1);

const swiftStringLiteral = (template: string, allowedParams: ReadonlySet<string>): string => {
  // Replace escaped braces temporarily, then convert {param} to Swift interpolation.
  let out = "";
  let i = 0;
  while (i < template.length) {
    const ch = template[i]!;
    if (ch === "{" && template[i + 1] === "{") {
      out += "{";
      i += 2;
      continue;
    }
    if (ch === "}" && template[i + 1] === "}") {
      out += "}";
      i += 2;
      continue;
    }
    if (ch === "{") {
      const end = template.indexOf("}", i + 1);
      if (end !== -1) {
        const name = template.slice(i + 1, end);
        if (allowedParams.has(name)) {
          out += `\\(${swiftIdent(name)})`;
          i = end + 1;
          continue;
        }
      }
    }
    if (ch === "\\") out += "\\\\";
    else if (ch === '"') out += '\\"';
    else if (ch === "\n") out += "\\n";
    else if (ch === "\r") out += "\\r";
    else if (ch === "\t") out += "\\t";
    else out += ch;
    i += 1;
  }
  return `"${out}"`;
};

const emitPluralHelper = (languages: ReadonlyArray<LanguageMeta>): string => {
  const cases = languages.map(({ code, pluralRule }) => {
    const c = swiftCaseName(code);
    switch (pluralRule) {
      case "other-only":
        return `    case .${c}: .other`;
      case "one-other":
        return `    case .${c}: count == 1 ? .one : .other`;
      case "one-other-zero":
        return `    case .${c}: (count == 0 || count == 1) ? .one : .other`;
      case "slavic":
        return `    case .${c}:
      let mod10 = abs(count) % 10
      let mod100 = abs(count) % 100
      if mod10 == 1 && mod100 != 11 { return .one }
      if (2...4).contains(mod10) && !(12...14).contains(mod100) { return .few }
      return .many`;
    }
  });
  return `  enum PluralCategory { case zero, one, two, few, many, other }

  func pluralCategory(for count: Int) -> PluralCategory {
    switch self {
${cases.join("\n")}
    }
  }`;
};

/** What the two apps have in Swift. */
const swiftCatalog = ({ common, macos, ios }: LocaleCatalog): Record<string, CatalogEntry> => ({
  ...common,
  ...macos,
  ...ios,
});

export const generateStringsSwift = (loaded: LoadedLocales): string => {
  const { languages, catalogs } = loaded;
  const mergedBase: Record<string, CatalogEntry> = swiftCatalog(catalogs.en!);

  // Group keys by section (part before ".")
  const sections = new Map<string, Array<string>>();
  for (const key of Object.keys(mergedBase).sort()) {
    const [section, member] = key.split(".") as [string, string];
    const list = sections.get(section) ?? [];
    list.push(member);
    sections.set(section, list);
  }

  const sectionNames = [...sections.keys()].sort();

  const enumCases = languages.map(({ code }) => `  case ${swiftCaseName(code)} = ${JSON.stringify(code)}`).join("\n");
  const nameCases = languages
    .map(({ code, name }) => `    case .${swiftCaseName(code)}: ${swiftStringLiteral(name, new Set())}`)
    .join("\n");
  const localeCases = languages
    .map(({ code, locale }) => `    case .${swiftCaseName(code)}: ${swiftStringLiteral(locale, new Set())}`)
    .join("\n");

  const sectionProps = sectionNames
    .map((sec) => `  public var ${swiftIdent(sec)}: ${swiftTypeName(sec)} { ${swiftTypeName(sec)}(language) }`)
    .join("\n");

  const sectionStructs = sectionNames.map((sec) => {
    const members = sections.get(sec)!;
    const memberDecls = members.map((member) => {
      const key = `${sec}.${member}`;
      const baseEntry = mergedBase[key]!;
      const kind = entryKind(baseEntry);

      if (kind === "list") {
        const cases = languages.map(({ code }) => {
          const vals = swiftCatalog(catalogs[code]!)[key] as ReadonlyArray<string>;
          const items = vals.map((v) => swiftStringLiteral(v, new Set())).join(", ");
          return `      case .${swiftCaseName(code)}: [${items}]`;
        });
        return `    public var ${swiftIdent(member)}: [String] {
      switch _language {
${cases.join("\n")}
      }
    }`;
      }

      if (kind === "string") {
        const params = extractPlaceholders(baseEntry as string);
        const paramSet = new Set(params);
        const cases = languages.map(({ code }) => {
          const val = swiftCatalog(catalogs[code]!)[key] as string;
          return `      case .${swiftCaseName(code)}: ${swiftStringLiteral(val, paramSet)}`;
        });
        if (params.length === 0) {
          return `    public var ${swiftIdent(member)}: String {
      switch _language {
${cases.join("\n")}
      }
    }`;
        }
        const sig = params.map((p) => `${swiftIdent(p)}: String`).join(", ");
        return `    public func ${swiftIdent(member)}(${sig}) -> String {
      switch _language {
${cases.join("\n")}
      }
    }`;
      }

      // plural
      const params = entryPlaceholders(baseEntry);
      const paramSet = new Set(params);
      const otherParams = params.filter((p) => p !== "count");
      const sig = ["count: Int", ...otherParams.map((p) => `${swiftIdent(p)}: String`)].join(", ");
      const cases = languages.map(({ code }) => {
        const entry = swiftCatalog(catalogs[code]!)[key] as PluralEntry;
        const cats = (Object.keys(entry) as Array<PluralCategory>).filter((c) => c !== "other").sort();
        if (cats.length === 0) {
          return `      case .${swiftCaseName(code)}: ${swiftStringLiteral(entry.other, paramSet)}`;
        }
        const catCases = cats
          .map((cat) => `        case .${cat}: ${swiftStringLiteral(entry[cat]!, paramSet)}`)
          .join("\n");
        return `      case .${swiftCaseName(code)}:
        switch _language.pluralCategory(for: count) {
${catCases}
        default: ${swiftStringLiteral(entry.other, paramSet)}
        }`;
      });
      return `    public func ${swiftIdent(member)}(${sig}) -> String {
      switch _language {
${cases.join("\n")}
      }
    }`;
    });

    return `  public struct ${swiftTypeName(sec)}: Sendable {
    let _language: AppLanguage
    init(_ language: AppLanguage) { self._language = language }

${memberDecls.join("\n\n")}
  }`;
  });

  return `// Written by \`packages/i18n/generate.ts\` from \`packages/i18n/locales/\`. Do not edit by hand.
import Foundation

public enum AppLanguage: String, CaseIterable, Identifiable, Codable, Sendable {
${enumCases}

  public static let fallback: AppLanguage = .en

  public var id: Self { self }

  /// Each language in its own script, so the user can always recognize it.
  public var name: String {
    switch self {
${nameCases}
    }
  }

  /// BCP-47 locale identifier for Foundation formatters.
  public var localeIdentifier: String {
    switch self {
${localeCases}
    }
  }

  public var locale: Locale { Locale(identifier: localeIdentifier) }

  public var strings: Strings { Strings(self) }

  /// Picks the first supported language from \`preferred\`, falling back to English.
  public static func resolve(_ preferred: [String]) -> AppLanguage {
    for tag in preferred {
      let normalized = tag.lowercased().replacingOccurrences(of: "_", with: "-")
      if let exact = allCases.first(where: { $0.rawValue.lowercased() == normalized }) { return exact }
      let primary = normalized.split(separator: "-").first.map(String.init) ?? normalized
      if let match = allCases.first(where: { $0.rawValue.lowercased() == primary }) { return match }
    }
    return fallback
  }

  public static var systemDefault: AppLanguage { resolve(Locale.preferredLanguages) }

${emitPluralHelper(languages)}
}

public struct Strings: Sendable {
  public let language: AppLanguage

  public init(_ language: AppLanguage) {
    self.language = language
  }

${sectionProps}

${sectionStructs.join("\n\n")}
}
`;
};

export const generatePromptsSwift = ({ languages, prompts }: LoadedLocales): string => {
  const cases = languages.map(({ code }) => {
    const entries = Object.entries(prompts[code]!).map(
      ([key, text]) => `    ${JSON.stringify(key)}: ${swiftStringLiteral(text, new Set())},`,
    );
    return `  private static let ${swiftCaseName(code)}: [String: String] = [\n${entries.join("\n")}\n  ]`;
  });
  return `// Written by \`packages/i18n/generate.ts\` from \`packages/i18n/locales/\`. Do not edit by hand.

/// The built-in prompts, by \`<prompt>.<part>\`.
enum BuiltInPrompts {
  static func texts(in language: AppLanguage) -> [String: String] {
    switch language {
${languages.map(({ code }) => `    case .${swiftCaseName(code)}: ${swiftCaseName(code)}`).join("\n")}
    }
  }

${cases.join("\n\n")}
}
`;
};

const writeIfChanged = async (path: string, content: string): Promise<void> => {
  const file = Bun.file(path);
  if (!(await file.exists()) || (await file.text()) !== content) {
    await Bun.write(file, content);
  }
};

export const writeGenerated = async (): Promise<void> => {
  const loaded = await loadLocales();
  await Promise.all([
    writeIfChanged(tsTarget, generateCatalogTs(loaded)),
    writeIfChanged(swiftTarget, generateStringsSwift(loaded)),
    writeIfChanged(promptsSwiftTarget, generatePromptsSwift(loaded)),
  ]);
};

if (import.meta.main) await writeGenerated();
