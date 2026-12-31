import { Predicate, Result, Schema } from "effect";
import { Yaml } from "effect/encoding";
import { type Markdown, MarkdownParser } from "effect/ui/html";

export interface FrontmatterEntry {
  readonly key: string;
  readonly value: unknown;
}

export interface ParsedFrontmatter {
  readonly entries: ReadonlyArray<FrontmatterEntry>;
  /** 1-based line of the closing `---` fence in the source. */
  readonly endLine: number;
}

export interface ParsedFileMarkdown {
  readonly document: Markdown.Document;
  readonly frontmatter: ParsedFrontmatter | null;
}

/**
 * `MarkdownParser` requires a `Schema.Struct` to strip a frontmatter block and pass it to `parseFrontmatter`. Arbitrary
 * Markdown files have arbitrary metadata keys, so we capture the parsed YAML mapping inside `parseFrontmatter` and hand
 * an empty object to the struct.
 */
const AnyFrontmatter = Schema.Struct({});

/**
 * Parses a Markdown file with source line positions and optional YAML frontmatter. When a leading `---` block does not
 * parse as a non-empty YAML mapping, falls back to parsing the whole file as Markdown so nothing is dropped.
 */
export const parseFileMarkdown = (text: string): ParsedFileMarkdown => {
  let sawFrontmatter = false;
  let frontmatter: ParsedFrontmatter | null = null;
  const { document } = MarkdownParser.parseMarkdownLenient(text, {
    islands: {},
    inlineIslands: {},
    positions: true,
    frontmatter: AnyFrontmatter,
    parseFrontmatter: (block) => {
      sawFrontmatter = true;
      return Result.map(Yaml.parse(block), (value) => {
        if (Predicate.isReadonlyObject(value)) {
          const entries = Object.entries(value).map(([key, entryValue]) => ({ key, value: entryValue }));
          if (entries.length > 0) {
            // `block` starts with a blank line standing in for line 1's `---`, so the closing `---` is one line past it.
            frontmatter = { entries, endLine: block.split("\n").length + 1 };
            return {};
          }
        }
        return value;
      });
    },
  });
  if (sawFrontmatter && frontmatter === null) {
    return {
      document: MarkdownParser.parseMarkdownLenient(text, {
        islands: {},
        inlineIslands: {},
        positions: true,
      }).document,
      frontmatter: null,
    };
  }
  return { document, frontmatter };
};

/** Formats a nested YAML value as clean block text without a trailing newline. */
export const formatFrontmatterYaml = (value: unknown): string =>
  Result.match(Yaml.stringify(value), {
    onSuccess: (formatted) => formatted.trimEnd(),
    onFailure: () => String(value),
  });
