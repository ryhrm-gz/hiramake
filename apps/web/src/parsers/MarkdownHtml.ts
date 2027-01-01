import { Option } from "effect";
import { Markdown, type MarkdownParser } from "effect/ui/html";

export type TextAlign = "left" | "center" | "right";
export type ImageAlign = "left" | "right" | "top" | "middle" | "bottom";

export type AllowedInlineTag =
  "kbd" | "sub" | "sup" | "small" | "mark" | "u" | "ins" | "q" | "abbr" | "span" | "ruby" | "rt" | "rp";

export type HtmlContainerTag = "div" | "details" | "summary" | "figure" | "figcaption" | "dl" | "dt" | "dd";

export interface RichImage {
  readonly _tag: "RichImage";
  readonly url: string;
  readonly alt: string;
  readonly title: string | null;
  readonly width: string | null;
  readonly height: string | null;
  readonly align: ImageAlign | null;
}

export interface HtmlInlineElement {
  readonly _tag: "HtmlInline";
  readonly tag: AllowedInlineTag;
  readonly title?: string | undefined;
  readonly content: ReadonlyArray<RichInline>;
}

export type RichInline =
  | Markdown.Text
  | Markdown.InlineCode
  | Markdown.HardBreak
  | { readonly _tag: "Emphasis"; readonly content: ReadonlyArray<RichInline> }
  | { readonly _tag: "Strong"; readonly content: ReadonlyArray<RichInline> }
  | { readonly _tag: "Strikethrough"; readonly content: ReadonlyArray<RichInline> }
  | {
      readonly _tag: "Link";
      readonly url: string;
      readonly title: Option.Option<string>;
      readonly content: ReadonlyArray<RichInline>;
    }
  | RichImage
  | HtmlInlineElement;

export interface RichHeading {
  readonly _tag: "Heading";
  readonly level: Markdown.HeadingLevel;
  readonly align?: TextAlign | undefined;
  readonly content: ReadonlyArray<RichInline>;
  readonly position?: Markdown.Position | undefined;
}

export interface RichParagraph {
  readonly _tag: "Paragraph";
  readonly align?: TextAlign | undefined;
  readonly content: ReadonlyArray<RichInline>;
  readonly position?: Markdown.Position | undefined;
}

export interface RichListItem {
  readonly _tag: "ListItem";
  readonly checked: Option.Option<boolean>;
  readonly blocks: ReadonlyArray<RichBlock>;
  readonly position?: Markdown.Position | undefined;
}

export interface RichList {
  readonly _tag: "List";
  readonly isOrdered: boolean;
  readonly startNumber: Option.Option<number>;
  readonly items: ReadonlyArray<RichListItem>;
  readonly position?: Markdown.Position | undefined;
}

export interface RichBlockquote {
  readonly _tag: "Blockquote";
  readonly blocks: ReadonlyArray<RichBlock>;
  readonly position?: Markdown.Position | undefined;
}

export interface RichTableCell {
  readonly _tag: "TableCell";
  readonly isHeader: boolean;
  readonly align: Markdown.Alignment;
  readonly colSpan?: number | undefined;
  readonly rowSpan?: number | undefined;
  readonly blocks: ReadonlyArray<RichBlock>;
}

export interface RichTableRow {
  readonly _tag: "TableRow";
  readonly cells: ReadonlyArray<RichTableCell>;
}

export interface RichTable {
  readonly _tag: "Table";
  readonly headerRows: ReadonlyArray<RichTableRow>;
  readonly bodyRows: ReadonlyArray<RichTableRow>;
  readonly position?: Markdown.Position | undefined;
}

export interface HtmlContainerBlock {
  readonly _tag: "HtmlBlock";
  readonly tag: HtmlContainerTag;
  readonly align?: TextAlign | undefined;
  readonly open?: boolean | undefined;
  readonly blocks: ReadonlyArray<RichBlock>;
  readonly position?: Markdown.Position | undefined;
}

export type RichBlock =
  | RichHeading
  | RichParagraph
  | Markdown.CodeBlock
  | RichList
  | RichBlockquote
  | Markdown.ThematicBreak
  | RichTable
  | HtmlContainerBlock;

export interface RichDocument {
  readonly blocks: ReadonlyArray<RichBlock>;
}

const MAX_NESTING = 64;

const HEADING_LEVELS: Readonly<Record<string, Markdown.HeadingLevel>> = {
  h1: 1,
  h2: 2,
  h3: 3,
  h4: 4,
  h5: 5,
  h6: 6,
};

const CONTAINER_TAG_MAP: Readonly<Record<string, HtmlContainerTag>> = {
  div: "div",
  center: "div",
  section: "div",
  article: "div",
  header: "div",
  footer: "div",
  main: "div",
  nav: "div",
  aside: "div",
  details: "details",
  summary: "summary",
  figure: "figure",
  figcaption: "figcaption",
  dl: "dl",
  dt: "dt",
  dd: "dd",
};

const BLOCK_TAGS = new Set<string>([
  "p",
  "h1",
  "h2",
  "h3",
  "h4",
  "h5",
  "h6",
  "div",
  "center",
  "section",
  "article",
  "header",
  "footer",
  "main",
  "nav",
  "aside",
  "details",
  "summary",
  "blockquote",
  "figure",
  "figcaption",
  "ul",
  "ol",
  "li",
  "dl",
  "dt",
  "dd",
  "table",
  "thead",
  "tbody",
  "tfoot",
  "tr",
  "th",
  "td",
  "pre",
  "hr",
]);

const INLINE_STYLING_TAGS = new Set<string>([
  "a",
  "strong",
  "b",
  "em",
  "i",
  "del",
  "s",
  "strike",
  "code",
  "kbd",
  "sub",
  "sup",
  "small",
  "mark",
  "u",
  "ins",
  "q",
  "abbr",
  "span",
  "ruby",
  "rt",
  "rp",
]);

const VOID_TAGS = new Set<string>(["img", "br", "hr", "wbr"]);
const DROP_CONTENT_TAGS = new Set<string>(["script", "style"]);
const STRUCTURAL_PARENT_TAGS = new Set<string>(["table", "thead", "tbody", "tfoot", "tr", "ul", "ol", "dl"]);

const isRecognizedTag = (tag: string, inPicture: boolean): boolean =>
  BLOCK_TAGS.has(tag) ||
  INLINE_STYLING_TAGS.has(tag) ||
  VOID_TAGS.has(tag) ||
  DROP_CONTENT_TAGS.has(tag) ||
  tag === "picture" ||
  (inPicture && tag === "source");

const NAMED_ENTITIES: Readonly<Record<string, string>> = {
  amp: "&",
  lt: "<",
  gt: ">",
  quot: '"',
  apos: "'",
  nbsp: "\u00a0",
  mdash: "\u2014",
  ndash: "\u2013",
  hellip: "\u2026",
  copy: "\u00a9",
  reg: "\u00ae",
  trade: "\u2122",
};

const decodeEntities = (text: string): string =>
  text.replace(/&(?:#x([0-9a-fA-F]{1,6})|#([0-9]{1,7})|([A-Za-z][A-Za-z0-9]{1,31}));/g, (match, hex, dec, name) => {
    if (hex !== undefined || dec !== undefined) {
      const code = hex !== undefined ? parseInt(hex, 16) : parseInt(dec, 10);
      if (code === 0 || code > 0x10ffff || (code >= 0xd800 && code <= 0xdfff)) return "\ufffd";
      return String.fromCodePoint(code);
    }
    return Object.hasOwn(NAMED_ENTITIES, name) ? NAMED_ENTITIES[name]! : match;
  });

const ATTR_RE = /([A-Za-z_:][A-Za-z0-9:._-]*)(?:\s*=\s*(?:"([^"]*)"|'([^']*)'|([^\s"'=<>`]+)))?/g;

const parseAttrs = (raw: string): Record<string, string> => {
  const attrs: Record<string, string> = {};
  for (const [, name, dbl, sgl, bare] of raw.matchAll(ATTR_RE)) {
    attrs[name!.toLowerCase()] = decodeEntities(dbl ?? sgl ?? bare ?? "");
  }
  return attrs;
};

const parseTextAlign = (tag: string, value: string | undefined): TextAlign | undefined => {
  if (tag === "center") return "center";
  const lower = value?.trim().toLowerCase();
  return lower === "left" || lower === "center" || lower === "right" ? lower : undefined;
};

const parseImageAlign = (value: string | undefined): ImageAlign | null => {
  const lower = value?.trim().toLowerCase();
  if (lower === "absmiddle" || lower === "middle") return "middle";
  if (lower === "left" || lower === "right" || lower === "top" || lower === "bottom") return lower;
  return null;
};

const parseDimension = (value: string | undefined): string | null => {
  if (value === undefined) return null;
  const trimmed = value.trim();
  const match = /^(\d+(?:\.\d+)?)(px|%)?$/i.exec(trimmed);
  if (match === null || Number(match[1]) <= 0) return null;
  return `${match[1]}${(match[2] ?? "px").toLowerCase()}`;
};

const parsePositiveInt = (value: string | undefined, max = 100): number | undefined => {
  if (value === undefined) return undefined;
  const parsed = Number.parseInt(value.trim(), 10);
  return Number.isFinite(parsed) && parsed >= 1 && parsed <= max ? parsed : undefined;
};

const toTableAlignment = (align: TextAlign | undefined): Markdown.Alignment =>
  align === "left" ? "Left" : align === "center" ? "Center" : align === "right" ? "Right" : "None";

const posAt = (startLine: number, endLine: number): Markdown.Position => ({
  start: { line: startLine, offset: 0 },
  end: { line: Math.max(startLine, endLine), offset: 0 },
});

const countNewlines = (text: string): number => {
  let count = 0;
  for (let i = 0; i < text.length; i++) if (text.charCodeAt(i) === 10) count++;
  return count;
};

const normalizeNewlines = (text: string): string => (text.includes("\r") ? text.replace(/\r\n?/g, "\n") : text);

/** Sticky regex matching a single HTML open, close, or self-closing tag at `lastIndex`. */
const SINGLE_HTML_TAG_RE =
  /<\/([A-Za-z][A-Za-z0-9-]*)\s*>|<([A-Za-z][A-Za-z0-9-]*)((?:\s+[A-Za-z_:][A-Za-z0-9:._-]*(?:\s*=\s*(?:"[^"]*"|'[^']*'|[^\s"'=<>`]+))?)*)\s*(\/?)>/y;

/** Matches an escaped or entity-encoded `<` in source text that decodes to `<tag...>` in Markdown Text nodes. */
const LT_ENTITY_RE = /&(?:lt|#0*60|#x0*3c);/iy;
const ESCAPED_TAG_RE = /\\(<\/?[A-Za-z])/y;
const ESCAPABLE_ASCII = /^\\[!"#$%&'()*+,./:;<=>?@[\\\]^_`{|}~-]/;

interface SourceTagEvent {
  /** False when the `<` in the source was backslash-escaped (`\<p>`) or entity-encoded (`&lt;p&gt;`). */
  readonly isReal: boolean;
  /** Tag string with normalized `\n` line endings, matching what appears in `Markdown.Text`. */
  readonly raw: string;
  readonly tag: string;
  readonly kind: "open" | "close" | "void";
  readonly attrs: Record<string, string>;
  readonly line: number;
  readonly endLine: number;
  readonly offset: number;
  readonly endOffset: number;
}

/**
 * Scans `source[startOffset..endOffset)` in O(N) time and records every tag-shaped occurrence in order, marking whether
 * each was raw HTML (`isReal: true`) or escaped/entity-encoded (`isReal: false`). Inline code spans and HTML comments
 * are skipped so tags inside them are never mistaken for raw HTML.
 */
const scanSourceTags = (
  source: string,
  startOffset: number,
  endOffset: number,
  startLine: number,
): ReadonlyArray<SourceTagEvent> => {
  const events: Array<SourceTagEvent> = [];
  let i = startOffset;
  let line = startLine;
  let noMoreCommentClose = false;

  const advanceLine = (from: number, to: number) => {
    for (let k = from; k < to; k++) if (source.charCodeAt(k) === 10) line++;
  };

  while (i < endOffset) {
    const ch = source.charCodeAt(i);

    // Backslash escape: `\<tag>` produces a literal `<tag>` in Markdown Text, never raw HTML.
    if (ch === 92 /* \ */) {
      ESCAPED_TAG_RE.lastIndex = i;
      if (ESCAPED_TAG_RE.test(source)) {
        SINGLE_HTML_TAG_RE.lastIndex = i + 1;
        const m = SINGLE_HTML_TAG_RE.exec(source);
        if (m !== null && SINGLE_HTML_TAG_RE.lastIndex <= endOffset) {
          const end = SINGLE_HTML_TAG_RE.lastIndex;
          const endLine = line + countNewlines(source.slice(i + 1, end));
          events.push({
            isReal: false,
            raw: normalizeNewlines(m[0]),
            tag: (m[1] ?? m[2]!).toLowerCase(),
            kind: m[1] !== undefined ? "close" : m[4] === "/" ? "void" : "open",
            attrs: {},
            line,
            endLine,
            offset: i,
            endOffset: end,
          });
          line = endLine;
          i = end;
          continue;
        }
      }
      if (i + 1 < endOffset && ESCAPABLE_ASCII.test(source.slice(i, i + 2))) {
        i += 2;
        continue;
      }
      i++;
      continue;
    }

    // Inline code span: skip matching backtick run.
    if (ch === 96 /* ` */) {
      let ticks = 1;
      while (i + ticks < endOffset && source.charCodeAt(i + ticks) === 96) ticks++;
      let j = i + ticks;
      let closed = -1;
      while (j < endOffset) {
        if (source.charCodeAt(j) === 96) {
          let run = 1;
          while (j + run < endOffset && source.charCodeAt(j + run) === 96) run++;
          if (run === ticks) {
            closed = j + run;
            break;
          }
          j += run;
        } else {
          j++;
        }
      }
      if (closed !== -1) {
        advanceLine(i, closed);
        i = closed;
      } else {
        i += ticks;
      }
      continue;
    }

    // Entity-encoded `<` such as `&lt;div&gt;`: record as non-real so decoded `<div>` in Markdown.Text is skipped.
    if (ch === 38 /* & */) {
      LT_ENTITY_RE.lastIndex = i;
      const lt = LT_ENTITY_RE.exec(source);
      if (lt !== null) {
        // Check if the decoded text starting here forms a tag-shaped sequence.
        const decodedWindow = decodeEntities(source.slice(i, Math.min(endOffset, i + 512)));
        SINGLE_HTML_TAG_RE.lastIndex = 0;
        const m = SINGLE_HTML_TAG_RE.exec(decodedWindow);
        if (m !== null) {
          events.push({
            isReal: false,
            raw: normalizeNewlines(m[0]),
            tag: (m[1] ?? m[2]!).toLowerCase(),
            kind: m[1] !== undefined ? "close" : m[4] === "/" ? "void" : "open",
            attrs: {},
            line,
            endLine: line,
            offset: i,
            endOffset: LT_ENTITY_RE.lastIndex,
          });
          i = LT_ENTITY_RE.lastIndex;
          continue;
        }
      }
      i++;
      continue;
    }

    // Raw HTML comment or tag.
    if (ch === 60 /* < */) {
      if (source.startsWith("<!--", i)) {
        if (!noMoreCommentClose) {
          const closeIdx = source.indexOf("-->", i + 4);
          if (closeIdx !== -1 && closeIdx + 3 <= endOffset) {
            advanceLine(i, closeIdx + 3);
            i = closeIdx + 3;
            continue;
          }
          if (closeIdx === -1) noMoreCommentClose = true;
        }
        i += 4;
        continue;
      }

      SINGLE_HTML_TAG_RE.lastIndex = i;
      const m = SINGLE_HTML_TAG_RE.exec(source);
      if (m !== null && SINGLE_HTML_TAG_RE.lastIndex <= endOffset) {
        const end = SINGLE_HTML_TAG_RE.lastIndex;
        const raw = normalizeNewlines(m[0]);
        const endLine = line + countNewlines(raw);
        const closeName = m[1]?.toLowerCase();
        const openName = m[2]?.toLowerCase();
        const tag = closeName ?? openName!;
        const kind: "open" | "close" | "void" =
          closeName !== undefined ? "close" : m[4] === "/" || VOID_TAGS.has(tag) ? "void" : "open";
        events.push({
          isReal: true,
          raw,
          tag,
          kind,
          attrs: closeName !== undefined ? {} : parseAttrs(m[3] ?? ""),
          line,
          endLine,
          offset: i,
          endOffset: end,
        });
        line = endLine;
        i = end;
        continue;
      }
    }

    if (ch === 10 /* \n */) line++;
    i++;
  }

  return events;
};

interface TagCursor {
  readonly events: ReadonlyArray<SourceTagEvent>;
  index: number;
}

const makeCursor = (events: ReadonlyArray<SourceTagEvent>): TagCursor => ({ events, index: 0 });

/**
 * Finds the next cursor event matching `raw` (looking ahead slightly if MarkdownParser omitted an earlier construct).
 * Returns the event when matched and advances the cursor past it; returns null if no matching event exists.
 */
const matchSourceTag = (cursor: TagCursor, raw: string): SourceTagEvent | null => {
  for (let i = cursor.index; i < cursor.events.length; i++) {
    const event = cursor.events[i]!;
    if (event.raw === raw) {
      cursor.index = i + 1;
      return event;
    }
  }
  return null;
};

/** Checks whether a matching raw closing tag `</tag>` exists later in `source` from `fromOffset`. */
const findClosingTagInSource = (
  source: string,
  fromOffset: number,
  tag: string,
): { readonly startOffset: number; readonly endOffset: number; readonly endLine: number } | null => {
  const needle = new RegExp(`</${tag}\\s*>`, "gi");
  needle.lastIndex = fromOffset;
  const match = needle.exec(source);
  if (match === null) return null;
  const endOffset = match.index + match[0].length;
  const endLine = 1 + countNewlines(source.slice(0, endOffset));
  return { startOffset: match.index, endOffset, endLine };
};

/** Extracts raw code block text and optional language from a `<pre>...</pre>` slice of the original source. */
const extractPreCodeBlock = (
  source: string,
  openTag: SourceTagEvent,
  closing: { readonly startOffset: number; readonly endOffset: number; readonly endLine: number },
): Markdown.CodeBlock => {
  let inner = normalizeNewlines(source.slice(openTag.endOffset, closing.startOffset));
  let language: string | undefined;

  const codeOpen = /^\s*<code(\s[^>]*?)?>/i.exec(inner);
  const codeClose = /<\/code\s*>\s*$/i.exec(inner);
  if (codeOpen !== null && codeClose !== null && codeOpen[0].length <= codeClose.index) {
    const attrs = parseAttrs(codeOpen[1] ?? "");
    const langMatch = /(?:^|\s)language-([^\s]+)/.exec(attrs.class ?? "");
    if (langMatch !== null) language = langMatch[1];
    inner = inner.slice(codeOpen[0].length, codeClose.index);
  }

  const value = decodeEntities(inner).replace(/^\n/, "").replace(/\n$/, "");
  return {
    _tag: "CodeBlock",
    language: Option.fromNullishOr(language),
    meta: Option.none(),
    value,
    position: posAt(openTag.line, closing.endLine),
  };
};

type StreamToken =
  | {
      readonly _tag: "Open";
      readonly tag: string;
      readonly attrs: Record<string, string>;
      readonly line: number;
      readonly sourceTag: SourceTagEvent;
    }
  | { readonly _tag: "Close"; readonly tag: string; readonly line: number; readonly sourceTag: SourceTagEvent }
  | {
      readonly _tag: "Void";
      readonly tag: string;
      readonly attrs: Record<string, string>;
      readonly line: number;
      readonly sourceTag: SourceTagEvent;
    }
  | { readonly _tag: "Text"; readonly value: string; readonly startLine: number; readonly endLine: number }
  | { readonly _tag: "Inline"; readonly node: RichInline; readonly line: number };

/**
 * Splits a `Markdown.Text` string into literal text pieces and verified raw HTML tags using `cursor`.
 * Uses `indexOf("<")` instead of a global comment regex so unclosed `<!--` runs in O(N).
 */
const tokenizeText = (
  value: string,
  startLine: number,
  cursor: TagCursor | null,
  out: Array<StreamToken>,
  inPictureRef: { value: number },
): number => {
  if (cursor === null || cursor.index >= cursor.events.length || !value.includes("<")) {
    const endLine = startLine + countNewlines(value);
    if (value !== "") out.push({ _tag: "Text", value, startLine, endLine });
    return endLine;
  }

  let line = startLine;
  let lastIndex = 0;
  let searchFrom = 0;

  const pushText = (slice: string) => {
    if (slice === "") return;
    const endLine = line + countNewlines(slice);
    out.push({ _tag: "Text", value: slice, startLine: line, endLine });
    line = endLine;
  };

  while (searchFrom < value.length) {
    const lt = value.indexOf("<", searchFrom);
    if (lt === -1) break;

    SINGLE_HTML_TAG_RE.lastIndex = lt;
    const m = SINGLE_HTML_TAG_RE.exec(value);
    if (m === null) {
      searchFrom = lt + 1;
      continue;
    }

    const raw = m[0];
    const tagEnd = SINGLE_HTML_TAG_RE.lastIndex;
    const matched = matchSourceTag(cursor, raw);
    if (matched === null || !matched.isReal) {
      searchFrom = tagEnd;
      continue;
    }

    const tag = matched.tag;
    const recognized = isRecognizedTag(tag, inPictureRef.value > 0);
    if (!recognized) {
      searchFrom = tagEnd;
      continue;
    }

    pushText(value.slice(lastIndex, lt));
    const tagLine = matched.line;
    if (tag === "picture") {
      if (matched.kind === "open") inPictureRef.value++;
      else if (matched.kind === "close" && inPictureRef.value > 0) inPictureRef.value--;
    } else if (tag === "source") {
      // Auxiliary void element inside `<picture>`; omit without emitting text.
    } else if (matched.kind === "close") {
      out.push({ _tag: "Close", tag, line: tagLine, sourceTag: matched });
    } else if (matched.kind === "void") {
      out.push({ _tag: "Void", tag, attrs: matched.attrs, line: tagLine, sourceTag: matched });
    } else {
      out.push({ _tag: "Open", tag, attrs: matched.attrs, line: tagLine, sourceTag: matched });
    }
    line = matched.endLine;
    lastIndex = tagEnd;
    searchFrom = tagEnd;
  }

  pushText(value.slice(lastIndex));
  return line;
};

const appendInline = (dest: Array<RichInline>, node: RichInline) => {
  if (node._tag === "Text") {
    const prev = dest[dest.length - 1];
    if (prev?._tag === "Text") {
      dest[dest.length - 1] = { _tag: "Text", value: prev.value + node.value };
      return;
    }
  }
  dest.push(node);
};

const imageFromAttrs = (attrs: Record<string, string>): RichImage | null => {
  const src = attrs.src?.trim();
  if (src === undefined || src === "" || !Markdown.isAllowedUrl(src)) return null;
  return {
    _tag: "RichImage",
    url: src,
    alt: attrs.alt ?? "",
    title: attrs.title ?? null,
    width: parseDimension(attrs.width),
    height: parseDimension(attrs.height),
    align: parseImageAlign(attrs.align),
  };
};

interface InlineFrame {
  readonly tag: string;
  readonly attrs: Record<string, string>;
  readonly content: Array<RichInline>;
}

const plainTextOf = (nodes: ReadonlyArray<RichInline>): string | null => {
  let result = "";
  for (const node of nodes) {
    if (node._tag === "Text" || node._tag === "InlineCode") result += node.value;
    else if (node._tag === "HardBreak") result += "\n";
    else return null;
  }
  return result;
};

const finalizeInlineFrame = (frame: InlineFrame): ReadonlyArray<RichInline> => {
  const { tag, attrs, content } = frame;
  switch (tag) {
    case "a": {
      const href = attrs.href?.trim();
      if (href === undefined || href === "" || !Markdown.isAllowedUrl(href)) return content;
      return [{ _tag: "Link", url: href, title: Option.fromNullishOr(attrs.title), content }];
    }
    case "strong":
    case "b":
      return [{ _tag: "Strong", content }];
    case "em":
    case "i":
      return [{ _tag: "Emphasis", content }];
    case "del":
    case "s":
    case "strike":
      return [{ _tag: "Strikethrough", content }];
    case "code": {
      const plain = plainTextOf(content);
      return plain !== null ? [{ _tag: "InlineCode", value: plain }] : content;
    }
    default:
      return [{ _tag: "HtmlInline", tag: tag as AllowedInlineTag, title: attrs.title, content }];
  }
};

const trimInlines = (nodes: ReadonlyArray<RichInline>): ReadonlyArray<RichInline> => {
  let start = 0;
  let end = nodes.length;
  while (start < end) {
    const first = nodes[start]!;
    if (first._tag === "Text" && first.value.trim() === "") start++;
    else break;
  }
  while (end > start) {
    const last = nodes[end - 1]!;
    if (last._tag === "Text" && last.value.trim() === "") end--;
    else break;
  }
  if (start >= end) return [];
  const slice = nodes.slice(start, end);
  const first = slice[0]!;
  if (first._tag === "Text") slice[0] = { _tag: "Text", value: first.value.trimStart() };
  const last = slice[slice.length - 1]!;
  if (last._tag === "Text") slice[slice.length - 1] = { _tag: "Text", value: last.value.trimEnd() };
  return slice;
};

/** Computes the line span of the non-whitespace portion of `value`, or null if `value` is all whitespace. */
const nonBlankLineSpan = (
  value: string,
  startLine: number,
): { readonly start: number; readonly end: number } | null => {
  const firstNonWs = value.search(/\S/);
  if (firstNonWs === -1) return null;
  let lastNonWs = value.length - 1;
  while (lastNonWs > firstNonWs && /\s/.test(value[lastNonWs]!)) lastNonWs--;
  const start = startLine + countNewlines(value.slice(0, firstNonWs));
  const end = start + countNewlines(value.slice(firstNonWs, lastNonWs + 1));
  return { start, end };
};

const convertMdInline = (node: Markdown.Inline, cursor: TagCursor | null, source: string, line: number): RichInline => {
  switch (node._tag) {
    case "Text":
    case "InlineCode":
    case "HardBreak":
      return node;
    case "Emphasis":
      return { _tag: "Emphasis", content: transformInlines(node.content, cursor, source, line) };
    case "Strong":
      return { _tag: "Strong", content: transformInlines(node.content, cursor, source, line) };
    case "Strikethrough":
      return { _tag: "Strikethrough", content: transformInlines(node.content, cursor, source, line) };
    case "Link":
      return {
        _tag: "Link",
        url: node.url,
        title: node.title,
        content: transformInlines(node.content, cursor, source, line),
      };
    case "Image":
      return {
        _tag: "RichImage",
        url: node.url,
        alt: node.alt,
        title: Option.getOrNull(node.title),
        width: null,
        height: null,
        align: null,
      };
    case "InlineIsland":
      return { _tag: "Text", value: "" };
  }
};

/** Transforms a list of Markdown inline nodes, parsing only raw HTML tags verified by `cursor`. */
const transformInlines = (
  nodes: ReadonlyArray<Markdown.Inline>,
  cursor: TagCursor | null,
  source: string,
  startLine: number,
): ReadonlyArray<RichInline> => {
  if (cursor === null || cursor.index >= cursor.events.length) {
    return nodes.map((node) => convertMdInline(node, null, source, startLine));
  }

  const tokens: Array<StreamToken> = [];
  const inPictureRef = { value: 0 };
  let line = startLine;
  for (const node of nodes) {
    if (node._tag === "Text") {
      line = tokenizeText(node.value, line, cursor, tokens, inPictureRef);
    } else {
      tokens.push({ _tag: "Inline", node: convertMdInline(node, cursor, source, line), line });
    }
  }

  const root: Array<RichInline> = [];
  const stack: Array<InlineFrame> = [];
  let skipUntilOffset = -1;

  const target = () => (stack.length > 0 ? stack[stack.length - 1]!.content : root);

  const closeInline = (tag: string) => {
    const idx = stack.findLastIndex((frame) => frame.tag === tag);
    if (idx === -1) return;
    while (stack.length > idx) {
      const popped = stack.pop()!;
      for (const node of finalizeInlineFrame(popped)) appendInline(target(), node);
    }
  };

  for (const token of tokens) {
    if (skipUntilOffset !== -1) {
      if ("sourceTag" in token) {
        if (token.sourceTag.endOffset === skipUntilOffset) {
          skipUntilOffset = -1;
          continue;
        }
        if (token.sourceTag.offset >= skipUntilOffset) {
          skipUntilOffset = -1;
        } else {
          continue;
        }
      } else {
        continue;
      }
    }
    switch (token._tag) {
      case "Text":
        appendInline(target(), { _tag: "Text", value: token.value });
        break;
      case "Inline":
        appendInline(target(), token.node);
        break;
      case "Void":
        if (token.tag === "br") appendInline(target(), { _tag: "HardBreak" });
        else if (token.tag === "img") {
          const img = imageFromAttrs(token.attrs);
          if (img !== null) appendInline(target(), img);
        }
        break;
      case "Open":
        if (DROP_CONTENT_TAGS.has(token.tag)) {
          const closing = findClosingTagInSource(source, token.sourceTag.endOffset, token.tag);
          if (closing !== null) {
            skipUntilOffset = closing.endOffset;
          } else {
            appendInline(target(), { _tag: "Text", value: token.sourceTag.raw });
          }
        } else if (INLINE_STYLING_TAGS.has(token.tag) && stack.length < MAX_NESTING) {
          stack.push({ tag: token.tag, attrs: token.attrs, content: [] });
        }
        break;
      case "Close":
        if (INLINE_STYLING_TAGS.has(token.tag)) closeInline(token.tag);
        break;
    }
  }

  while (stack.length > 0) {
    const popped = stack.pop()!;
    for (const node of finalizeInlineFrame(popped)) appendInline(target(), node);
  }

  return root;
};

interface BlockFrame {
  readonly tag: string;
  readonly attrs: Record<string, string>;
  readonly startLine: number;
  endLine: number;
  readonly blocks: Array<RichBlock>;
  readonly inlines: Array<RichInline>;
  readonly inlineStack: Array<InlineFrame>;
  inlineStartLine: number | null;
  inlineEndLine: number;
  readonly rows: Array<RichTableRow>;
  readonly headerRows: Array<RichTableRow>;
  readonly cells: Array<RichTableCell>;
  readonly listItems: Array<RichListItem>;
}

const makeFrame = (tag: string, attrs: Record<string, string>, line: number): BlockFrame => ({
  tag,
  attrs,
  startLine: line,
  endLine: line,
  blocks: [],
  inlines: [],
  inlineStack: [],
  inlineStartLine: null,
  inlineEndLine: line,
  rows: [],
  headerRows: [],
  cells: [],
  listItems: [],
});

const flushInlineStack = (frame: BlockFrame) => {
  while (frame.inlineStack.length > 0) {
    const popped = frame.inlineStack.pop()!;
    const dest =
      frame.inlineStack.length > 0 ? frame.inlineStack[frame.inlineStack.length - 1]!.content : frame.inlines;
    for (const node of finalizeInlineFrame(popped)) appendInline(dest, node);
  }
};

const isInlineOnlyBlock = (tag: string): boolean => tag === "p" || tag in HEADING_LEVELS;

const flushPendingParagraph = (frame: BlockFrame, align?: TextAlign) => {
  flushInlineStack(frame);
  if (frame.inlines.length === 0) return;
  const trimmed = trimInlines(frame.inlines);
  frame.inlines.length = 0;
  const startLine = frame.inlineStartLine ?? frame.startLine;
  const endLine = frame.inlineEndLine;
  frame.inlineStartLine = null;
  if (trimmed.length === 0) return;
  frame.blocks.push({
    _tag: "Paragraph",
    ...(align !== undefined && { align }),
    content: trimmed,
    position: posAt(startLine, endLine),
  });
};

const attachClosedFrame = (frame: BlockFrame, parent: BlockFrame) => {
  const { tag, attrs, startLine, endLine } = frame;
  const position = posAt(startLine, endLine);
  parent.endLine = Math.max(parent.endLine, endLine);

  if (tag === "p") {
    const align = parseTextAlign(tag, attrs.align);
    flushPendingParagraph(frame, align);
    if (frame.blocks.length === 1 && frame.blocks[0]!._tag === "Paragraph") {
      // Single paragraph inside `<p>...</p>` keeps the outer `<p>` source span.
      const only = frame.blocks[0]!;
      parent.blocks.push({ ...only, align, position });
    } else if (frame.blocks.length > 0) {
      parent.blocks.push(...frame.blocks);
    }
    return;
  }

  if (tag in HEADING_LEVELS) {
    flushInlineStack(frame);
    const content = trimInlines(frame.inlines);
    if (content.length > 0) {
      parent.blocks.push({
        _tag: "Heading",
        level: HEADING_LEVELS[tag]!,
        align: parseTextAlign(tag, attrs.align),
        content,
        position,
      });
    }
    return;
  }

  if (tag === "blockquote") {
    flushPendingParagraph(frame);
    if (frame.blocks.length > 0) parent.blocks.push({ _tag: "Blockquote", blocks: frame.blocks, position });
    return;
  }

  if (tag === "li") {
    flushPendingParagraph(frame);
    const item: RichListItem = { _tag: "ListItem", checked: Option.none(), blocks: frame.blocks, position };
    if (parent.tag === "ul" || parent.tag === "ol") {
      parent.listItems.push(item);
    } else if (frame.blocks.length > 0) {
      parent.blocks.push(...frame.blocks);
    }
    return;
  }

  if (tag === "ul" || tag === "ol") {
    flushPendingParagraph(frame);
    if (frame.listItems.length > 0) {
      const start = tag === "ol" ? parsePositiveInt(attrs.start, 1_000_000) : undefined;
      parent.blocks.push({
        _tag: "List",
        isOrdered: tag === "ol",
        startNumber: Option.fromNullishOr(start),
        items: frame.listItems,
        position,
      });
    }
    return;
  }

  if (tag === "th" || tag === "td") {
    flushPendingParagraph(frame);
    const cell: RichTableCell = {
      _tag: "TableCell",
      isHeader: tag === "th",
      align: toTableAlignment(parseTextAlign(tag, attrs.align)),
      colSpan: parsePositiveInt(attrs.colspan),
      rowSpan: parsePositiveInt(attrs.rowspan),
      blocks: frame.blocks,
    };
    if (parent.tag === "tr") {
      parent.cells.push(cell);
    } else if (frame.blocks.length > 0) {
      parent.blocks.push(...frame.blocks);
    }
    return;
  }

  if (tag === "tr") {
    if (frame.cells.length > 0) {
      const row: RichTableRow = { _tag: "TableRow", cells: frame.cells };
      if (parent.tag === "thead") parent.headerRows.push(row);
      else if (parent.tag === "tbody" || parent.tag === "tfoot" || parent.tag === "table") parent.rows.push(row);
    }
    return;
  }

  if (tag === "thead" || tag === "tbody" || tag === "tfoot") {
    if (parent.tag === "table") {
      parent.headerRows.push(...frame.headerRows);
      parent.rows.push(...frame.rows);
    }
    return;
  }

  if (tag === "table") {
    const headerRows = [...frame.headerRows];
    const bodyRows = [...frame.rows];
    // Tables without `<thead>` whose first row consists solely of `<th>` cells still use that row as the header.
    if (headerRows.length === 0 && bodyRows.length > 0 && bodyRows[0]!.cells.every((cell) => cell.isHeader)) {
      headerRows.push(bodyRows.shift()!);
    }
    if (headerRows.length > 0 || bodyRows.length > 0) {
      parent.blocks.push({ _tag: "Table", headerRows, bodyRows, position });
    }
    return;
  }

  const containerTag = CONTAINER_TAG_MAP[tag];
  if (containerTag !== undefined) {
    flushPendingParagraph(frame);
    if (frame.blocks.length === 0) return;
    parent.blocks.push({
      _tag: "HtmlBlock",
      tag: containerTag,
      align: parseTextAlign(tag, attrs.align),
      open: containerTag === "details" && Object.hasOwn(attrs, "open") ? true : undefined,
      blocks: frame.blocks,
      position,
    });
  }
};

const shouldAutoClose = (topTag: string, incomingTag: string): boolean => {
  if (topTag === "p") {
    return (
      incomingTag === "p" ||
      incomingTag in HEADING_LEVELS ||
      incomingTag in CONTAINER_TAG_MAP ||
      incomingTag === "blockquote" ||
      incomingTag === "ul" ||
      incomingTag === "ol" ||
      incomingTag === "table" ||
      incomingTag === "pre" ||
      incomingTag === "hr"
    );
  }
  if (topTag === "li") return incomingTag === "li";
  if (topTag === "dt" || topTag === "dd") return incomingTag === "dt" || incomingTag === "dd";
  if (topTag === "td" || topTag === "th") return incomingTag === "td" || incomingTag === "th" || incomingTag === "tr";
  if (topTag === "tr") return incomingTag === "tr" || incomingTag === "tbody" || incomingTag === "tfoot";
  if (topTag === "thead") return incomingTag === "tbody" || incomingTag === "tfoot";
  if (topTag === "tbody") return incomingTag === "tfoot";
  if (topTag === "summary") {
    return incomingTag !== "summary" && !(incomingTag in HEADING_LEVELS) && BLOCK_TAGS.has(incomingTag);
  }
  return false;
};

const blockHasHtml = (block: Markdown.Block, htmlLines: ReadonlySet<number>): boolean => {
  if (htmlLines.size === 0) return false;
  if (block.position === undefined) return true;
  for (let line = block.position.start.line; line <= block.position.end.line; line++) {
    if (htmlLines.has(line)) return true;
  }
  return false;
};

const cursorForBlock = (block: Markdown.Block, source: string, htmlLines: ReadonlySet<number>): TagCursor | null => {
  if (!blockHasHtml(block, htmlLines) || block.position === undefined) return null;
  const events = scanSourceTags(
    source,
    block.position.start.offset,
    block.position.end.offset,
    block.position.start.line,
  );
  return events.some((event) => event.isReal) ? makeCursor(events) : null;
};

const convertMdBlockPlain = (block: Markdown.Block, source: string, htmlLines: ReadonlySet<number>): RichBlock => {
  const startLine = block.position?.start.line ?? 1;
  switch (block._tag) {
    case "Heading": {
      const cursor = cursorForBlock(block, source, htmlLines);
      return {
        _tag: "Heading",
        level: block.level,
        content: transformInlines(block.content, cursor, source, startLine),
        position: block.position,
      };
    }
    case "Paragraph":
      return {
        _tag: "Paragraph",
        content: block.content.map((node) => convertMdInline(node, null, source, startLine)),
        position: block.position,
      };
    case "CodeBlock":
    case "ThematicBreak":
      return block;
    case "Blockquote":
      return {
        _tag: "Blockquote",
        blocks: transformBlocks(block.blocks, source, htmlLines),
        position: block.position,
      };
    case "List":
      return {
        _tag: "List",
        isOrdered: block.isOrdered,
        startNumber: block.startNumber,
        items: block.items.map((item) => ({
          _tag: "ListItem",
          checked: item.checked,
          blocks: transformBlocks(item.blocks, source, htmlLines),
          position: item.position,
        })),
        position: block.position,
      };
    case "Table": {
      const cursor = cursorForBlock(block, source, htmlLines);
      const toRow = (row: Markdown.TableRow, isHeader: boolean): RichTableRow => ({
        _tag: "TableRow",
        cells: row.cells.map((cell, index) => {
          const content = transformInlines(cell.content, cursor, source, startLine);
          return {
            _tag: "TableCell",
            isHeader,
            align: block.alignments[index] ?? "None",
            blocks: content.length === 0 ? [] : [{ _tag: "Paragraph", content }],
          };
        }),
      });
      return {
        _tag: "Table",
        headerRows: [toRow(block.headerRow, true)],
        bodyRows: block.bodyRows.map((row) => toRow(row, false)),
        position: block.position,
      };
    }
    case "Island":
      return {
        _tag: "HtmlBlock",
        tag: "div",
        blocks: transformBlocks(block.blocks, source, htmlLines),
        position: block.position,
      };
  }
};

const transformBlocks = (
  blocks: ReadonlyArray<Markdown.Block>,
  source: string,
  htmlLines: ReadonlySet<number>,
): ReadonlyArray<RichBlock> => {
  const root = makeFrame("root", {}, 1);
  const stack: Array<BlockFrame> = [root];
  const inPictureRef = { value: 0 };
  let skipUntilOffset = -1;

  const top = () => stack[stack.length - 1]!;

  const popFrame = (endLine: number) => {
    const popped = stack.pop()!;
    popped.endLine = Math.max(popped.endLine, endLine);
    attachClosedFrame(popped, top());
  };

  const closeTag = (tag: string, line: number) => {
    const current = top();
    if (INLINE_STYLING_TAGS.has(tag)) {
      const idx = current.inlineStack.findLastIndex((frame) => frame.tag === tag);
      if (idx === -1) return;
      while (current.inlineStack.length > idx) {
        const popped = current.inlineStack.pop()!;
        const dest =
          current.inlineStack.length > 0
            ? current.inlineStack[current.inlineStack.length - 1]!.content
            : current.inlines;
        for (const node of finalizeInlineFrame(popped)) appendInline(dest, node);
      }
      return;
    }
    if (!BLOCK_TAGS.has(tag)) return;
    const idx = stack.findLastIndex((frame, i) => i > 0 && frame.tag === tag);
    if (idx === -1) return;
    while (stack.length > idx) popFrame(line);
  };

  const pushInline = (node: RichInline, startLine: number, endLine: number) => {
    const current = top();
    if (STRUCTURAL_PARENT_TAGS.has(current.tag)) return;
    let effectiveStart = startLine;
    let effectiveEnd = endLine;
    if (node._tag === "Text") {
      const span = nonBlankLineSpan(node.value, startLine);
      if (span === null) {
        if (current.inlineStack.length === 0 && current.inlines.length === 0) return;
        const dest =
          current.inlineStack.length > 0
            ? current.inlineStack[current.inlineStack.length - 1]!.content
            : current.inlines;
        appendInline(dest, node);
        return;
      }
      effectiveStart = span.start;
      effectiveEnd = span.end;
    }
    if (current.inlineStartLine === null) current.inlineStartLine = effectiveStart;
    current.inlineEndLine = Math.max(current.inlineEndLine, effectiveEnd);
    current.endLine = Math.max(current.endLine, effectiveEnd);
    const dest =
      current.inlineStack.length > 0 ? current.inlineStack[current.inlineStack.length - 1]!.content : current.inlines;
    appendInline(dest, node);
  };

  const feedParagraph = (paragraph: Markdown.Paragraph) => {
    const startLine = paragraph.position?.start.line ?? 1;
    const cursor = cursorForBlock(paragraph, source, htmlLines);
    const tokens: Array<StreamToken> = [];
    let line = startLine;
    for (const node of paragraph.content) {
      if (node._tag === "Text") {
        line = tokenizeText(node.value, line, cursor, tokens, inPictureRef);
      } else {
        tokens.push({ _tag: "Inline", node: convertMdInline(node, cursor, source, line), line });
      }
    }

    for (const token of tokens) {
      if (skipUntilOffset !== -1) {
        if ("sourceTag" in token) {
          if (token.sourceTag.endOffset === skipUntilOffset) {
            skipUntilOffset = -1;
            continue;
          }
          if (token.sourceTag.offset >= skipUntilOffset) {
            skipUntilOffset = -1;
          } else {
            continue;
          }
        } else {
          continue;
        }
      }

      switch (token._tag) {
        case "Text":
          pushInline({ _tag: "Text", value: token.value }, token.startLine, token.endLine);
          break;
        case "Inline":
          pushInline(token.node, token.line, token.line);
          break;
        case "Void":
          if (token.tag === "hr") {
            while (stack.length > 1 && shouldAutoClose(top().tag, "hr")) popFrame(token.line);
            flushPendingParagraph(top());
            top().blocks.push({ _tag: "ThematicBreak", position: posAt(token.line, token.line) });
          } else if (token.tag === "br") {
            pushInline({ _tag: "HardBreak" }, token.line, token.line);
          } else if (token.tag === "img") {
            const img = imageFromAttrs(token.attrs);
            if (img !== null) pushInline(img, token.line, token.line);
          }
          break;
        case "Open":
          if (DROP_CONTENT_TAGS.has(token.tag)) {
            const closing = findClosingTagInSource(source, token.sourceTag.endOffset, token.tag);
            if (closing !== null) {
              skipUntilOffset = closing.endOffset;
            } else {
              pushInline({ _tag: "Text", value: token.sourceTag.raw }, token.line, token.sourceTag.endLine);
            }
          } else if (token.tag === "pre") {
            const closing = findClosingTagInSource(source, token.sourceTag.endOffset, "pre");
            if (closing !== null) {
              while (stack.length > 1 && shouldAutoClose(top().tag, "pre")) popFrame(token.line);
              flushPendingParagraph(top());
              top().blocks.push(extractPreCodeBlock(source, token.sourceTag, closing));
              top().endLine = Math.max(top().endLine, closing.endLine);
              skipUntilOffset = closing.endOffset;
            } else {
              pushInline({ _tag: "Text", value: token.sourceTag.raw }, token.line, token.sourceTag.endLine);
            }
          } else if (BLOCK_TAGS.has(token.tag)) {
            while (stack.length > 1 && shouldAutoClose(top().tag, token.tag)) popFrame(token.line);
            if (!isInlineOnlyBlock(top().tag)) flushPendingParagraph(top());
            if (stack.length < MAX_NESTING) {
              stack.push(makeFrame(token.tag, token.attrs, token.line));
            }
          } else if (INLINE_STYLING_TAGS.has(token.tag)) {
            const current = top();
            if (!STRUCTURAL_PARENT_TAGS.has(current.tag) && current.inlineStack.length < MAX_NESTING) {
              if (current.inlineStartLine === null) current.inlineStartLine = token.line;
              current.inlineEndLine = Math.max(current.inlineEndLine, token.line);
              current.inlineStack.push({ tag: token.tag, attrs: token.attrs, content: [] });
            }
          }
          break;
        case "Close":
          closeTag(token.tag, token.line);
          break;
      }
    }

    // Flush paragraph lines accumulated in a container or multi-paragraph `<p>` before moving on to the next block.
    const current = top();
    if (current.tag === "p") {
      flushPendingParagraph(current, parseTextAlign("p", current.attrs.align));
    } else if (!isInlineOnlyBlock(current.tag)) {
      flushPendingParagraph(current);
    }
  };

  for (const block of blocks) {
    if (skipUntilOffset !== -1) {
      const blockStart = block.position?.start.offset ?? -1;
      const blockEnd = block.position?.end.offset ?? -1;
      if (blockEnd !== -1 && blockEnd <= skipUntilOffset) continue;
      if (blockStart !== -1 && blockStart >= skipUntilOffset) skipUntilOffset = -1;
    }

    if (block._tag === "Paragraph" && (blockHasHtml(block, htmlLines) || stack.length > 1 || skipUntilOffset !== -1)) {
      feedParagraph(block);
      continue;
    }

    if (skipUntilOffset !== -1) continue;

    // A non-HTML Markdown block closes any still-open inline-only HTML block such as `<p>` or `<h1>`.
    while (stack.length > 1 && isInlineOnlyBlock(top().tag)) {
      popFrame(block.position?.start.line ?? top().endLine);
    }
    flushPendingParagraph(top());
    const converted = convertMdBlockPlain(block, source, htmlLines);
    top().blocks.push(converted);
    if (block.position !== undefined) top().endLine = Math.max(top().endLine, block.position.end.line);
  }

  while (stack.length > 1) popFrame(top().endLine);
  flushPendingParagraph(root);

  return root.blocks;
};

// `MarkdownParser.Problem` exposes only `{ line, message }` without a structured tag; matching the prefix of
// `effect/ui/html`'s raw-HTML diagnostic lets us skip HTML scanning on plain Markdown documents.
const isHtmlProblem = (problem: MarkdownParser.Problem): boolean =>
  problem.message.startsWith('Unsupported markdown node "html"');

/**
 * Converts a parsed `Markdown.Document` into a `RichDocument`, elevating safe raw HTML blocks and inline tags verified
 * against `source` into structured nodes while leaving escaped tags, entities, and code blocks untouched.
 */
export const toRichMarkdown = (
  document: Markdown.Document,
  problems: ReadonlyArray<MarkdownParser.Problem>,
  source: string,
): RichDocument => {
  const htmlLines = new Set<number>();
  for (const problem of problems) {
    if (isHtmlProblem(problem)) htmlLines.add(problem.line);
  }
  return { blocks: transformBlocks(document.blocks, source, htmlLines) };
};
