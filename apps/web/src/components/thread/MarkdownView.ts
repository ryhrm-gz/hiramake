import { Option, Schema } from "effect";
import { type Html, Markdown, MarkdownParser } from "effect/ui/html";
import { codeBlockClass } from "../kit/lib/styles";
import { quoteClass } from "./lib/styles";
import { ArtifactFrame } from "./ArtifactFrame";

const headingSizeClasses = {
  1: "text-[1.25em]",
  2: "text-[1.12em]",
  3: "text-[1.02em]",
  4: "text-[1em]",
  5: "text-[0.83em]",
  6: "text-[0.67em]",
} as const;

const cellAlignClasses = {
  None: false,
  Left: "text-left",
  Center: "text-center",
  Right: "text-right",
} as const;

/** A relative URL would be one of hiramake's own server, which has no such page: an agent means a file with it. */
const isElsewhere = (url: string): boolean => /^(https?|mailto):/i.test(url);

/** A link to the user's browser, or only `content` with the URL in its tip where it leads nowhere. */
const link = <Msg, R>(
  h: Html.H<Msg>,
  url: string,
  title: Option.Option<string>,
  content: Markdown.InlineContent<Msg, R>,
) =>
  isElsewhere(url)
    ? h.a
        .attrs({ href: url, title: Option.getOrUndefined(title), target: "_blank", rel: "noopener noreferrer" })
        .class("text-cy underline underline-offset-2 hover:text-tx")
        .children(content)
    : h.span.attr("title", url).children(content);

/** What a line such as `::artifact{id="…"}` can stand for (`artifactDirective`). Any other stays text. */
const Islands = { artifact: Schema.Struct({ id: Schema.NonEmptyString }) };

/** Renders assistant Markdown leniently so partial or raw-HTML output never throws. */
export function renderMarkdown<Msg>(h: Html.H<Msg>, text: string) {
  const { document } = MarkdownParser.parseMarkdownLenient(text, { islands: Islands, inlineIslands: {} });
  return Markdown.view(h, document, {
    islands: Markdown.islandsFor(Islands, {
      artifact: (h: Html.H<Msg>, { id }, _content, occurrence) =>
        ArtifactFrame(h, { key: `artifact-${occurrence}-${id}`, props: { id } }),
    }),
    views: {
      Paragraph: (h, _paragraph, content) => h.p.class("my-[0.5em] first:mt-0 last:mb-0").children(content),
      Heading: (h, { level }, content) =>
        (h[`h${level}`] as typeof h.h1)
          .class("mt-[0.8em] mb-[0.35em] leading-[1.3] font-semibold first:mt-0 last:mb-0", headingSizeClasses[level])
          .children(content),
      List: (h, { isOrdered, startNumber }, items) =>
        (isOrdered
          ? h.ol.class("list-decimal").attr("start", Option.getOrUndefined(Option.map(startNumber, String)))
          : h.ul.class("list-disc [ul_&]:list-[circle]")
        )
          .class("my-[0.5em] pl-[1.4em] first:mt-0 last:mb-0")
          .children(items),
      ListItem: (h, { checked }, blocks) =>
        h.li
          .class("mt-[0.2em] first:mt-0")
          .children(
            Option.isSome(checked)
              ? [
                  h.input.attr("type", "checkbox").class("me-[0.4em] accent-cy").disabled(true).checked(checked.value),
                  ...blocks,
                ]
              : blocks,
          ),
      Blockquote: (h, _blockquote, blocks) =>
        h.blockquote
          .class("my-[0.6em] py-0.5 first:mt-0 last:mb-0", quoteClass)
          .children(blocks),
      ThematicBreak: (h) => h.hr.class("border-t border-ui my-[0.9em] first:mt-0 last:mb-0"),
      Table: (h, _table, headerRow, bodyRows) =>
        h.table
          .class("my-[0.6em] text-sm w-full first:mt-0 last:mb-0")
          .children(h.thead.children(headerRow), h.tbody.children(bodyRows)),
      TableCell: (h, _tableCell, content, alignment, isHeader) =>
        ((isHeader ? h.th : h.td) as typeof h.th)
          .class("border border-ui-2 py-1.5 px-2.5", isHeader && "bg-ui font-semibold", cellAlignClasses[alignment])
          .children(content),
      InlineCode: (h, { value }) =>
        h.code.class("font-mono text-[0.88em] bg-ui rounded-sm py-0.5 px-1.25").children(value),
      Link: (h, { title, url }, content) => link(h, url, title, content),
      // The page may load none from elsewhere (`WebFiles.ts`).
      Image: (h, { alt, title, url }) => link(h, url, title, [alt === "" ? url : alt]),
      CodeBlock: (h, block) => {
        const lang = Option.getOrUndefined(block.language);
        return h.div
          .class("my-[0.6em] border border-ui rounded-xl overflow-hidden bg-bg first:mt-0 last:mb-0")
          .children(
            lang !== undefined &&
              h.div
                .attr("data-testid", "md-code-header")
                .class("py-1.5 px-2.5 font-mono text-2xs text-tx-2 bg-bg-2 border-b border-ui")
                .children(lang),
            h.pre.class(codeBlockClass("embedded")).children(h.code.children(block.value)),
          );
      },
    },
  }).class("wrap-anywhere leading-[1.55]");
}
