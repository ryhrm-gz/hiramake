import { Option } from "effect"
import { type Html, Markdown, MarkdownParser } from "effect/ui/html"

/** Renders assistant Markdown leniently so partial or raw-HTML output never throws. */
export const renderMarkdown = <Msg>(h: Html.H<Msg>, text: string) => {
  const { document } = MarkdownParser.parseMarkdownLenient(text)
  return Markdown.view(h, document, {
    views: {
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
          lang !== undefined && lang !== "" && h.div.class("md-code-header").children(lang),
          h.pre.class("code-block").children(h.code.children(block.value)),
        )
      },
    },
  }).class("markdown-body")
}
