import { expect, test } from "bun:test";
import { parseFileMarkdown } from "../src/components/files/lib/fileMarkdown";
import {
  leafSourcedElements,
  lineAtViewportTop,
  scrollTopForLine,
  type SourcedBox,
} from "../src/components/files/lib/KeepScroll";

test("parseFileMarkdown parses YAML frontmatter and preserves source line numbers on body blocks", () => {
  const source = [
    "---",
    "name: effect-ui",
    "order: 3 # comment",
    "tags: [a, b]",
    "metadata:",
    "  author: team",
    "---",
    "",
    "# Title",
    "",
    "First line",
    "Second line",
  ].join("\n");

  const { frontmatter, document } = parseFileMarkdown(source);
  expect(frontmatter).toEqual({
    endLine: 7,
    entries: [
      { key: "name", value: "effect-ui" },
      { key: "order", value: 3 },
      { key: "tags", value: ["a", "b"] },
      { key: "metadata", value: { author: "team" } },
    ],
  });
  expect(document.blocks.map((block) => [block._tag, block.position?.start.line, block.position?.end.line])).toEqual([
    ["Heading", 9, 9],
    ["Paragraph", 11, 12],
  ]);
});

test("parseFileMarkdown falls back to plain Markdown when a leading --- block is not a valid YAML mapping", () => {
  const horizontalRules = ["---", "", "# Heading", "", "Some text", "", "---"].join("\n");
  const parsedRules = parseFileMarkdown(horizontalRules);
  expect(parsedRules.frontmatter).toBeNull();
  expect(parsedRules.document.blocks.map((block) => block._tag)).toEqual([
    "ThematicBreak",
    "Heading",
    "Paragraph",
    "ThematicBreak",
  ]);

  const invalidYaml = ["---", "name: [unclosed", "---", "", "# Body"].join("\n");
  const parsedInvalid = parseFileMarkdown(invalidYaml);
  expect(parsedInvalid.frontmatter).toBeNull();
  expect(parsedInvalid.document.blocks.length).toBeGreaterThan(1);

  const emptyFrontmatter = ["---", "---", "", "# Body"].join("\n");
  const parsedEmpty = parseFileMarkdown(emptyFrontmatter);
  expect(parsedEmpty.frontmatter).toBeNull();
  expect(parsedEmpty.document.blocks.some((block) => block._tag === "Heading")).toBe(true);
});

test("lineAtViewportTop and scrollTopForLine map between scroll offset and source lines", () => {
  // Container top is at y=100; boxes are laid out as if scrollTop=0.
  const boxes: ReadonlyArray<SourcedBox> = [
    { start: 1, end: 1, top: 120, bottom: 160 },
    { start: 3, end: 5, top: 180, bottom: 240 },
    { start: 10, end: 20, top: 260, bottom: 480 }, // 11 lines, 20px per line
  ];

  // Top of container maps to line 1.
  expect(lineAtViewportTop(boxes, 100, 0)).toBe(1);
  expect(scrollTopForLine(boxes, 100, 0, 1)).toBe(0);

  // Exact block starts and gap lines.
  expect(scrollTopForLine(boxes, 100, 0, 3)).toBe(80);
  expect(scrollTopForLine(boxes, 100, 0, 7)).toBe(160); // gap before line 10 lands at line 10

  // Inside a multi-line block (lines 10-20, 220px tall -> 20px per line).
  const line15Scroll = scrollTopForLine(boxes, 100, 0, 15);
  expect(line15Scroll).toBe(260); // 160 + (5/11) * 220

  // Shifting boxes up by `line15Scroll` simulates being scrolled there.
  const scrolled = boxes.map((box) => ({ ...box, top: box.top - line15Scroll, bottom: box.bottom - line15Scroll }));
  expect(lineAtViewportTop(scrolled, 100, line15Scroll)).toBe(15);
});

test("parseFileMarkdown supports CRLF frontmatter combined with HTML blocks", () => {
  const source = ["---", "title: Demo", "---", "", '<p align="center">Hello</p>'].join("\r\n");
  const { frontmatter, document } = parseFileMarkdown(source);
  expect(frontmatter).toEqual({ endLine: 3, entries: [{ key: "title", value: "Demo" }] });
  expect(document.blocks).toMatchObject([
    {
      _tag: "Paragraph",
      align: "center",
      content: [{ _tag: "Text", value: "Hello" }],
      position: { start: { line: 5 }, end: { line: 5 } },
    },
  ]);
});

test("leafSourcedElements skips elements hidden inside a closed details block except its summary", () => {
  type FakeEl = {
    tagName: string;
    attrs: Record<string, string>;
    parentElement: FakeEl | null;
    children: Array<FakeEl>;
    hasAttribute: (name: string) => boolean;
    contains: (other: FakeEl) => boolean;
  };
  const el = (tagName: string, attrs: Record<string, string> = {}, children: Array<FakeEl> = []): FakeEl => {
    const node: FakeEl = {
      tagName,
      attrs,
      parentElement: null,
      children,
      hasAttribute: (name) => Object.hasOwn(attrs, name),
      contains: (other) => node === other || node.children.some((child) => child.contains(other)),
    };
    for (const child of children) child.parentElement = node;
    return node;
  };

  const closedSummary = el("SUMMARY", { "data-source-line": "2" });
  const closedBody = el("P", { "data-source-line": "4" });
  const closedDetails = el("DETAILS", { "data-source-line": "1" }, [closedSummary, closedBody]);

  const openSummary = el("SUMMARY", { "data-source-line": "8" });
  const openBody = el("P", { "data-source-line": "10" });
  const openDetails = el("DETAILS", { "data-source-line": "7", open: "" }, [openSummary, openBody]);

  const after = el("P", { "data-source-line": "14" });
  const all = [closedDetails, closedSummary, closedBody, openDetails, openSummary, openBody, after];
  const container = { querySelectorAll: () => all } as unknown as Element;

  expect(leafSourcedElements(container)).toEqual([
    closedSummary,
    openSummary,
    openBody,
    after,
  ] as unknown as ReadonlyArray<Element>);
});
