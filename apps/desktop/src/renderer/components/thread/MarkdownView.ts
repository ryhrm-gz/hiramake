import { Option } from "effect"
import { type Html, Markdown, MarkdownParser } from "effect/ui/html"
import "./MarkdownView.css"

const headingSizeClasses = {
  1: "md-h1",
  2: "md-h2",
  3: "md-h3",
  4: false,
  5: false,
  6: false,
} as const

const cellAlignClasses = {
  None: false,
  Left: "md-align-left",
  Center: "md-align-center",
  Right: "md-align-right",
} as const

/** Renders assistant Markdown leniently so partial or raw-HTML output never throws. */
export function renderMarkdown<Msg>(h: Html.H<Msg>, text: string) {
  const { document } = MarkdownParser.parseMarkdownLenient(text)
  return Markdown.view(h, document, {
    views: {
      Paragraph: (h, _paragraph, content) => h.p.class("md-paragraph").children(content),
      Heading: (h, { level }, content) =>
        (h[`h${level}`] as typeof h.h1)
          .class("md-heading", headingSizeClasses[level])
          .children(content),
      List: (h, { isOrdered, startNumber }, items) =>
        (isOrdered
          ? h.ol.attr("start", Option.getOrUndefined(Option.map(startNumber, String)))
          : h.ul)
          .class("md-list")
          .children(items),
      ListItem: (h, { checked }, blocks) =>
        h.li
          .class("md-list-item")
          .children(
            Option.isSome(checked)
              ? [
                h.input
                  .attr("type", "checkbox")
                  .class("md-task-checkbox")
                  .disabled(true)
                  .checked(checked.value),
                ...blocks,
              ]
              : blocks,
          ),
      Blockquote: (h, _blockquote, blocks) => h.blockquote.class("md-blockquote").children(blocks),
      ThematicBreak: (h) => h.hr.class("md-hr"),
      Table: (h, _table, headerRow, bodyRows) =>
        h.table.class("md-table").children(h.thead.children(headerRow), h.tbody.children(bodyRows)),
      TableCell: (h, _tableCell, content, alignment, isHeader) =>
        ((isHeader ? h.th : h.td) as typeof h.th)
          .class("md-table-cell", isHeader && "md-table-header-cell", cellAlignClasses[alignment])
          .children(content),
      InlineCode: (h, { value }) => h.code.class("md-inline-code").children(value),
      Link: (h, { title, url }, content) =>
        Markdown.isAllowedUrl(url)
          ? h.a
            .attrs({
              href: url,
              title: Option.getOrUndefined(title),
              target: "_blank",
              rel: "noopener noreferrer",
            })
            .class("md-link")
            .children(content)
          : h.span.children(content),
      CodeBlock: (h, block) => {
        const lang = Option.getOrUndefined(block.language)
        return h.div.class("md-code-wrap").children(
          lang !== undefined &&
            lang !== "" &&
            h.div.attr("data-testid", "md-code-header").class("md-code-header").children(lang),
          h.pre.class("code-block", "md-embedded-code-block").children(h.code.children(block.value)),
        )
      },
    },
  }).class("md-body")
}
