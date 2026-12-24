import { expect, test } from "bun:test";
import { formatQuote, parseQuotes } from "@hiramake/protocol";
import { LINE_NUMBER, LINE_SIGN, UNQUOTED } from "../src/components/comment/lib/commentable";
import { passageFrom, passageText, type TextTree } from "../src/components/comment/lib/passageText";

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

const withAttributes = (attributes: Readonly<Record<string, string>>, tree: TextTree): TextTree => ({
  ...tree,
  getAttribute: (name) => attributes[name] ?? null,
});

/** A row as it is drawn: the number and the sign beside the code are not part of the line. */
const row = (sign: string, number: number, code: string) =>
  withAttributes(
    { [LINE_SIGN]: sign, [LINE_NUMBER]: String(number) },
    el("DIV", el("SPAN", String(number), sign), el("PRE", el("SPAN", code.slice(0, 2)), code.slice(2))),
  );

test("lines of a diff have their signs, below the file and the numbers they have in it", () => {
  const lines = el(
    "#document-fragment",
    row(" ", 7, "if (a) {"),
    row("-", 8, "  old()"),
    row("+", 8, "  next()"),
    row("+", 9, ""),
  );
  expect(passageFrom("src/a.ts", lines)).toBe("src/a.ts:7-9\n if (a) {\n-  old()\n+  next()\n+");
  expect(passageFrom("src/a.ts", row("-", 30, "gone"))).toBe("src/a.ts:30\n-gone");
  expect(passageFrom("src/a.ts", el("DIV", row("-", 30, "gone"), row("+", 4, "here")))).toStartWith("src/a.ts:4\n");
});

test("a source goes before the text once, and only before some text", () => {
  expect(passageFrom("$ bun test", el("PRE", "ok\n  1 pass"))).toBe("$ bun test\nok\n  1 pass");
  expect(passageFrom("src/a.ts", el("DIV", "src/a.ts"))).toBe("src/a.ts");
  expect(passageFrom("src/a.ts", el("DIV", " "))).toBe("");
});

test("what can't be selected or isn't seen is left out", () => {
  const json = el("DETAILS", el("SUMMARY", "Raw JSON"), el("PRE", "{}"));
  const input = el(
    "DIV",
    withAttributes({ [UNQUOTED]: "" }, el("DIV", "src/a.ts")),
    el("DIV", withAttributes({ "aria-hidden": "true" }, el("SPAN", "$")), el("PRE", "ls")),
    json,
  );
  expect(passageText(input)).toBe("ls");
  expect(passageText(withAttributes({ open: "" }, json))).toBe("{}");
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
