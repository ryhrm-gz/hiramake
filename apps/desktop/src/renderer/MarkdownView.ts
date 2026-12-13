import * as stylex from "@stylexjs/stylex"
import { Option } from "effect"
import { type Html, Markdown, MarkdownParser } from "effect/ui/html"
import { sharedStyles } from "./sharedStyles"
import { colors, fonts } from "./tokens.stylex"

const styles = stylex.create({
  body: {
    overflowWrap: "anywhere",
    lineHeight: 1.55,
  },
  paragraph: {
    marginTop: { default: "0.5em", ":first-child": 0 },
    marginBottom: { default: "0.5em", ":last-child": 0 },
  },
  heading: {
    marginTop: { default: "0.8em", ":first-child": 0 },
    marginBottom: { default: "0.35em", ":last-child": 0 },
    lineHeight: 1.3,
    fontWeight: 600,
  },
  h1: {
    fontSize: "1.25em",
  },
  h2: {
    fontSize: "1.12em",
  },
  h3: {
    fontSize: "1.02em",
  },
  list: {
    marginTop: { default: "0.5em", ":first-child": 0 },
    marginBottom: { default: "0.5em", ":last-child": 0 },
    paddingLeft: "1.4em",
  },
  listItem: {
    marginTop: { default: "0.2em", ":first-child": 0 },
  },
  blockquote: {
    marginTop: { default: "0.6em", ":first-child": 0 },
    marginBottom: { default: "0.6em", ":last-child": 0 },
    paddingBlock: 2,
    paddingInline: 12,
    borderLeftWidth: 3,
    borderLeftStyle: "solid",
    borderLeftColor: colors.borderFocus,
    color: colors.textSecondary,
  },
  hr: {
    borderWidth: 0,
    borderStyle: "none",
    borderTopWidth: 1,
    borderTopStyle: "solid",
    borderTopColor: colors.border,
    marginTop: { default: "0.9em", ":first-child": 0 },
    marginBottom: { default: "0.9em", ":last-child": 0 },
  },
  table: {
    borderCollapse: "collapse",
    marginTop: { default: "0.6em", ":first-child": 0 },
    marginBottom: { default: "0.6em", ":last-child": 0 },
    fontSize: 13,
    width: "100%",
  },
  tableCell: {
    borderWidth: 1,
    borderStyle: "solid",
    borderColor: colors.border,
    paddingBlock: 6,
    paddingInline: 10,
  },
  tableHeaderCell: {
    backgroundColor: colors.bgElevated,
    fontWeight: 600,
  },
  alignLeft: {
    textAlign: "left",
  },
  alignCenter: {
    textAlign: "center",
  },
  alignRight: {
    textAlign: "right",
  },
  inlineCode: {
    fontFamily: fonts.mono,
    fontSize: "0.9em",
    backgroundColor: colors.bgInput,
    borderWidth: 1,
    borderStyle: "solid",
    borderColor: colors.border,
    borderRadius: 4,
    paddingBlock: 1,
    paddingInline: 5,
  },
  codeWrap: {
    marginTop: { default: "0.6em", ":first-child": 0 },
    marginBottom: { default: "0.6em", ":last-child": 0 },
    borderWidth: 1,
    borderStyle: "solid",
    borderColor: colors.border,
    borderRadius: 6,
    overflow: "hidden",
    backgroundColor: colors.bgInput,
  },
  codeHeader: {
    paddingBlock: 4,
    paddingInline: 10,
    fontFamily: fonts.mono,
    fontSize: 11,
    color: colors.textMuted,
    backgroundColor: colors.bgElevated,
    borderBottomWidth: 1,
    borderBottomStyle: "solid",
    borderBottomColor: colors.border,
  },
  embeddedCodeBlock: {
    borderWidth: 0,
    borderStyle: "none",
    borderRadius: 0,
  },
  link: {
    color: { default: colors.link, ":hover": colors.linkHover },
    textDecoration: "underline",
    textUnderlineOffset: 2,
  },
})

const headingSizeStyles = {
  1: styles.h1,
  2: styles.h2,
  3: styles.h3,
  4: false,
  5: false,
  6: false,
} as const

const cellAlignStyles = {
  None: false,
  Left: styles.alignLeft,
  Center: styles.alignCenter,
  Right: styles.alignRight,
} as const

/** Renders assistant Markdown leniently so partial or raw-HTML output never throws. */
export function renderMarkdown<Msg>(h: Html.H<Msg>, text: string) {
  const { document } = MarkdownParser.parseMarkdownLenient(text)
  return Markdown.view(h, document, {
    views: {
      Paragraph: (h, _paragraph, content) => h.p.attrs(stylex.attrs(styles.paragraph)).children(content),
      Heading: (h, { level }, content) =>
        (h[`h${level}`] as typeof h.h1)
          .attrs(stylex.attrs(styles.heading, headingSizeStyles[level]))
          .children(content),
      List: (h, { isOrdered, startNumber }, items) =>
        (isOrdered
          ? h.ol.attr("start", Option.getOrUndefined(Option.map(startNumber, String)))
          : h.ul)
          .attrs(stylex.attrs(styles.list))
          .children(items),
      ListItem: (h, { checked }, blocks) =>
        h.li
          .attrs(stylex.attrs(styles.listItem))
          .children(
            Option.isSome(checked)
              ? [h.input.attr("type", "checkbox").disabled(true).checked(checked.value), ...blocks]
              : blocks,
          ),
      Blockquote: (h, _blockquote, blocks) => h.blockquote.attrs(stylex.attrs(styles.blockquote)).children(blocks),
      ThematicBreak: (h) => h.hr.attrs(stylex.attrs(styles.hr)),
      Table: (h, _table, headerRow, bodyRows) =>
        h.table.attrs(stylex.attrs(styles.table)).children(h.thead.children(headerRow), h.tbody.children(bodyRows)),
      TableCell: (h, _tableCell, content, alignment, isHeader) =>
        ((isHeader ? h.th : h.td) as typeof h.th)
          .attrs(stylex.attrs(styles.tableCell, isHeader && styles.tableHeaderCell, cellAlignStyles[alignment]))
          .children(content),
      InlineCode: (h, { value }) => h.code.attrs(stylex.attrs(styles.inlineCode)).children(value),
      Link: (h, { title, url }, content) =>
        Markdown.isAllowedUrl(url)
          ? h.a
            .attrs({
              href: url,
              title: Option.getOrUndefined(title),
              target: "_blank",
              rel: "noopener noreferrer",
            })
            .attrs(stylex.attrs(styles.link))
            .children(content)
          : h.span.children(content),
      CodeBlock: (h, block) => {
        const lang = Option.getOrUndefined(block.language)
        return h.div.attrs(stylex.attrs(styles.codeWrap)).children(
          lang !== undefined &&
            lang !== "" &&
            h.div.attr("data-testid", "md-code-header").attrs(stylex.attrs(styles.codeHeader)).children(lang),
          h.pre.attrs(stylex.attrs(sharedStyles.codeBlock, styles.embeddedCodeBlock)).children(h.code.children(block.value)),
        )
      },
    },
  }).attrs(stylex.attrs(styles.body))
}
