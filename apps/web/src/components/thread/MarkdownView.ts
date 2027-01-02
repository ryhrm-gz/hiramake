import { Option, Schema } from "effect";
import type { View } from "effect/ui";
import { type Html, Markdown, MarkdownParser } from "effect/ui/html";
import {
  type AllowedInlineTag,
  type RichBlock,
  type RichDocument,
  type RichImage,
  type RichInline,
  type RichTableRow,
  type TextAlign,
} from "../../parsers/MarkdownHtml";
import { SOURCE_LINE, SOURCE_LINE_END } from "../comment/lib/commentable";
import { codeBlockClass, focusRingClass } from "../kit/lib/styles";
import type { FileReference } from "../files/lib/fileReferences";
import { arrivalOf, type Arrival, type ArrivingText } from "./lib/arrivingText";
import { quoteClass } from "./lib/styles";
import type { ArtifactUrl } from "../../services/Artifacts";
import type { CopyText, ShowToast } from "../../services/Commands";
import { ArtifactFrame } from "./ArtifactFrame";
import { CopyCodeButton } from "./CopyCodeButton";
import { COPYABLE } from "./lib/FollowCode";

const paragraphClass = "my-[0.5em] first:mt-0 last:mb-0";
const headingBaseClass = "mt-[0.8em] mb-[0.35em] leading-[1.3] font-semibold first:mt-0 last:mb-0";
const listBaseClass = "my-[0.5em] pl-[1.4em] first:mt-0 last:mb-0";
const listItemClass = "mt-[0.2em] first:mt-0";
const blockquoteBaseClass = "my-[0.6em] py-0.5 first:mt-0 last:mb-0";
const hrClass = "border-t border-ui my-[0.9em] first:mt-0 last:mb-0";
const tableClass = "my-[0.6em] text-sm w-full first:mt-0 last:mb-0";
const tableCellBaseClass = "border border-ui-2 py-1.5 px-2.5";
const codeBlockFrameClass =
  "group/code my-[0.6em] border border-ui rounded-xl overflow-hidden bg-bg first:mt-0 last:mb-0";
const codeBlockHeaderClass =
  "flex items-center justify-between gap-2 py-1.5 px-2.5 font-mono text-2xs text-tx-2 bg-bg-2 border-b border-ui";
/**
 * At the right of code without a header, in the room that is kept for it there, and left of a scrollbar. Its margins leave
 * it no height, or it would make a block of one line higher.
 */
const codeBlockButtonClass = "sticky -top-1 float-right inline-flex -mt-1 -mb-5 -mr-8";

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

/** That of code which a press copies, unless it is in a link (`FollowCode`). */
const copyableCodeClass = "not-[a_*]:cursor-pointer not-[a_*]:hover:bg-ui-3";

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

const arrivingClass = "transition-opacity duration-400 ease-out motion-reduce:transition-none";

/** For what fades in after `delay` as it is added to a reply; null for what is there already, or on its way. */
const fadeClass = (delay: number | null): string =>
  delay === null ? arrivingClass : `${arrivingClass} starting:opacity-0`;
const fadeStyle = (delay: number | null) => (delay === null ? {} : { "transition-delay": `${delay}ms` });

/** `span`: a text whose last words come in one after another. */
const ArrivingWords = <Msg>(h: Html.H<Msg>, node: { readonly value: string }, arrival: Arrival) => {
  const { there, words } = arrival.partsOf(node);
  return words.length === 0
    ? there
    : h.span.children(
        there,
        words.map(({ offset, text, delay }) =>
          h.span
            // By its place in the reply, so that a word stays the element that it came in as.
            .key(`at-${offset}`)
            .class(fadeClass(delay))
            .style(fadeStyle(delay))
            .children(text),
        ),
      );
};

const positionAttrs = (position: Markdown.Position | undefined): Readonly<Record<string, string>> =>
  position === undefined
    ? {}
    : { [SOURCE_LINE]: String(position.start.line), [SOURCE_LINE_END]: String(position.end.line) };

interface ViewOptions<Msg, R> {
  /** With them, the files that the text names can be opened. */
  readonly links?: FileLinks<Msg> | undefined;
  /** How its end comes in while it is being written. */
  readonly arrival?: Arrival | undefined;
  /** With it, the code can be copied: a block by this button, and code in a line by a press (`CodeCopyTip`). */
  readonly copyButton?:
    ((h: Html.H<Msg>, block: Markdown.CodeBlock, occurrence: number) => View.Content<Msg, R> | false) | undefined;
}

/** How each part of a text looks. */
const viewsOf = <Msg, R = never>({
  links,
  arrival,
  copyButton,
}: ViewOptions<Msg, R>): Partial<Markdown.Views<Msg, R>> => {
  const references = new Map(links?.files.map((reference) => [reference.text, reference]));
  const fileLink = (h: Html.H<Msg>, name: string) => {
    const reference = references.get(name.trim());
    return reference === undefined ? undefined : FileLink(h, reference, links!.onOpen(reference));
  };
  const namesFile = (node: Markdown.Inline) => node._tag === "InlineCode" && references.has(node.value.trim());
  const fades = (node: object) => {
    if (arrival === undefined) return undefined;
    const delay = arrival.delayOf(node);
    return { class: fadeClass(delay), style: fadeStyle(delay) };
  };
  return {
    ...(arrival !== undefined && { Text: (h: Html.H<Msg>, node: Markdown.Text) => ArrivingWords(h, node, arrival) }),
    Paragraph: (h, paragraph, content) =>
      h.p.attrs(positionAttrs(paragraph.position)).class(paragraphClass).children(content),
    Heading: (h, { level, position }, content) =>
      (h[`h${level}`] as typeof h.h1)
        .attrs(positionAttrs(position))
        .class(headingBaseClass, headingSizeClasses[level])
        .children(content),
    List: (h, { isOrdered, startNumber, position }, items) =>
      (isOrdered
        ? h.ol.class("list-decimal").attr("start", Option.getOrUndefined(Option.map(startNumber, String)))
        : h.ul.class("list-disc [ul_&]:list-[circle]")
      )
        .attrs(positionAttrs(position))
        .class(listBaseClass)
        .children(items),
    ListItem: (h, item, blocks) => {
      const { checked, position } = item;
      const fade = fades(item);
      return h.li
        .attrs(positionAttrs(position))
        .class(listItemClass, fade?.class)
        .style(fade?.style ?? {})
        .children(
          Option.isSome(checked)
            ? [
                h.input.attr("type", "checkbox").class("me-[0.4em] accent-cy").disabled(true).checked(checked.value),
                ...blocks,
              ]
            : blocks,
        );
    },
    Blockquote: (h, { position }, blocks) =>
      h.blockquote.attrs(positionAttrs(position)).class(blockquoteBaseClass, quoteClass).children(blocks),
    ThematicBreak: (h, { position }) => h.hr.attrs(positionAttrs(position)).class(hrClass),
    Table: (h, { position }, headerRow, bodyRows) =>
      h.table
        .attrs(positionAttrs(position))
        .class(tableClass)
        .children(h.thead.children(headerRow), h.tbody.children(bodyRows)),
    TableCell: (h, _tableCell, content, alignment, isHeader) =>
      ((isHeader ? h.th : h.td) as typeof h.th)
        .class(tableCellBaseClass, isHeader && "bg-ui font-semibold", cellAlignClasses[alignment])
        .children(content),
    InlineCode: (h, node) => {
      const { value } = node;
      const fade = fades(node);
      const code = h.code
        .class(inlineCodeClass, fade?.class)
        .style(fade?.style ?? {})
        .children(value);
      return (
        fileLink(h, value)?.children(code) ??
        (copyButton === undefined ? code : code.attr(COPYABLE, "").class(copyableCodeClass))
      );
    },
    Link: (h, { content: nodes, title, url }, content) =>
      fileLink(h, url)?.children(linkContent(h, nodes)) ??
      link(h, url, title, nodes.some(namesFile) ? linkContent(h, nodes) : content),
    // The page may load none from elsewhere (`WebFiles.ts`).
    Image: (h, { alt, title, url }) => {
      const label = alt === "" ? url : alt;
      return fileLink(h, url)?.children(label) ?? link(h, url, title, [label]);
    },
    CodeBlock: (h, block, occurrence) => {
      const lang = Option.getOrUndefined(block.language);
      const fade = fades(block);
      const button = copyButton?.(h, block, occurrence);
      return h.div
        .attrs(positionAttrs(block.position))
        .class(codeBlockFrameClass, fade?.class)
        .style(fade?.style ?? {})
        .children(
          lang !== undefined &&
            h.div
              .attr("data-testid", "md-code-header")
              .class(codeBlockHeaderClass)
              // The button is higher than the line, which stays as it is.
              .children(lang, button && h.span.class("inline-flex -my-1 -mr-1.5").children(button)),
          h.pre
            .class(codeBlockClass(lang === undefined && copyButton !== undefined ? "embeddedWithButton" : "embedded"))
            .children(
              lang === undefined && button && h.span.class(codeBlockButtonClass).children(button),
              h.code.children(arrival === undefined ? block.value : ArrivingWords(h, block, arrival)),
            ),
        );
    },
  };
};

const textAlignClasses: Readonly<Record<TextAlign, string>> = {
  left: "text-left",
  center: "text-center",
  right: "text-right",
};

const kbdClass = "font-mono text-[0.82em] rounded-sm border border-ui-2 bg-bg-2 px-1.25 py-0.25 text-tx";

const textClass = "wrap-anywhere leading-[1.55]";

export interface RichMarkdownOptions<Msg, R = never> {
  readonly links?: FileLinks<Msg> | undefined;
  readonly renderImage?:
    ((h: Html.H<Msg>, image: RichImage, occurrence: number) => View.Content<Msg, R> | undefined) | undefined;
}

const renderHtmlInline = <Msg, R>(
  h: Html.H<Msg>,
  tag: AllowedInlineTag,
  title: string | undefined,
  children: ReadonlyArray<View.Content<Msg, R> | string>,
): View.Content<Msg, R> => {
  switch (tag) {
    case "kbd":
      return h.kbd.attr("title", title).class(kbdClass).children(children);
    case "sub":
      return h.sub.attr("title", title).children(children);
    case "sup":
      return h.sup.attr("title", title).children(children);
    case "small":
      return h.small.attr("title", title).class("text-[0.85em]").children(children);
    case "mark":
      return h.mark.attr("title", title).class("rounded-xs bg-ye-bg px-0.5 text-tx").children(children);
    case "u":
      return h.u.attr("title", title).children(children);
    case "ins":
      return h.ins.attr("title", title).class("underline underline-offset-2").children(children);
    case "q":
      return h.q.attr("title", title).children(children);
    case "abbr":
      return h.abbr.attr("title", title).class("underline decoration-dotted underline-offset-2").children(children);
    case "ruby":
      return h.ruby.attr("title", title).children(children);
    case "rt":
      return h.rt.attr("title", title).children(children);
    case "rp":
      return h.rp.attr("title", title).children(children);
    case "span":
      return h.span.attr("title", title).children(children);
  }
};

/** Renders a `RichDocument` (Markdown plus allowlisted HTML and optional local images). */
export const renderRichDocument = <Msg, R = never>(
  h: Html.H<Msg>,
  document: RichDocument,
  options?: RichMarkdownOptions<Msg, R>,
) => {
  const links = options?.links;
  const renderImage = options?.renderImage;
  const references = new Map(links?.files.map((reference) => [reference.text, reference]));
  const fileLink = (name: string) => {
    const reference = references.get(name.trim());
    return reference === undefined ? undefined : FileLink(h, reference, links!.onOpen(reference));
  };
  let imageOccurrence = 0;

  const renderInlines = (
    nodes: ReadonlyArray<RichInline>,
    insideLink: boolean,
  ): ReadonlyArray<View.Content<Msg, R> | string> => nodes.map((node) => renderInline(node, insideLink));

  const renderInline = (node: RichInline, insideLink: boolean): View.Content<Msg, R> | string => {
    switch (node._tag) {
      case "Text":
        return node.value;
      case "HardBreak":
        return h.br;
      case "InlineCode": {
        const code = h.code.class(inlineCodeClass).children(node.value);
        return insideLink ? code : (fileLink(node.value)?.children(code) ?? code);
      }
      case "Emphasis":
        return h.em.children(renderInlines(node.content, insideLink));
      case "Strong":
        return h.strong.children(renderInlines(node.content, insideLink));
      case "Strikethrough":
        return h.del.children(renderInlines(node.content, insideLink));
      case "Link": {
        const children = renderInlines(node.content, true);
        if (insideLink) return h.span.children(children);
        return fileLink(node.url)?.children(children) ?? link(h, node.url, node.title, children);
      }
      case "RichImage": {
        const rendered = renderImage?.(h, node, imageOccurrence++);
        if (rendered !== undefined) return rendered;
        const label = node.alt === "" ? node.url : node.alt;
        if (insideLink) return h.span.attr("title", node.title ?? node.url).children(label);
        return fileLink(node.url)?.children(label) ?? link(h, node.url, Option.fromNullishOr(node.title), [label]);
      }
      case "HtmlInline":
        return renderHtmlInline(h, node.tag, node.title, renderInlines(node.content, insideLink));
    }
  };

  const renderTableRow = (row: RichTableRow) =>
    h.tr.children(
      row.cells.map((cell) => {
        const onlyParagraph =
          cell.blocks.length === 1 && cell.blocks[0]!._tag === "Paragraph" && cell.blocks[0]!.align === undefined
            ? cell.blocks[0]!
            : null;
        return ((cell.isHeader ? h.th : h.td) as typeof h.th)
          .attrs({
            colspan: cell.colSpan === undefined ? undefined : String(cell.colSpan),
            rowspan: cell.rowSpan === undefined ? undefined : String(cell.rowSpan),
          })
          .class(tableCellBaseClass, cell.isHeader && "bg-ui font-semibold", cellAlignClasses[cell.align])
          .children(
            onlyParagraph !== null ? renderInlines(onlyParagraph.content, false) : cell.blocks.map(renderBlock),
          );
      }),
    );

  const renderBlock = (block: RichBlock): View.Content<Msg, R> => {
    switch (block._tag) {
      case "Paragraph":
        return h.p
          .attrs(positionAttrs(block.position))
          .class(paragraphClass, block.align !== undefined && textAlignClasses[block.align])
          .children(renderInlines(block.content, false));
      case "Heading":
        return (h[`h${block.level}`] as typeof h.h1)
          .attrs(positionAttrs(block.position))
          .class(
            headingBaseClass,
            headingSizeClasses[block.level],
            block.align !== undefined && textAlignClasses[block.align],
          )
          .children(renderInlines(block.content, false));
      case "List":
        return (
          block.isOrdered
            ? h.ol.class("list-decimal").attr("start", Option.getOrUndefined(Option.map(block.startNumber, String)))
            : h.ul.class("list-disc [ul_&]:list-[circle]")
        )
          .attrs(positionAttrs(block.position))
          .class(listBaseClass)
          .children(
            block.items.map((item) =>
              h.li
                .attrs(positionAttrs(item.position))
                .class(listItemClass)
                .children(
                  Option.isSome(item.checked)
                    ? [
                        h.input
                          .attr("type", "checkbox")
                          .class("me-[0.4em] accent-cy")
                          .disabled(true)
                          .checked(item.checked.value),
                        ...item.blocks.map(renderBlock),
                      ]
                    : item.blocks.map(renderBlock),
                ),
            ),
          );
      case "Blockquote":
        return h.blockquote
          .attrs(positionAttrs(block.position))
          .class(blockquoteBaseClass, quoteClass)
          .children(block.blocks.map(renderBlock));
      case "ThematicBreak":
        return h.hr.attrs(positionAttrs(block.position)).class(hrClass);
      case "Table":
        return h.table
          .attrs(positionAttrs(block.position))
          .class(tableClass)
          .children(
            block.headerRows.length > 0 && h.thead.children(block.headerRows.map(renderTableRow)),
            block.bodyRows.length > 0 && h.tbody.children(block.bodyRows.map(renderTableRow)),
          );
      case "CodeBlock": {
        const lang = Option.getOrUndefined(block.language);
        return h.div
          .attrs(positionAttrs(block.position))
          .class(codeBlockFrameClass)
          .children(
            lang !== undefined &&
              h.div.attr("data-testid", "md-code-header").class(codeBlockHeaderClass).children(lang),
            h.pre.class(codeBlockClass("embedded")).children(h.code.children(block.value)),
          );
      }
      case "HtmlBlock": {
        const align = block.align !== undefined && textAlignClasses[block.align];
        switch (block.tag) {
          case "details":
            return h.details
              .attrs({ ...positionAttrs(block.position), ...(block.open === true && { open: "" }) })
              .class("my-[0.6em] rounded-xl border border-ui px-3.5 py-2.5 first:mt-0 last:mb-0", align)
              .children(block.blocks.map(renderBlock));
          case "summary": {
            const only = block.blocks.length === 1 ? block.blocks[0] : undefined;
            const summaryContent =
              only?._tag === "Paragraph"
                ? renderInlines(only.content, false)
                : only?._tag === "Heading"
                  ? h.span
                      .class("font-semibold", headingSizeClasses[only.level])
                      .children(renderInlines(only.content, false))
                  : block.blocks.map(renderBlock);
            return h.summary
              .attrs(positionAttrs(block.position))
              .class("cursor-pointer font-medium text-tx rounded-sm", focusRingClass, align)
              .children(summaryContent);
          }
          case "figure":
            return h.figure
              .attrs(positionAttrs(block.position))
              .class("my-[0.6em] first:mt-0 last:mb-0", align)
              .children(block.blocks.map(renderBlock));
          case "figcaption":
            return h.figcaption
              .attrs(positionAttrs(block.position))
              .class("mt-1.5 text-sm text-tx-2", align)
              .children(block.blocks.map(renderBlock));
          case "dl":
            return h.dl
              .attrs(positionAttrs(block.position))
              .class("my-[0.6em] first:mt-0 last:mb-0", align)
              .children(block.blocks.map(renderBlock));
          case "dt":
            return h.dt
              .attrs(positionAttrs(block.position))
              .class("font-semibold mt-[0.4em] first:mt-0", align)
              .children(block.blocks.map(renderBlock));
          case "dd":
            return h.dd
              .attrs(positionAttrs(block.position))
              .class("pl-4 text-tx-2", align)
              .children(block.blocks.map(renderBlock));
          case "div":
            return h.div
              .attrs(positionAttrs(block.position))
              .class(paragraphClass, align)
              .children(block.blocks.map(renderBlock));
        }
      }
    }
  };

  return h.div.class(textClass).children(document.blocks.map(renderBlock));
};

/** Renders a parsed Markdown document, keeping any block source positions as attributes. */
export const renderMarkdownDocument = <Msg>(h: Html.H<Msg>, document: Markdown.Document, links?: FileLinks<Msg>) =>
  Markdown.view(h, document, { views: viewsOf({ links }) }).class(textClass);

/** Renders Markdown leniently, so partial or raw-HTML text never throws. Raw HTML stays literal text. */
export const renderMarkdown = <Msg>(h: Html.H<Msg>, text: string, links?: FileLinks<Msg>) => {
  const { document } = MarkdownParser.parseMarkdownLenient(text, { islands: {}, inlineIslands: {} });
  return renderMarkdownDocument(h, document, links);
};

/** What the artifacts and the buttons in a reply need. */
type ReplyServices = ArtifactUrl | CopyText | ShowToast;

interface ReplyOptions<Msg> {
  /** Whether its code can be copied, as it can unless this is false. */
  readonly copyable?: boolean | undefined;
  readonly links?: FileLinks<Msg> | undefined;
  /** Whether the agent is still writing it. */
  readonly writing?: boolean | undefined;
  /** How its end comes in, for a moment longer than that. */
  readonly arriving?: ArrivingText | null | undefined;
}

/**
 * `renderMarkdown` for what an agent wrote, with the artifacts it shows, and with code that can be copied. Only one in a
 * component can be `copyable`, as the buttons go by where they are in the reply.
 */
export const renderReply = <Msg>(
  h: Html.H<Msg>,
  text: string,
  { copyable = true, links, writing = false, arriving = null }: ReplyOptions<Msg> = {},
) => {
  const { document } = MarkdownParser.parseMarkdownLenient(text, { islands: Islands, inlineIslands: {} });
  // More of it may still come, and half a command is not to be run.
  const unfinished = writing ? codeBlockAtEnd(document.blocks) : undefined;
  return Markdown.view<Msg, ReplyServices>(h, document, {
    islands: Markdown.islandsFor(Islands, {
      artifact: (h: Html.H<Msg>, { id }, _content, occurrence): View.Content<Msg, ReplyServices> =>
        ArtifactFrame(h, { key: `artifact-${occurrence}-${id}`, props: { id } }),
    }),
    views: viewsOf<Msg, ReplyServices>({
      links,
      arrival: arriving === null ? undefined : arrivalOf(document, arriving),
      copyButton: copyable
        ? (h, block, occurrence) =>
            block !== unfinished && CopyCodeButton(h, { key: `copy-code-${occurrence}`, props: { code: block.value } })
        : undefined,
    }),
  }).class(textClass);
};

/** The code that the text ends in, also as the last of a list or a quote. */
const codeBlockAtEnd = (blocks: ReadonlyArray<Markdown.Block>): Markdown.CodeBlock | undefined => {
  const last = blocks.at(-1);
  switch (last?._tag) {
    case "CodeBlock":
      return last;
    case "List":
      return codeBlockAtEnd(last.items.at(-1)?.blocks ?? []);
    case "Blockquote":
      return codeBlockAtEnd(last.blocks);
    default:
      return undefined;
  }
};
