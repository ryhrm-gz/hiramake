import { expect, test } from "bun:test";
import { formatQuote, parseQuotes } from "@hiramake/protocol";
import { passageText, type TextTree } from "../src/components/thread/lib/passageText";

const el = (nodeName: string, ...children: ReadonlyArray<TextTree | string>): TextTree => ({
  nodeName,
  nodeValue: null,
  childNodes: children.map((child) =>
    typeof child === "string" ? { nodeName: "#text", nodeValue: child, childNodes: [] } : child,
  ),
});

test("a passage has a line for each block, and the marks of its lists", () => {
  const passage = el(
    "#document-fragment",
    el("P", "It ", el("CODE", "works"), "\n now."),
    el("UL", el("LI", "one", el("UL", el("LI", "inner"))), el("LI", el("P", "two"))),
    el("TABLE", el("TBODY", el("TR", el("TD", "a"), el("TD", "b")))),
  );
  expect(passageText(passage)).toBe("It works now.\n- one\n  - inner\n- two\na | b");
});

test("code keeps its indentation", () => {
  expect(passageText(el("#document-fragment", el("PRE", el("CODE", "  if (a) {\n    b\n  }\n"))))).toBe(
    "  if (a) {\n    b\n  }",
  );
});

test("a message is read as the quotes and comments it was made of", () => {
  const message = ["Look", formatQuote("a\n\n  b"), "Why?\n\n  And", formatQuote("c")].join("\n\n");
  expect(parseQuotes(message)).toEqual([
    { quoted: false, text: "Look" },
    { quoted: true, text: "a\n\n  b" },
    { quoted: false, text: "Why?\n\n  And" },
    { quoted: true, text: "c" },
  ]);
  expect(parseQuotes("<div\n>\n  a > b")).toEqual([{ quoted: false, text: "<div\n>\n  a > b" }]);
});
