import { Option, Schema } from "effect";
import { type Html, Markdown, MarkdownParser } from "effect/ui/html";
import { codeBlockClass, focusRingClass } from "../kit/lib/styles";
import type { FileReference } from "../files/lib/fileReferences";
import { quoteClass } from "./lib/styles";
import type { ArtifactUrl } from "../../services/Artifacts";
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

const inlineCodeClass = "font-mono text-[0.88em] bg-ui rounded-sm py-0.5 px-1.25";

/** The files that the text names, as code or in a link, and what a press on one does. */
interface FileLinks<Msg> {
  readonly files: ReadonlyArray<FileReference>;
  readonly onOpen: (reference: FileReference) => Msg;
}

/** `button`: a file that the text names, which opens it. */
const FileLink = <Msg>(h: Html.H<Msg>, reference: FileReference, onPress: Msg) =>
  h.button
    .attrs({ type: "button", title: reference.file })
    // Its text can still be selected, as that of the reply around it.
    .class("text-start text-cy cursor-pointer select-text hover:underline underline-offset-2", focusRingClass)
    .on("click", onPress);

/** The text of a link. What is a button elsewhere is not one in it. */
const linkContent = <Msg>(h: Html.H<Msg>, content: ReadonlyArray<Markdown.Inline>) =>
  content.map((node) =>
    node._tag === "InlineCode" ? h.code.class(inlineCodeClass).children(node.value) : textOf(node),
  );

const textOf = (node: Markdown.Inline): string => {
  switch (node._tag) {
    case "Text":
    case "InlineCode":
      return node.value;
    case "Image":
      return node.alt;
    case "HardBreak":
      return " ";
    default:
      return node.content.map(textOf).join("");
  }
};

/** What a line such as `::artifact{id="…"}` can stand for (`artifactDirective`). Any other stays text. */
const Islands = { artifact: Schema.Struct({ id: Schema.NonEmptyString }) };

/** How each part of a text looks. The files that it names can be opened with `links`. */
const viewsOf = <Msg, R = never>(links: FileLinks<Msg> | undefined): Partial<Markdown.Views<Msg, R>> => {
  const references = new Map(links?.files.map((reference) => [reference.text, reference]));
  const fileLink = (h: Html.H<Msg>, name: string) => {
    const reference = references.get(name.trim());
    return reference === undefined ? undefined : FileLink(h, reference, links!.onOpen(reference));
  };
  const namesFile = (node: Markdown.Inline) => node._tag === "InlineCode" && references.has(node.value.trim());
  return {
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
    InlineCode: (h, { value }) => {
      const code = h.code.class(inlineCodeClass).children(value);
      return fileLink(h, value)?.children(code) ?? code;
    },
    Link: (h, { content: nodes, title, url }, content) =>
      fileLink(h, url)?.children(linkContent(h, nodes)) ??
      link(h, url, title, nodes.some(namesFile) ? linkContent(h, nodes) : content),
    // The page may load none from elsewhere (`WebFiles.ts`).
    Image: (h, { alt, title, url }) => {
      const label = alt === "" ? url : alt;
      return fileLink(h, url)?.children(label) ?? link(h, url, title, [label]);
    },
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
  };
};

const textClass = "wrap-anywhere leading-[1.55]";

/** Renders Markdown leniently, so partial or raw-HTML text never throws. */
export const renderMarkdown = <Msg>(h: Html.H<Msg>, text: string, links?: FileLinks<Msg>) => {
  const { document } = MarkdownParser.parseMarkdownLenient(text, { islands: {}, inlineIslands: {} });
  return Markdown.view(h, document, { views: viewsOf(links) }).class(textClass);
};

/** `renderMarkdown` for what an agent wrote, with the artifacts it shows. */
export const renderReply = <Msg>(h: Html.H<Msg>, text: string, links?: FileLinks<Msg>) => {
  const { document } = MarkdownParser.parseMarkdownLenient(text, { islands: Islands, inlineIslands: {} });
  return Markdown.view<Msg, ArtifactUrl>(h, document, {
    islands: Markdown.islandsFor(Islands, {
      artifact: (h: Html.H<Msg>, { id }, _content, occurrence) =>
        ArtifactFrame(h, { key: `artifact-${occurrence}-${id}`, props: { id } }),
    }),
    views: viewsOf(links),
  }).class(textClass);
};
