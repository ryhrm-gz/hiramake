import { expect, test } from "bun:test";
import { formatQuote, parseQuotes, parseSkill } from "@hiramake/protocol";
import {
  LINE_NUMBER,
  LINE_SIGN,
  SOURCE_LINE,
  SOURCE_LINE_END,
  UNQUOTED,
} from "../src/components/comment/lib/commentable";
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

test("code keeps its blank lines, also in a list, and what is around it doesn't", () => {
  const code = el("PRE", el("CODE", "def a():\n  1\n\n\ndef b():\n"));
  expect(passageText(el("DIV", el("P", "Before"), el("DIV", "\n"), code, el("P", "after")))).toBe(
    "Before\ndef a():\n  1\n\n\ndef b():\nafter",
  );
  expect(passageText(el("UL", el("LI", "one", code)))).toBe("- one\n  def a():\n    1\n\n\n  def b():");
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

test("a blank line of a diff is still one of its lines", () => {
  const lines = el("DIV", row(" ", 1, "a"), row(" ", 2, ""), row(" ", 3, "b"), row("+", 4, ""));
  expect(passageFrom("a.ts", lines)).toBe("a.ts:1-4\n a\n \n b\n+");
});

test("a source goes before the text once, and only before some text", () => {
  expect(passageFrom("$ bun test", el("PRE", "ok\n  1 pass"))).toBe("$ bun test\nok\n  1 pass");
  expect(passageFrom("src/a.ts", el("DIV", "src/a.ts"))).toBe("src/a.ts");
  expect(passageFrom("src/a.ts", el("DIV", " "))).toBe("");
});

test("rendered Markdown blocks carry their source line range into quotes", () => {
  const sourced = (start: number, end: number, tree: TextTree) =>
    withAttributes({ [SOURCE_LINE]: String(start), [SOURCE_LINE_END]: String(end) }, tree);

  // Single block (or a selection inside one wrapped with its source line span).
  expect(passageFrom("docs/guide.md", sourced(8, 9, el("SPAN", "First paragraph")))).toBe(
    "docs/guide.md:8-9\nFirst paragraph",
  );
  expect(passageFrom("docs/guide.md", sourced(6, 6, el("H1", "Heading")))).toBe("docs/guide.md:6\nHeading");

  // Selection across multiple blocks spans from the first start to the last end.
  expect(
    passageFrom(
      "docs/guide.md",
      el("#document-fragment", sourced(6, 6, el("H1", "Heading")), sourced(8, 9, el("P", "Body"))),
    ),
  ).toBe("docs/guide.md:6-9\nHeading\nBody");

  // Narrower selected child blocks take precedence over enclosing container blocks (such as a list item with an unselected sublist).
  const partialList = sourced(
    11,
    13,
    el(
      "UL",
      sourced(11, 11, el("LI", sourced(11, 11, el("P", "one")))),
      sourced(12, 13, el("LI", sourced(12, 12, el("P", "two")))),
    ),
  );
  expect(passageFrom("docs/guide.md", partialList)).toBe("docs/guide.md:11-12\n- one\n- two");

  // Empty cloned boundary blocks (as from a triple-click extending to the start of the next block) are ignored.
  expect(
    passageFrom(
      "docs/guide.md",
      el("#document-fragment", sourced(6, 6, el("H1", "Heading")), sourced(8, 9, el("P", ""))),
    ),
  ).toBe("docs/guide.md:6\nHeading");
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

test("a message starts with a skill only as the composer reads one", () => {
  expect(parseSkill("/review @src/a.ts")).toEqual({ name: "review", rest: " @src/a.ts" });
  expect(parseSkill("\n /plugin:review")).toEqual({ name: "plugin:review", rest: "" });
  for (const text of ["", "/", "/usr/bin を見て", "run /review", "//review"]) expect(parseSkill(text)).toBeNull();
});
