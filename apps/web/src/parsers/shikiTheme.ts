import type { ThemeRegistrationRaw } from "@shikijs/core";

export const FLEXOKI_THEME_NAME = "flexoki";

/**
 * Semantic token scopes produced by `FLEXOKI_THEME` and mapped to Flexoki Tailwind classes in `tokenClass.ts`.
 * `"fg"` is plain unstyled text and becomes `scope: null` in `CodeToken`.
 */
export type HighlightScope =
  | "keyword"
  | "string"
  | "regexp"
  | "comment"
  | "number"
  | "literal"
  | "function"
  | "section"
  | "type"
  | "property"
  | "strong"
  | "emphasis"
  | "addition"
  | "deletion";

const VALID_SCOPES: ReadonlySet<string> = new Set<HighlightScope>([
  "keyword",
  "string",
  "regexp",
  "comment",
  "number",
  "literal",
  "function",
  "section",
  "type",
  "property",
  "strong",
  "emphasis",
  "addition",
  "deletion",
]);

export const parseHighlightScope = (color: string | undefined): HighlightScope | null =>
  color !== undefined && VALID_SCOPES.has(color) ? (color as HighlightScope) : null;

/**
 * Flexoki syntax theme for Shiki. Uses semantic scope names as `foreground` values so `codeToTokensBase` emits
 * theme-agnostic tokens that follow `prefers-color-scheme` via CSS `light-dark()` in `packages/design/theme.css`.
 */
export const FLEXOKI_THEME: ThemeRegistrationRaw = {
  name: FLEXOKI_THEME_NAME,
  type: "dark",
  fg: "fg",
  bg: "bg",
  settings: [
    {
      scope: ["comment", "punctuation.definition.comment", "markup.quote"],
      settings: { foreground: "comment" },
    },
    {
      scope: [
        "keyword",
        "storage.type",
        "storage.modifier",
        "punctuation.definition.directive",
        "entity.name.tag.css",
        "comment.block.documentation storage.type",
        "comment.block.documentation keyword",
      ],
      settings: { foreground: "keyword" },
    },
    // Keep symbolic operators (`=`, `+`, `=>`, `::`, ...) in plain text; word operators stay green below.
    {
      scope: ["keyword.operator"],
      settings: { foreground: "fg" },
    },
    {
      scope: [
        "keyword.operator.new",
        "keyword.operator.expression",
        "keyword.operator.wordlike",
        "keyword.operator.logical.python",
        "keyword.operator.sizeof",
        "keyword.operator.alignof",
      ],
      settings: { foreground: "keyword" },
    },
    {
      scope: [
        "string",
        "punctuation.definition.string",
        "constant.character.escape",
        "markup.inline.raw",
        "markup.fenced_code",
        "markup.underline.link",
        "meta.link",
      ],
      settings: { foreground: "string" },
    },
    {
      scope: ["string.regexp", "punctuation.definition.string.regexp"],
      settings: { foreground: "regexp" },
    },
    {
      scope: ["constant.numeric", "constant.other.color", "keyword.other.unit"],
      settings: { foreground: "number" },
    },
    {
      scope: [
        "constant.language",
        "variable.language",
        "meta.decorator",
        "meta.annotation",
        "storage.type.annotation",
        "punctuation.definition.annotation",
        "meta.preprocessor",
        "keyword.control.directive",
        "punctuation.section.embedded",
        "punctuation.definition.template-expression",
      ],
      settings: { foreground: "literal" },
    },
    {
      scope: [
        "entity.name.function",
        "support.function",
        "variable.function",
        "meta.function-call entity.name.function",
        "meta.method-call entity.name.function",
        "entity.name.method",
      ],
      settings: { foreground: "function" },
    },
    {
      scope: ["markup.heading", "entity.name.section", "punctuation.definition.heading"],
      settings: { foreground: "section" },
    },
    {
      scope: [
        "entity.name.type",
        "entity.name.class",
        "entity.name.struct",
        "entity.name.enum",
        "entity.name.interface",
        "entity.name.namespace",
        "entity.name.module",
        "entity.other.inherited-class",
        "support.type",
        "support.class",
        "support.constant",
        "constant.other.symbol",
        "constant.other.caps",
        "variable.other.constant",
        "punctuation.definition.list",
        "markup.list.numbered",
        "markup.list.unnumbered",
      ],
      settings: { foreground: "type" },
    },
    {
      scope: [
        "entity.name.tag",
        "entity.other.attribute-name",
        "support.type.property-name",
        "meta.object-literal.key",
        "variable.other.property",
        "variable.other.object.property",
        "entity.other.attribute-name.class.css",
        "entity.other.attribute-name.id.css",
        "entity.other.attribute-name.pseudo-class.css",
        "entity.other.attribute-name.pseudo-element.css",
      ],
      settings: { foreground: "property" },
    },
    {
      scope: ["markup.bold", "punctuation.definition.bold"],
      settings: { foreground: "strong" },
    },
    {
      scope: ["markup.italic", "punctuation.definition.italic"],
      settings: { foreground: "emphasis" },
    },
    {
      scope: ["markup.inserted", "punctuation.definition.inserted"],
      settings: { foreground: "addition" },
    },
    {
      scope: ["markup.deleted", "punctuation.definition.deleted"],
      settings: { foreground: "deletion" },
    },
  ],
};
