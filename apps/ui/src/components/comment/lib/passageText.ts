import { LINE_NUMBER, LINE_SIGN, UNQUOTED } from "./commentable";

/** What of a DOM node is read. */
export interface TextTree {
  readonly nodeName: string;
  readonly nodeValue: string | null;
  readonly childNodes: Iterable<TextTree>;
  /** Only an element has it. */
  readonly getAttribute?: (name: string) => string | null;
}

const BLOCKS: ReadonlySet<string> = new Set(
  "BLOCKQUOTE DETAILS DIV H1 H2 H3 H4 H5 H6 HR OL P PRE TABLE TBODY THEAD UL".split(" "),
);

/** `passageText` below a line that says where it is from: the `source`, and the numbers of the lines that have one. */
export const passageFrom = (source: string, tree: TextTree): string => {
  const text = passageText(tree);
  if (source === "" || text.trim() === "") return text;
  const from = source.replace(/\s+/g, " ") + lineRange(tree);
  return text.startsWith(from) ? text : `${from}\n${text}`;
};

/**
 * The text of what is rendered, with a line for each block of it, the marks of lists, the signs of a diff's lines, and
 * code as it is.
 */
export const passageText = (tree: TextTree): string =>
  write(tree, false)
    .replace(/[^\S\n]+$/gm, "")
    .replace(/\n{2,}/g, "\n")
    .replace(/^\n|\n$/g, "");

const write = (node: TextTree, isCode: boolean): string => {
  if (node.nodeName === "#text") return isCode ? (node.nodeValue ?? "") : (node.nodeValue ?? "").replace(/\s+/g, " ");
  if (isLeftOut(node)) return "";
  const sign = attributeOf(node, LINE_SIGN);
  if (sign !== null) return `\n${sign}${codeOf(node)}\n`;
  const children = Array.from(node.childNodes, (child) => write(child, isCode || node.nodeName === "PRE"));
  const text = children.join("");
  switch (node.nodeName) {
    case "BR":
      return "\n";
    case "TR":
      return `\n${children.join(" | ")}\n`;
    case "LI":
      return `\n- ${text.trim().replace(/\n+/g, "\n  ")}\n`;
    default:
      return BLOCKS.has(node.nodeName) ? `\n${text}\n` : text;
  }
};

const attributeOf = (node: TextTree, name: string): string | null => node.getAttribute?.(name) ?? null;

/** What can't be selected, or isn't seen: a selection around it has it all the same. */
const isLeftOut = (node: TextTree): boolean =>
  attributeOf(node, "aria-hidden") === "true" ||
  attributeOf(node, UNQUOTED) !== null ||
  node.nodeName === "SUMMARY" ||
  (node.nodeName === "DETAILS" && attributeOf(node, "open") === null);

/** The code of a line's row, without the number and the sign that are drawn beside it. */
const codeOf = (row: TextTree): string =>
  Array.from(row.childNodes)
    .filter(({ nodeName }) => nodeName === "PRE" || nodeName === "CODE")
    .flatMap(({ childNodes }) => Array.from(childNodes, (child) => write(child, true)))
    .join("");

/** Such as `:12-14`. A line that was deleted counts only among others like it, as its number is of another file. */
const lineRange = (tree: TextTree): string => {
  const lines = numberedLines(tree);
  const kept = lines.filter(({ sign }) => sign !== "-");
  const numbers = (kept.length > 0 ? kept : lines).map(({ number }) => number);
  if (numbers.length === 0) return "";
  const [first, last] = [Math.min(...numbers), Math.max(...numbers)];
  return first === last ? `:${first}` : `:${first}-${last}`;
};

const numberedLines = (node: TextTree): ReadonlyArray<{ readonly sign: string | null; readonly number: number }> => {
  const number = attributeOf(node, LINE_NUMBER);
  if (number !== null) return [{ sign: attributeOf(node, LINE_SIGN), number: Number(number) }];
  return Array.from(node.childNodes).flatMap(numberedLines);
};
