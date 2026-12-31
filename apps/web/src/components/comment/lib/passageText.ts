import { LINE_NUMBER, LINE_SIGN, SOURCE_LINE, SOURCE_LINE_END, UNQUOTED } from "./commentable";

/** What of a DOM node is read. */
export interface TextTree {
  readonly nodeName: string;
  readonly nodeValue: string | null;
  readonly childNodes: Iterable<TextTree>;
  /** Only an element has it. */
  readonly getAttribute?: (name: string) => string | null;
}

/**
 * What stands for a line end in code, and for the end of the code, until the text around it is tidied up: characters
 * that Unicode keeps for such a use, and which no text has.
 */
const CODE_LINE_END = "\uFDD0";
const CODE_END = "\uFDD1";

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

/** As `passageFrom`, for whole `lines` of the code in `source`, of which the first has the number `first`. */
export const passageOfLines = (source: string, lines: ReadonlyArray<string>, first: number): string =>
  `${source.replace(/\s+/g, " ")}${rangeOf(first, first + lines.length - 1)}\n${lines.join("\n")}`;

/** Such as `:12-14`. */
const rangeOf = (first: number, last: number): string => (first === last ? `:${first}` : `:${first}-${last}`);

/**
 * The text of what is rendered, with a line for each block of it, the marks of lists, the signs of a diff's lines, and
 * code as it is.
 */
export const passageText = (tree: TextTree): string =>
  write(tree, false)
    .replace(/[^\S\n]+$/gm, "")
    .replace(/\n{2,}/g, "\n")
    .replace(/^\n|\n$/g, "")
    .replaceAll(CODE_LINE_END, "\n")
    .replaceAll(CODE_END, "");

const write = (node: TextTree, isCode: boolean): string => {
  if (node.nodeName === "#text") {
    const text = node.nodeValue ?? "";
    return isCode ? text.replaceAll("\n", CODE_LINE_END) : text.replace(/\s+/g, " ");
  }
  if (isLeftOut(node)) return "";
  const sign = attributeOf(node, LINE_SIGN);
  if (sign !== null) return `\n${sign}${asItIs(codeOf(node))}\n`;
  const children = Array.from(node.childNodes, (child) => write(child, isCode || node.nodeName === "PRE"));
  const text = children.join("");
  switch (node.nodeName) {
    case "BR":
      return "\n";
    case "TR":
      return `\n${children.join(" | ")}\n`;
    case "LI":
      return `\n- ${text.trim().replace(LINE_ENDS_IN_ITEM, "$&  ")}\n`;
    case "PRE":
      return isCode || text === "" ? text : `\n${asItIs(text)}\n`;
    default:
      return BLOCKS.has(node.nodeName) ? `\n${text}\n` : text;
  }
};

/** Before a line of an item's text, which goes below its mark. A blank one of its code stays blank. */
const LINE_ENDS_IN_ITEM = new RegExp(`\\n+|${CODE_LINE_END}(?!${CODE_LINE_END}|${CODE_END})`, "g");

/** Keeps the blanks of `code`, but for a line end that only closes its last line. */
const asItIs = (code: string): string =>
  (code.endsWith(CODE_LINE_END) ? code.slice(0, -CODE_LINE_END.length) : code) + CODE_END;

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

/** The numbers of the lines. A line that was deleted counts only among others like it, as its number is of another file. */
const lineRange = (tree: TextTree): string => {
  const lines = numberedLines(tree);
  if (lines.length > 0) {
    const kept = lines.filter(({ sign }) => sign !== "-");
    const numbers = (kept.length > 0 ? kept : lines).map(({ number }) => number);
    return rangeOf(Math.min(...numbers), Math.max(...numbers));
  }
  const sourced = sourceLineRanges(tree);
  if (sourced.length === 0) return "";
  return rangeOf(Math.min(...sourced.map(([start]) => start)), Math.max(...sourced.map(([, end]) => end)));
};

const numberedLines = (node: TextTree): ReadonlyArray<{ readonly sign: string | null; readonly number: number }> => {
  const number = attributeOf(node, LINE_NUMBER);
  if (number !== null) return [{ sign: attributeOf(node, LINE_SIGN), number: Number(number) }];
  return Array.from(node.childNodes).flatMap(numberedLines);
};

/**
 * The source line spans of rendered blocks (such as Markdown) inside `node`. Narrower descendant blocks take precedence
 * over enclosing containers (and empty cloned boundary elements are skipped).
 */
const sourceLineRanges = (node: TextTree): ReadonlyArray<readonly [number, number]> => {
  if (node.nodeName === "#text" || isLeftOut(node)) return [];
  const nested = Array.from(node.childNodes).flatMap(sourceLineRanges);
  if (nested.length > 0) return nested;
  const start = attributeOf(node, SOURCE_LINE);
  if (start === null || passageText(node).trim() === "") return [];
  const end = attributeOf(node, SOURCE_LINE_END) ?? start;
  const startLine = Number(start);
  const endLine = Number(end);
  return Number.isFinite(startLine) && Number.isFinite(endLine) ? [[startLine, endLine]] : [];
};
