import { expect, test } from "bun:test";
import { Option } from "effect";
import { MarkdownParser } from "effect/ui/html";
import { toRichMarkdown } from "../src/parsers/MarkdownHtml";

const parse = (source: string) => {
  const { document, problems } = MarkdownParser.parseMarkdownLenient(source, {
    islands: {},
    inlineIslands: {},
    positions: true,
  });
  return toRichMarkdown(document, problems, source);
};

test("parses centered HTML header blocks with image, heading, description, and links", () => {
  const source = [
    '<p align="center"> <img src="packages/design/app-icons/AppIcon.png" alt="hiramake" width="120" height="120" /> </p>',
    '<h1 align="center">hiramake</h1>',
    '<p align="center"> A macOS menu bar app for running coding agents in Git worktrees. </p>',
    '<p align="center"> English | <a href="README.ja.md">日本語</a> </p>',
  ].join("\n");

  const { blocks } = parse(source);
  expect(blocks).toHaveLength(4);
  expect(blocks[0]).toMatchObject({
    _tag: "Paragraph",
    align: "center",
    content: [
      {
        _tag: "RichImage",
        url: "packages/design/app-icons/AppIcon.png",
        alt: "hiramake",
        width: "120px",
        height: "120px",
        align: null,
      },
    ],
    position: { start: { line: 1 }, end: { line: 1 } },
  });
  expect(blocks[1]).toMatchObject({
    _tag: "Heading",
    level: 1,
    align: "center",
    content: [{ _tag: "Text", value: "hiramake" }],
    position: { start: { line: 2 }, end: { line: 2 } },
  });
  expect(blocks[2]).toMatchObject({
    _tag: "Paragraph",
    align: "center",
    content: [{ _tag: "Text", value: "A macOS menu bar app for running coding agents in Git worktrees." }],
    position: { start: { line: 3 }, end: { line: 3 } },
  });
  expect(blocks[3]).toMatchObject({
    _tag: "Paragraph",
    align: "center",
    content: [
      { _tag: "Text", value: "English | " },
      { _tag: "Link", url: "README.ja.md", title: Option.none(), content: [{ _tag: "Text", value: "日本語" }] },
    ],
    position: { start: { line: 4 }, end: { line: 4 } },
  });
});

test("parses inline HTML images inside Markdown headings", () => {
  const { blocks } = parse(
    '# <img src="packages/design/app-icons/AppIcon.png" alt="" width="32" height="32" align="absmiddle" /> hiramake',
  );
  expect(blocks).toEqual([
    expect.objectContaining({
      _tag: "Heading",
      level: 1,
      content: [
        {
          _tag: "RichImage",
          url: "packages/design/app-icons/AppIcon.png",
          alt: "",
          title: null,
          width: "32px",
          height: "32px",
          align: "middle",
        },
        { _tag: "Text", value: " hiramake" },
      ],
    }),
  ]);
});

test("wraps multi-block Markdown inside HTML container tags such as div and details", () => {
  const divSource = ['<div align="center">', "", "# Title", "", "Body text", "", "</div>"].join("\n");
  const { blocks: divBlocks } = parse(divSource);
  expect(divBlocks).toEqual([
    expect.objectContaining({
      _tag: "HtmlBlock",
      tag: "div",
      align: "center",
      blocks: [
        expect.objectContaining({ _tag: "Heading", level: 1, content: [{ _tag: "Text", value: "Title" }] }),
        expect.objectContaining({ _tag: "Paragraph", content: [{ _tag: "Text", value: "Body text" }] }),
      ],
    }),
  ]);

  const detailsSource = ["<details open>", "<summary>More</summary>", "", "- one", "- two", "", "</details>"].join(
    "\n",
  );
  const { blocks: detailsBlocks } = parse(detailsSource);
  expect(detailsBlocks).toEqual([
    expect.objectContaining({
      _tag: "HtmlBlock",
      tag: "details",
      open: true,
      blocks: [
        expect.objectContaining({
          _tag: "HtmlBlock",
          tag: "summary",
          blocks: [expect.objectContaining({ _tag: "Paragraph", content: [{ _tag: "Text", value: "More" }] })],
        }),
        expect.objectContaining({ _tag: "List", isOrdered: false }),
      ],
    }),
  ]);
});

test("parses HTML tables with nested blocks, GFM tables with br, summary headings, and pre blocks", () => {
  const mdTable = ["| Col | Note |", "| --- | --- |", "| 1 | line1<br>line2 |"].join("\n");
  expect(parse(mdTable).blocks[0]).toMatchObject({
    _tag: "Table",
    bodyRows: [
      {
        cells: [
          { blocks: [{ _tag: "Paragraph", content: [{ _tag: "Text", value: "1" }] }] },
          {
            blocks: [
              {
                _tag: "Paragraph",
                content: [{ _tag: "Text", value: "line1" }, { _tag: "HardBreak" }, { _tag: "Text", value: "line2" }],
              },
            ],
          },
        ],
      },
    ],
  });

  const htmlTable =
    '<table><tr><th>A</th><th>B</th></tr><tr><td colspan="2"><p>Para</p><ul><li>Item</li></ul></td></tr></table>';
  expect(parse(htmlTable).blocks[0]).toMatchObject({
    _tag: "Table",
    headerRows: [{ cells: [{ isHeader: true }, { isHeader: true }] }],
    bodyRows: [
      {
        cells: [
          {
            isHeader: false,
            colSpan: 2,
            blocks: [
              expect.objectContaining({ _tag: "Paragraph", content: [{ _tag: "Text", value: "Para" }] }),
              expect.objectContaining({ _tag: "List", isOrdered: false }),
            ],
          },
        ],
      },
    ],
  });

  const summaryHeading = "<details><summary><h3>Title</h3></summary><p>Body</p></details>";
  expect(parse(summaryHeading).blocks[0]).toMatchObject({
    _tag: "HtmlBlock",
    tag: "details",
    blocks: [
      expect.objectContaining({
        _tag: "HtmlBlock",
        tag: "summary",
        blocks: [expect.objectContaining({ _tag: "Heading", level: 3, content: [{ _tag: "Text", value: "Title" }] })],
      }),
      expect.objectContaining({ _tag: "Paragraph", content: [{ _tag: "Text", value: "Body" }] }),
    ],
  });

  const preBlock = [
    '<pre><code class="language-sh">',
    "# comment",
    "  indented",
    "",
    "echo &lt;div&gt;x&lt;/div&gt;",
    "</code></pre>",
  ].join("\n");
  expect(parse(preBlock).blocks).toEqual([
    expect.objectContaining({
      _tag: "CodeBlock",
      language: Option.some("sh"),
      value: "# comment\n  indented\n\necho <div>x</div>",
    }),
  ]);

  const picture =
    '<picture><source media="(prefers-color-scheme: dark)" srcset="dark.png"><img src="light.png" alt="Logo" width="64"></picture>';
  expect(parse(picture).blocks[0]).toMatchObject({
    _tag: "Paragraph",
    content: [{ _tag: "RichImage", url: "light.png", alt: "Logo", width: "64px", height: null }],
  });
});

test("never drops prose for unclosed script/style, style containing lists, or type/HTML words", () => {
  const unclosedScript = ["Add a <script> tag to index.html.", "", "## Next", "", "Still here."].join("\n");
  const { blocks: scriptBlocks } = parse(unclosedScript);
  expect(scriptBlocks).toHaveLength(3);
  expect(scriptBlocks[0]).toMatchObject({
    _tag: "Paragraph",
    content: [{ _tag: "Text", value: "Add a <script> tag to index.html." }],
  });
  expect(scriptBlocks[1]).toMatchObject({ _tag: "Heading", level: 2, content: [{ _tag: "Text", value: "Next" }] });
  expect(scriptBlocks[2]).toMatchObject({ _tag: "Paragraph", content: [{ _tag: "Text", value: "Still here." }] });

  const styleWithList = ["<style>", "- not a list", "</style>", "", "After style."].join("\n");
  expect(parse(styleWithList).blocks).toEqual([
    expect.objectContaining({ _tag: "Paragraph", content: [{ _tag: "Text", value: "After style." }] }),
  ]);

  const proseTags = "Use Array<Link>, Promise<object>, Effect<Option>, and add a <button> to the <form>.";
  expect(parse(proseTags).blocks).toEqual([
    expect.objectContaining({ _tag: "Paragraph", content: [{ _tag: "Text", value: proseTags }] }),
  ]);
});

test("preserves escaped tags, HTML entities, code blocks, and mixed escaped+raw tags on the same line", () => {
  const escaped = '\\<p align="center">not html\\</p>';
  expect(parse(escaped).blocks).toEqual([
    expect.objectContaining({
      _tag: "Paragraph",
      content: [{ _tag: "Text", value: '<p align="center">not html</p>' }],
    }),
  ]);

  const boldEscaped = "**\\<script>** and **&lt;div&gt;**";
  expect(parse(boldEscaped).blocks).toEqual([
    expect.objectContaining({
      _tag: "Paragraph",
      content: [
        { _tag: "Strong", content: [{ _tag: "Text", value: "<script>" }] },
        { _tag: "Text", value: " and " },
        { _tag: "Strong", content: [{ _tag: "Text", value: "<div>" }] },
      ],
    }),
  ]);

  const entityInCell = "<table><tr><td>&lt;input&gt;</td></tr></table>";
  expect(parse(entityInCell).blocks[0]).toMatchObject({
    _tag: "Table",
    bodyRows: [{ cells: [{ blocks: [{ _tag: "Paragraph", content: [{ _tag: "Text", value: "<input>" }] }] }] }],
  });

  const mixedLine = "&lt;div&gt; <div>real</div>";
  expect(parse(mixedLine).blocks).toEqual([
    expect.objectContaining({ _tag: "Paragraph", content: [{ _tag: "Text", value: "<div>" }] }),
    expect.objectContaining({
      _tag: "HtmlBlock",
      tag: "div",
      blocks: [expect.objectContaining({ _tag: "Paragraph", content: [{ _tag: "Text", value: "real" }] })],
    }),
  ]);

  const code = ["```html", '<p align="center">code</p>', "```", "", "Use `<p>` or `Array<string>`."].join("\n");
  const { blocks: codeBlocks } = parse(code);
  expect(codeBlocks[0]).toMatchObject({ _tag: "CodeBlock", value: '<p align="center">code</p>' });
  expect(codeBlocks[1]).toMatchObject({
    _tag: "Paragraph",
    content: [
      { _tag: "Text", value: "Use " },
      { _tag: "InlineCode", value: "<p>" },
      { _tag: "Text", value: " or " },
      { _tag: "InlineCode", value: "Array<string>" },
      { _tag: "Text", value: "." },
    ],
  });
});

test("handles multiline inline elements, multi-paragraph <p>, accurate line spans, CRLF, and hostile input", () => {
  const multilineInline = "*a\nb* <kbd>K</kbd>";
  expect(parse(multilineInline).blocks[0]).toMatchObject({
    _tag: "Paragraph",
    content: [
      { _tag: "Emphasis", content: [{ _tag: "Text", value: "a\nb" }] },
      { _tag: "Text", value: " " },
      { _tag: "HtmlInline", tag: "kbd", content: [{ _tag: "Text", value: "K" }] },
    ],
  });

  const multiParaP = ['<p align="center">', "", "foo", "", "bar", "", "</p>"].join("\n");
  expect(parse(multiParaP).blocks).toEqual([
    expect.objectContaining({ _tag: "Paragraph", align: "center", content: [{ _tag: "Text", value: "foo" }] }),
    expect.objectContaining({ _tag: "Paragraph", align: "center", content: [{ _tag: "Text", value: "bar" }] }),
  ]);

  const divSpan = ["<div>", "text", "</div>"].join("\n");
  expect(parse(divSpan).blocks[0]).toMatchObject({
    _tag: "HtmlBlock",
    tag: "div",
    blocks: [
      {
        _tag: "Paragraph",
        content: [{ _tag: "Text", value: "text" }],
        position: { start: { line: 2 }, end: { line: 2 } },
      },
    ],
  });

  const crlf = '<p align="center">\r\n  <img src="a.png" title="&toString;" width="40" />\r\n</p>';
  expect(parse(crlf).blocks[0]).toMatchObject({
    _tag: "Paragraph",
    align: "center",
    content: [{ _tag: "RichImage", url: "a.png", title: "&toString;", width: "40px" }],
  });

  const deep = "<div>".repeat(2000) + "leaf" + "</div>".repeat(2000);
  expect(parse(deep).blocks.length).toBeGreaterThan(0);

  const unclosedComments = `${"\\<!-- ".repeat(5000)}<br>end`;
  expect(parse(unclosedComments).blocks.length).toBeGreaterThan(0);
});

test("strips scripts, styles, event handlers, and disallowed URL schemes", () => {
  const malicious =
    '<script>alert(1)</script><style>body{display:none}</style><p align="center" onclick="alert(2)">ok <a href="javascript:alert(3)">bad</a> <img src="javascript:alert(4)" alt="no" /> <img src="ok.png" width="bad" onerror="alert(5)" /></p>';
  const { blocks } = parse(malicious);
  expect(blocks).toEqual([
    expect.objectContaining({
      _tag: "Paragraph",
      align: "center",
      content: [
        { _tag: "Text", value: "ok bad  " },
        { _tag: "RichImage", url: "ok.png", alt: "", title: null, width: null, height: null, align: null },
      ],
    }),
  ]);
});
