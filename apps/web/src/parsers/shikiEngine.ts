import { createHighlighterCore, type HighlighterCore, type LanguageRegistration } from "@shikijs/core";
import { createJavaScriptRegexEngine } from "@shikijs/engine-javascript";
import {
  type CodeLine,
  type CodeToken,
  type HighlightLanguage,
  MAX_HIGHLIGHT_LENGTH,
  MAX_HIGHLIGHT_LINE_LENGTH,
  plainLine,
  plainLines,
} from "./CodeHighlighter";
import { FLEXOKI_THEME, FLEXOKI_THEME_NAME, parseHighlightScope } from "./shikiTheme";

type GrammarModule = { readonly default: ReadonlyArray<LanguageRegistration> };
type GrammarLoader = () => Promise<GrammarModule>;

/** Lazy grammar loaders so Rsbuild code-splits each TextMate grammar into its own cached chunk. */
const LANG_LOADERS: Readonly<Record<HighlightLanguage, GrammarLoader>> = {
  astro: () => import("@shikijs/langs/astro"),
  bash: () => import("@shikijs/langs/bash"),
  c: () => import("@shikijs/langs/c"),
  clojure: () => import("@shikijs/langs/clojure"),
  cmake: () => import("@shikijs/langs/cmake"),
  cpp: () => import("@shikijs/langs/cpp"),
  csharp: () => import("@shikijs/langs/csharp"),
  css: () => import("@shikijs/langs/css"),
  csv: () => import("@shikijs/langs/csv"),
  dart: () => import("@shikijs/langs/dart"),
  diff: () => import("@shikijs/langs/diff"),
  docker: () => import("@shikijs/langs/docker"),
  dotenv: () => import("@shikijs/langs/dotenv"),
  elixir: () => import("@shikijs/langs/elixir"),
  elm: () => import("@shikijs/langs/elm"),
  erlang: () => import("@shikijs/langs/erlang"),
  fish: () => import("@shikijs/langs/fish"),
  gleam: () => import("@shikijs/langs/gleam"),
  go: () => import("@shikijs/langs/go"),
  graphql: () => import("@shikijs/langs/graphql"),
  groovy: () => import("@shikijs/langs/groovy"),
  haskell: () => import("@shikijs/langs/haskell"),
  hcl: () => import("@shikijs/langs/hcl"),
  html: () => import("@shikijs/langs/html"),
  http: () => import("@shikijs/langs/http"),
  ini: () => import("@shikijs/langs/ini"),
  java: () => import("@shikijs/langs/java"),
  javascript: () => import("@shikijs/langs/javascript"),
  jinja: () => import("@shikijs/langs/jinja"),
  json: () => import("@shikijs/langs/json"),
  jsonc: () => import("@shikijs/langs/jsonc"),
  jsonl: () => import("@shikijs/langs/jsonl"),
  jsx: () => import("@shikijs/langs/jsx"),
  julia: () => import("@shikijs/langs/julia"),
  kotlin: () => import("@shikijs/langs/kotlin"),
  latex: () => import("@shikijs/langs/latex"),
  less: () => import("@shikijs/langs/less"),
  lisp: () => import("@shikijs/langs/lisp"),
  lua: () => import("@shikijs/langs/lua"),
  make: () => import("@shikijs/langs/make"),
  markdown: () => import("@shikijs/langs/markdown"),
  mdx: () => import("@shikijs/langs/mdx"),
  mermaid: () => import("@shikijs/langs/mermaid"),
  nginx: () => import("@shikijs/langs/nginx"),
  nim: () => import("@shikijs/langs/nim"),
  nix: () => import("@shikijs/langs/nix"),
  objc: () => import("@shikijs/langs/objc"),
  ocaml: () => import("@shikijs/langs/ocaml"),
  perl: () => import("@shikijs/langs/perl"),
  php: () => import("@shikijs/langs/php"),
  powershell: () => import("@shikijs/langs/powershell"),
  prisma: () => import("@shikijs/langs/prisma"),
  proto: () => import("@shikijs/langs/proto"),
  python: () => import("@shikijs/langs/python"),
  r: () => import("@shikijs/langs/r"),
  regexp: () => import("@shikijs/langs/regexp"),
  ruby: () => import("@shikijs/langs/ruby"),
  rust: () => import("@shikijs/langs/rust"),
  sass: () => import("@shikijs/langs/sass"),
  scala: () => import("@shikijs/langs/scala"),
  scheme: () => import("@shikijs/langs/scheme"),
  scss: () => import("@shikijs/langs/scss"),
  solidity: () => import("@shikijs/langs/solidity"),
  sql: () => import("@shikijs/langs/sql"),
  svelte: () => import("@shikijs/langs/svelte"),
  swift: () => import("@shikijs/langs/swift"),
  terraform: () => import("@shikijs/langs/terraform"),
  toml: () => import("@shikijs/langs/toml"),
  tsx: () => import("@shikijs/langs/tsx"),
  typescript: () => import("@shikijs/langs/typescript"),
  typst: () => import("@shikijs/langs/typst"),
  vue: () => import("@shikijs/langs/vue"),
  wasm: () => import("@shikijs/langs/wasm"),
  wgsl: () => import("@shikijs/langs/wgsl"),
  xml: () => import("@shikijs/langs/xml"),
  yaml: () => import("@shikijs/langs/yaml"),
  zig: () => import("@shikijs/langs/zig"),
};

let highlighterPromise: Promise<HighlighterCore> | null = null;
const loadedLangs = new Set<HighlightLanguage>();
const loadingLangs = new Map<HighlightLanguage, Promise<boolean>>();

const getHighlighter = (): Promise<HighlighterCore> => {
  if (highlighterPromise === null) {
    highlighterPromise = createHighlighterCore({
      themes: [FLEXOKI_THEME],
      langs: [],
      engine: createJavaScriptRegexEngine({ forgiving: true }),
    });
  }
  return highlighterPromise;
};

const ensureLanguage = (language: HighlightLanguage): Promise<boolean> => {
  if (loadedLangs.has(language)) return Promise.resolve(true);
  const existing = loadingLangs.get(language);
  if (existing !== undefined) return existing;
  const loading = (async () => {
    try {
      const [highlighter, grammar] = await Promise.all([getHighlighter(), LANG_LOADERS[language]()]);
      await highlighter.loadLanguage([...grammar.default]);
      loadedLangs.add(language);
      return true;
    } catch {
      return false;
    } finally {
      loadingLangs.delete(language);
    }
  })();
  loadingLangs.set(language, loading);
  return loading;
};

const mergeTokens = (
  tokens: ReadonlyArray<{ readonly content: string; readonly color?: string | undefined }>,
): CodeLine => {
  const out: Array<CodeToken> = [];
  for (const token of tokens) {
    if (token.content === "") continue;
    const scope = parseHighlightScope(token.color);
    const prev = out[out.length - 1];
    if (prev !== undefined && prev.scope === scope) {
      out[out.length - 1] = { text: prev.text + token.content, scope };
    } else {
      out.push({ text: token.content, scope });
    }
  }
  return out;
};

/**
 * Highlights `lines` asynchronously with Shiki's JS RegExp engine and lazy-loaded TextMate grammars.
 * Runs inside the highlight Web Worker in browsers and directly in tests.
 */
export const highlightLinesAsync = async (
  lines: ReadonlyArray<string>,
  language: HighlightLanguage | null,
): Promise<ReadonlyArray<CodeLine>> => {
  if (lines.length === 0) return [];
  if (language === null) return plainLines(lines);

  let totalLength = lines.length - 1;
  let hasLongLine = false;
  for (const line of lines) {
    totalLength += line.length;
    if (totalLength > MAX_HIGHLIGHT_LENGTH) return plainLines(lines);
    if (line.length > MAX_HIGHLIGHT_LINE_LENGTH) hasLongLine = true;
  }

  const ready = await ensureLanguage(language);
  if (!ready) return plainLines(lines);

  try {
    const highlighter = await getHighlighter();
    // Replace overly long lines with empty strings before tokenizing so minified lines never stall the grammar.
    const code = hasLongLine
      ? lines.map((line) => (line.length > MAX_HIGHLIGHT_LINE_LENGTH ? "" : line)).join("\n")
      : lines.join("\n");
    const tokenLines = highlighter.codeToTokensBase(code, {
      lang: language,
      theme: FLEXOKI_THEME_NAME,
    });
    return lines.map((original, index) => {
      if (original.length > MAX_HIGHLIGHT_LINE_LENGTH) return plainLine(original);
      const tokens = tokenLines[index];
      return tokens === undefined ? plainLine(original) : mergeTokens(tokens);
    });
  } catch {
    return plainLines(lines);
  }
};
