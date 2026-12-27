import { common, createLowlight } from "lowlight";

/** A run of code in one highlight scope, such as `keyword` or `title.function`; null is plain text. */
interface CodeToken {
  readonly text: string;
  readonly scope: string | null;
  /** In a diff's line, that the line had something else there before. */
  readonly changed?: boolean;
}

export type CodeLine = ReadonlyArray<CodeToken>;

/** Longer code is shown plain: highlighting it would block the page for too long. */
export const MAX_HIGHLIGHT_LENGTH = 256 * 1024;

const lowlight = createLowlight(common);

const LANGUAGE_BY_NAME: ReadonlyMap<string, string> = new Map(
  Object.entries({
    makefile: "makefile",
    gemfile: "ruby",
    rakefile: "ruby",
    ".bashrc": "bash",
    ".zshrc": "bash",
    ".gitconfig": "ini",
    ".editorconfig": "ini",
  }),
);

// The extensions highlight.js does not know as a language's name or alias.
const LANGUAGE_BY_EXTENSION: ReadonlyMap<string, string> = new Map(
  Object.entries({
    lock: "json",
    jsonl: "json",
    webmanifest: "json",
    env: "bash",
    htm: "xml",
    vue: "xml",
    svelte: "xml",
  }),
);

/** The language a file is highlighted as, by its name, or null to show it plain. */
export const languageOf = (file: string): string | null => {
  const name = file.slice(file.lastIndexOf("/") + 1).toLowerCase();
  const byName = LANGUAGE_BY_NAME.get(name);
  if (byName !== undefined) return byName;
  const dot = name.lastIndexOf(".");
  if (dot < 0) return null;
  const extension = name.slice(dot + 1);
  const language = LANGUAGE_BY_EXTENSION.get(extension) ?? extension;
  return lowlight.registered(language) ? language : null;
};

/** The code's lines; a line end that closes the last line adds no empty one. */
export const splitLines = (code: string): ReadonlyArray<string> => {
  if (code === "") return [];
  const lines = code.replace(/\r\n?/g, "\n").split("\n");
  if (lines[lines.length - 1] === "") lines.pop();
  return lines;
};

const plainLine = (text: string): CodeLine => (text === "" ? [] : [{ text, scope: null }]);

type HighlightNode = ReturnType<typeof lowlight.highlight>["children"][number];

/** `["hljs-title", "function_"]` → `title.function`. */
const scopeOf = (className: unknown): string | null =>
  Array.isArray(className)
    ? className
        .map((part) =>
          String(part)
            .replace(/^hljs-/, "")
            .replace(/_+$/, ""),
        )
        .join(".")
    : null;

/** Highlights `lines` as one piece of code, so strings and comments may span them. */
export const highlightLines = (lines: ReadonlyArray<string>, language: string | null): ReadonlyArray<CodeLine> => {
  const code = lines.join("\n");
  if (language === null || code.length > MAX_HIGHLIGHT_LENGTH) return lines.map(plainLine);

  const out: Array<Array<CodeToken>> = [[]];
  const visit = (node: HighlightNode, scope: string | null): void => {
    if (node.type === "text") {
      node.value.split("\n").forEach((text, index) => {
        if (index > 0) out.push([]);
        if (text !== "") out[out.length - 1]!.push({ text, scope });
      });
    } else if (node.type === "element") {
      const own = scopeOf(node.properties.className);
      for (const child of node.children) visit(child, own ?? scope);
    }
  };
  for (const node of lowlight.highlight(language, code).children) visit(node, null);
  return out;
};

/** How many columns a line takes in a monospace font: a tab goes to the next stop, and CJK takes two. */
export const columnsOf = (line: string, tabSize: number): number => {
  let columns = 0;
  for (const ch of line) {
    if (ch === "\t") columns += tabSize - (columns % tabSize);
    else columns += ch.codePointAt(0)! >= 0x1100 ? 2 : 1;
  }
  return columns;
};
