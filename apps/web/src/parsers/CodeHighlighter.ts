import type { HighlightScope } from "./shikiTheme";

/** A run of code in one Flexoki highlight scope; null is plain text. */
export interface CodeToken {
  readonly text: string;
  readonly scope: HighlightScope | null;
  /** In a diff's line, that the line had something else there before. */
  readonly changed?: boolean;
}

export type CodeLine = ReadonlyArray<CodeToken>;

/** Longer code is shown plain: highlighting it would take too much work and memory. */
export const MAX_HIGHLIGHT_LENGTH = 256 * 1024;

/** A line longer than this (such as minified code) is left plain to keep TextMate regexes bounded. */
export const MAX_HIGHLIGHT_LINE_LENGTH = 4096;

/** Languages supported by the lazy Shiki grammar loader (`shikiEngine.ts`). */
export type HighlightLanguage =
  | "astro"
  | "bash"
  | "c"
  | "clojure"
  | "cmake"
  | "cpp"
  | "csharp"
  | "css"
  | "csv"
  | "dart"
  | "diff"
  | "docker"
  | "dotenv"
  | "elixir"
  | "elm"
  | "erlang"
  | "fish"
  | "gleam"
  | "go"
  | "graphql"
  | "groovy"
  | "haskell"
  | "hcl"
  | "html"
  | "http"
  | "ini"
  | "java"
  | "javascript"
  | "jinja"
  | "json"
  | "jsonc"
  | "jsonl"
  | "jsx"
  | "julia"
  | "kotlin"
  | "latex"
  | "less"
  | "lisp"
  | "lua"
  | "make"
  | "markdown"
  | "mdx"
  | "mermaid"
  | "nginx"
  | "nim"
  | "nix"
  | "objc"
  | "ocaml"
  | "perl"
  | "php"
  | "powershell"
  | "prisma"
  | "proto"
  | "python"
  | "r"
  | "regexp"
  | "ruby"
  | "rust"
  | "sass"
  | "scala"
  | "scheme"
  | "scss"
  | "solidity"
  | "sql"
  | "svelte"
  | "swift"
  | "terraform"
  | "toml"
  | "tsx"
  | "typescript"
  | "typst"
  | "vue"
  | "wasm"
  | "wgsl"
  | "xml"
  | "yaml"
  | "zig";

const LANGUAGE_BY_NAME: ReadonlyMap<string, HighlightLanguage> = new Map(
  Object.entries({
    makefile: "make",
    gnumakefile: "make",
    dockerfile: "docker",
    containerfile: "docker",
    cmakelists: "cmake",
    "cmakelists.txt": "cmake",
    gemfile: "ruby",
    rakefile: "ruby",
    podfile: "ruby",
    fastfile: "ruby",
    vagrantfile: "ruby",
    brewfile: "ruby",
    justfile: "make",
    ".bashrc": "bash",
    ".bash_profile": "bash",
    ".bash_aliases": "bash",
    ".zshrc": "bash",
    ".zprofile": "bash",
    ".zshenv": "bash",
    ".profile": "bash",
    ".env": "dotenv",
    ".gitconfig": "ini",
    ".editorconfig": "ini",
    ".npmrc": "ini",
    ".yarnrc": "yaml",
    ".prettierrc": "json",
    ".eslintrc": "json",
    "bun.lock": "jsonc",
    "flake.lock": "json",
    "package-lock.json": "json",
    "tsconfig.json": "jsonc",
    "jsconfig.json": "jsonc",
    nginx: "nginx",
    "nginx.conf": "nginx",
  }) as ReadonlyArray<readonly [string, HighlightLanguage]>,
);

const LANGUAGE_BY_EXTENSION: ReadonlyMap<string, HighlightLanguage> = new Map(
  Object.entries({
    astro: "astro",
    sh: "bash",
    bash: "bash",
    zsh: "bash",
    ksh: "bash",
    c: "c",
    h: "c",
    clj: "clojure",
    cljs: "clojure",
    cljc: "clojure",
    edn: "clojure",
    cmake: "cmake",
    cc: "cpp",
    cpp: "cpp",
    cxx: "cpp",
    hh: "cpp",
    hpp: "cpp",
    hxx: "cpp",
    cs: "csharp",
    csx: "csharp",
    css: "css",
    csv: "csv",
    dart: "dart",
    diff: "diff",
    patch: "diff",
    dockerfile: "docker",
    env: "dotenv",
    ex: "elixir",
    exs: "elixir",
    elm: "elm",
    erl: "erlang",
    hrl: "erlang",
    fish: "fish",
    gleam: "gleam",
    go: "go",
    gql: "graphql",
    graphql: "graphql",
    groovy: "groovy",
    gradle: "groovy",
    hs: "haskell",
    lhs: "haskell",
    hcl: "hcl",
    htm: "html",
    html: "html",
    http: "http",
    ini: "ini",
    cfg: "ini",
    conf: "ini",
    properties: "ini",
    java: "java",
    js: "javascript",
    mjs: "javascript",
    cjs: "javascript",
    j2: "jinja",
    jinja: "jinja",
    jinja2: "jinja",
    json: "json",
    webmanifest: "json",
    lock: "json",
    jsonc: "jsonc",
    jsonl: "jsonl",
    ndjson: "jsonl",
    jsx: "jsx",
    jl: "julia",
    kt: "kotlin",
    kts: "kotlin",
    tex: "latex",
    latex: "latex",
    less: "less",
    lisp: "lisp",
    lsp: "lisp",
    el: "lisp",
    lua: "lua",
    mk: "make",
    mak: "make",
    md: "markdown",
    markdown: "markdown",
    mdx: "mdx",
    mmd: "mermaid",
    mermaid: "mermaid",
    nim: "nim",
    nix: "nix",
    m: "objc",
    mm: "objc",
    ml: "ocaml",
    mli: "ocaml",
    pl: "perl",
    pm: "perl",
    php: "php",
    ps1: "powershell",
    psm1: "powershell",
    prisma: "prisma",
    proto: "proto",
    py: "python",
    pyi: "python",
    pyw: "python",
    r: "r",
    rb: "ruby",
    gemspec: "ruby",
    rs: "rust",
    sass: "sass",
    scala: "scala",
    sc: "scala",
    scm: "scheme",
    ss: "scheme",
    scss: "scss",
    sol: "solidity",
    sql: "sql",
    svelte: "svelte",
    swift: "swift",
    tf: "terraform",
    tfvars: "terraform",
    toml: "toml",
    tsx: "tsx",
    ts: "typescript",
    mts: "typescript",
    cts: "typescript",
    typ: "typst",
    vue: "vue",
    wat: "wasm",
    wast: "wasm",
    wgsl: "wgsl",
    xml: "xml",
    svg: "xml",
    plist: "xml",
    xcconfig: "ini",
    entitlements: "xml",
    yaml: "yaml",
    yml: "yaml",
    zig: "zig",
  }) as ReadonlyArray<readonly [string, HighlightLanguage]>,
);

/** The language a file is highlighted as, by its name, or null to show it plain. */
export const languageOf = (file: string): HighlightLanguage | null => {
  const name = file.slice(file.lastIndexOf("/") + 1).toLowerCase();
  const byName = LANGUAGE_BY_NAME.get(name);
  if (byName !== undefined) return byName;
  if (name.startsWith(".env.")) return "dotenv";
  if (name.startsWith("dockerfile.")) return "docker";
  const dot = name.lastIndexOf(".");
  if (dot < 0) return null;
  const extension = name.slice(dot + 1);
  return LANGUAGE_BY_EXTENSION.get(extension) ?? null;
};

/** The code's lines; a line end that closes the last line adds no empty one. */
export const splitLines = (code: string): ReadonlyArray<string> => {
  if (code === "") return [];
  const lines = code.replace(/\r\n?/g, "\n").split("\n");
  if (lines[lines.length - 1] === "") lines.pop();
  return lines;
};

export const plainLine = (text: string): CodeLine => (text === "" ? [] : [{ text, scope: null }]);

export const plainLines = (lines: ReadonlyArray<string>): ReadonlyArray<CodeLine> => lines.map(plainLine);

/** How many columns a line takes in a monospace font: a tab goes to the next stop, and CJK takes two. */
export const columnsOf = (line: string, tabSize: number): number => {
  let columns = 0;
  for (const ch of line) {
    if (ch === "\t") columns += tabSize - (columns % tabSize);
    else columns += ch.codePointAt(0)! >= 0x1100 ? 2 : 1;
  }
  return columns;
};
