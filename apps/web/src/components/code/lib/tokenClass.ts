import type { HighlightScope } from "../../../parsers/shikiTheme";

/**
 * Flexoki's syntax colors: keywords green, strings cyan, functions orange, numbers purple, types and
 * constants yellow, properties and tags blue, the language's own values magenta.
 */
const TOKEN_CLASSES: Readonly<Record<HighlightScope, string>> = {
  keyword: "text-gr",
  string: "text-cy",
  regexp: "text-cy",
  comment: "text-tx-2",
  number: "text-pu",
  literal: "text-ma",
  function: "text-or",
  section: "text-or font-semibold",
  type: "text-ye",
  property: "text-bl",
  strong: "font-semibold",
  emphasis: "italic",
  addition: "text-gr-tx",
  deletion: "text-re-tx",
};

/** The Flexoki class for a highlight scope. */
export const tokenClass = (scope: HighlightScope): string => TOKEN_CLASSES[scope];
