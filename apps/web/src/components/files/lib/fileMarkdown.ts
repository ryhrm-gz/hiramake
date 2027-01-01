import { Option, Predicate, Result, Schema } from "effect";
import { Yaml } from "effect/encoding";
import { MarkdownParser } from "effect/ui/html";
import { type RichDocument, toRichMarkdown } from "../../../parsers/MarkdownHtml";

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
  readonly document: RichDocument;
  readonly frontmatter: ParsedFrontmatter | null;
}

const options = { islands: {}, inlineIslands: {}, positions: true };

/** Takes the block as it is: `MarkdownParser` wants a struct, and a file may have any keys. */
const FrontmatterBlock = Schema.Struct({ block: Schema.String });

export const frontmatterEntries = (mapping: object): ReadonlyArray<FrontmatterEntry> =>
  Object.entries(mapping).map(([key, value]) => ({ key, value }));

/** Null if the block is not a YAML mapping with anything in it. */
const parseFrontmatter = (block: string): ParsedFrontmatter | null => {
  const value = Result.getOrNull(Yaml.parse(block));
  if (!Predicate.isReadonlyObject(value)) return null;
  const entries = frontmatterEntries(value);
  // `block` starts with a blank line standing in for line 1's `---`, so the closing `---` is one line past it.
  return entries.length === 0 ? null : { entries, endLine: block.split("\n").length + 1 };
};

/**
 * Parses a Markdown file with source line positions and optional YAML frontmatter. When a leading `---` block does not
 * parse as a non-empty YAML mapping, falls back to parsing the whole file as Markdown so nothing is dropped.
 */
export const parseFileMarkdown = (text: string): ParsedFileMarkdown => {
  const parsed = MarkdownParser.parseMarkdownLenient(text, {
    ...options,
    frontmatter: FrontmatterBlock,
    parseFrontmatter: (block) => Result.succeed({ block }),
  });
  if (Option.isNone(parsed.frontmatter)) {
    return { document: toRichMarkdown(parsed.document, parsed.problems, text), frontmatter: null };
  }
  const frontmatter = parseFrontmatter(parsed.frontmatter.value.block);
  const body = frontmatter === null ? MarkdownParser.parseMarkdownLenient(text, options) : parsed;
  return { document: toRichMarkdown(body.document, body.problems, text), frontmatter };
};

/** Formats a nested YAML value as clean block text without a trailing newline. */
export const formatFrontmatterYaml = (value: unknown): string =>
  Result.match(Yaml.stringify(value), {
    onSuccess: (formatted) => formatted.trimEnd(),
    onFailure: () => String(value),
  });
