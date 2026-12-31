import { Option, Schema } from "effect";
import { type Html, Markdown, MarkdownParser } from "effect/ui/html";
import { SOURCE_LINE, SOURCE_LINE_END } from "../comment/lib/commentable";
import { codeBlockClass, focusRingClass } from "../kit/lib/styles";
import type { FileReference } from "../files/lib/fileReferences";
import { arrivalOf, type Arrival, type ArrivingText } from "./lib/arrivingText";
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

/**
 * How each part of a text looks. The files that it names can be opened with `links`, and its end comes in by `arrival`
 * while it is being written.
 */
const viewsOf = <Msg, R = never>(
  links: FileLinks<Msg> | undefined,
  arrival?: Arrival,
): Partial<Markdown.Views<Msg, R>> => {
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
      h.p.attrs(positionAttrs(paragraph.position)).class("my-[0.5em] first:mt-0 last:mb-0").children(content),
    Heading: (h, { level, position }, content) =>
      (h[`h${level}`] as typeof h.h1)
        .attrs(positionAttrs(position))
        .class("mt-[0.8em] mb-[0.35em] leading-[1.3] font-semibold first:mt-0 last:mb-0", headingSizeClasses[level])
        .children(content),
    List: (h, { isOrdered, startNumber, position }, items) =>
      (isOrdered
        ? h.ol.class("list-decimal").attr("start", Option.getOrUndefined(Option.map(startNumber, String)))
        : h.ul.class("list-disc [ul_&]:list-[circle]")
      )
        .attrs(positionAttrs(position))
        .class("my-[0.5em] pl-[1.4em] first:mt-0 last:mb-0")
        .children(items),
    ListItem: (h, item, blocks) => {
      const { checked, position } = item;
      const fade = fades(item);
      return h.li
        .attrs(positionAttrs(position))
        .class("mt-[0.2em] first:mt-0", fade?.class)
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
      h.blockquote
        .attrs(positionAttrs(position))
        .class("my-[0.6em] py-0.5 first:mt-0 last:mb-0", quoteClass)
        .children(blocks),
    ThematicBreak: (h, { position }) =>
      h.hr.attrs(positionAttrs(position)).class("border-t border-ui my-[0.9em] first:mt-0 last:mb-0"),
    Table: (h, { position }, headerRow, bodyRows) =>
      h.table
        .attrs(positionAttrs(position))
        .class("my-[0.6em] text-sm w-full first:mt-0 last:mb-0")
        .children(h.thead.children(headerRow), h.tbody.children(bodyRows)),
    TableCell: (h, _tableCell, content, alignment, isHeader) =>
      ((isHeader ? h.th : h.td) as typeof h.th)
        .class("border border-ui-2 py-1.5 px-2.5", isHeader && "bg-ui font-semibold", cellAlignClasses[alignment])
        .children(content),
    InlineCode: (h, node) => {
      const { value } = node;
      const fade = fades(node);
      const code = h.code
        .class(inlineCodeClass, fade?.class)
        .style(fade?.style ?? {})
        .children(value);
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
      const fade = fades(block);
      return h.div
        .attrs(positionAttrs(block.position))
        .class("my-[0.6em] border border-ui rounded-xl overflow-hidden bg-bg first:mt-0 last:mb-0", fade?.class)
        .style(fade?.style ?? {})
        .children(
          lang !== undefined &&
            h.div
              .attr("data-testid", "md-code-header")
              .class("py-1.5 px-2.5 font-mono text-2xs text-tx-2 bg-bg-2 border-b border-ui")
              .children(lang),
          h.pre
            .class(codeBlockClass("embedded"))
            .children(h.code.children(arrival === undefined ? block.value : ArrivingWords(h, block, arrival))),
        );
    },
  };
};

const textClass = "wrap-anywhere leading-[1.55]";

/** Renders a parsed Markdown document, keeping any block source positions as attributes. */
export const renderMarkdownDocument = <Msg>(h: Html.H<Msg>, document: Markdown.Document, links?: FileLinks<Msg>) =>
  Markdown.view(h, document, { views: viewsOf(links) }).class(textClass);

/** Renders Markdown leniently, so partial or raw-HTML text never throws. */
export const renderMarkdown = <Msg>(h: Html.H<Msg>, text: string, links?: FileLinks<Msg>) => {
  const { document } = MarkdownParser.parseMarkdownLenient(text, { islands: {}, inlineIslands: {} });
  return renderMarkdownDocument(h, document, links);
};

/** `renderMarkdown` for what an agent wrote, with the artifacts it shows. Its end comes in by `arriving`. */
export const renderReply = <Msg>(
  h: Html.H<Msg>,
  text: string,
  links?: FileLinks<Msg>,
  arriving: ArrivingText | null = null,
) => {
  const { document } = MarkdownParser.parseMarkdownLenient(text, { islands: Islands, inlineIslands: {} });
  return Markdown.view<Msg, ArtifactUrl>(h, document, {
    islands: Markdown.islandsFor(Islands, {
      artifact: (h: Html.H<Msg>, { id }, _content, occurrence) =>
        ArtifactFrame(h, { key: `artifact-${occurrence}-${id}`, props: { id } }),
    }),
    views: viewsOf(links, arriving === null ? undefined : arrivalOf(document, arriving)),
  }).class(textClass);
};
