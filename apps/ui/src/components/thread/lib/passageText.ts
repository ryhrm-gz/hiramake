/** What of a DOM node is read. */
export interface TextTree {
  readonly nodeName: string;
  readonly nodeValue: string | null;
  readonly childNodes: Iterable<TextTree>;
}

const BLOCKS: ReadonlySet<string> = new Set(
  "BLOCKQUOTE DIV H1 H2 H3 H4 H5 H6 HR OL P PRE TABLE TBODY THEAD UL".split(" "),
);

/** The text of rendered Markdown, with a line for each block of it, the marks of lists and code as it is. */
export const passageText = (tree: TextTree): string =>
  write(tree, false)
    .replace(/[^\S\n]+$/gm, "")
    .replace(/\n{2,}/g, "\n")
    .replace(/^\n|\n$/g, "");

const write = (node: TextTree, isCode: boolean): string => {
  if (node.nodeName === "#text") return isCode ? (node.nodeValue ?? "") : (node.nodeValue ?? "").replace(/\s+/g, " ");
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
