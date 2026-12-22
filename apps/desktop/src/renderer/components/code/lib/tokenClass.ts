/**
 * Flexoki's syntax colors: keywords green, strings cyan, functions orange, numbers purple, types and
 * constants yellow, properties and tags blue, the language's own values magenta.
 */
const TOKEN_CLASSES: Readonly<Record<string, string>> = {
  keyword: "text-gr",
  doctag: "text-gr",
  "selector-tag": "text-gr",
  string: "text-cy",
  regexp: "text-cy",
  code: "text-cy",
  quote: "text-tx-2",
  comment: "text-tx-2",
  number: "text-pu",
  literal: "text-ma",
  "variable.language": "text-ma",
  meta: "text-ma",
  "title.function": "text-or",
  title: "text-or",
  section: "text-or font-semibold",
  type: "text-ye",
  built_in: "text-ye",
  "title.class": "text-ye",
  "variable.constant": "text-ye",
  symbol: "text-ye",
  bullet: "text-ye",
  attr: "text-bl",
  attribute: "text-bl",
  name: "text-bl",
  link: "text-bl",
  "selector-class": "text-bl",
  "selector-id": "text-bl",
  "selector-attr": "text-bl",
  "selector-pseudo": "text-bl",
  "template-variable": "text-bl",
  strong: "font-semibold",
  addition: "text-gr-tx",
  deletion: "text-re-tx",
};

/** The class for a highlight scope, or for the closest scope around it: `title.class.inherited` is a `title.class`. */
export const tokenClass = (scope: string): string | undefined => {
  for (let name = scope; name !== ""; name = name.slice(0, Math.max(0, name.lastIndexOf(".")))) {
    const found = TOKEN_CLASSES[name];
    if (found !== undefined) return found;
  }
  return undefined;
};
