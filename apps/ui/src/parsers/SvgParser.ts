import type { Html } from "effect/ui/html";

export const DEFAULT_VIEW_BOX = "0 0 24 24";

export type SvgChildTag =
  | "g"
  | "path"
  | "circle"
  | "ellipse"
  | "line"
  | "polyline"
  | "polygon"
  | "rect"
  | "defs"
  | "use"
  | "symbol"
  | "clipPath"
  | "mask"
  | "pattern"
  | "marker"
  | "linearGradient"
  | "radialGradient"
  | "stop"
  | "filter";

const _assertValidSvgChildTag: [SvgChildTag] extends [Exclude<Html.SvgTag, "svg">] ? true : never = true;
void _assertValidSvgChildTag;

export interface SvgChildNode {
  readonly tag: SvgChildTag;
  readonly attrs: Readonly<Record<string, string>>;
  readonly children: ReadonlyArray<SvgChildNode>;
}

export interface ParsedSvg {
  readonly viewBox: string;
  readonly fill: string;
  readonly stroke: string | undefined;
  readonly strokeLinecap: string | undefined;
  readonly strokeLinejoin: string | undefined;
  readonly children: ReadonlyArray<SvgChildNode>;
}

interface MutableSvgChildNode {
  readonly tag: SvgChildTag;
  readonly attrs: Readonly<Record<string, string>>;
  readonly children: Array<SvgChildNode>;
}

type StackFrame =
  { readonly kind: "node"; readonly node: MutableSvgChildNode } | { readonly kind: "skip"; readonly tag: string };

const ALLOWED_CHILD_TAGS: ReadonlySet<SvgChildTag> = new Set<SvgChildTag>([
  "g",
  "path",
  "circle",
  "ellipse",
  "line",
  "polyline",
  "polygon",
  "rect",
  "defs",
  "use",
  "symbol",
  "clipPath",
  "mask",
  "pattern",
  "marker",
  "linearGradient",
  "radialGradient",
  "stop",
  "filter",
]);

const isAllowedChildTag = (tag: string): tag is SvgChildTag => ALLOWED_CHILD_TAGS.has(tag as SvgChildTag);

const CACHE_LIMIT = 512;
const svgCache = new Map<string, ParsedSvg>();

const EMPTY_SVG: ParsedSvg = {
  viewBox: DEFAULT_VIEW_BOX,
  fill: "none",
  stroke: undefined,
  strokeLinecap: undefined,
  strokeLinejoin: undefined,
  children: [],
};

const XML_ENTITY_RE = /&(quot|apos|lt|gt|amp|#\d+|#x[0-9a-fA-F]+);/g;

const decodeXmlEntities = (value: string): string => {
  if (!value.includes("&")) return value;
  return value.replace(XML_ENTITY_RE, (full, entity: string) => {
    switch (entity) {
      case "quot":
        return '"';
      case "apos":
        return "'";
      case "lt":
        return "<";
      case "gt":
        return ">";
      case "amp":
        return "&";
      default: {
        const code = entity.startsWith("#x")
          ? Number.parseInt(entity.slice(2), 16)
          : Number.parseInt(entity.slice(1), 10);
        if (code > 0 && code <= 0x10ffff && !(code >= 0xd800 && code <= 0xdfff)) {
          return String.fromCodePoint(code);
        }
        return full;
      }
    }
  });
};

const isWhitespace = (ch: string): boolean => ch === " " || ch === "\t" || ch === "\n" || ch === "\r" || ch === "\f";

const isTagNameStart = (ch: string): boolean => {
  const code = ch.charCodeAt(0);
  return (code >= 65 && code <= 90) || (code >= 97 && code <= 122) || code === 95 || code === 58;
};

const normalizeUriForSchemeCheck = (value: string): string => {
  let out = "";
  for (let i = 0; i < value.length; i++) {
    const code = value.charCodeAt(i);
    if (code > 0x20 && code !== 0x7f) out += value[i]!;
  }
  return out.toLowerCase();
};

const sanitizeChildAttrs = (rawAttrs: Readonly<Record<string, string>>): Record<string, string> => {
  const out: Record<string, string> = {};
  for (const [name, rawValue] of Object.entries(rawAttrs)) {
    const lower = name.toLowerCase();
    if (lower.startsWith("on")) continue;
    if (lower === "xmlns" || lower.startsWith("xmlns:")) continue;
    if (lower === "href" || lower === "xlink:href") {
      const normalized = normalizeUriForSchemeCheck(rawValue);
      if (
        normalized.startsWith("javascript:") ||
        normalized.startsWith("vbscript:") ||
        normalized.startsWith("data:")
      ) {
        continue;
      }
    }
    out[name] = rawValue;
  }
  return out;
};

/** The transparent 24×24 square Tabler puts first in every icon, which draws nothing. */
const isSpacer = (attrs: Readonly<Record<string, string>>): boolean =>
  attrs["stroke"] === "none" && attrs["fill"] === "none";

const skipWs = (source: string, index: number): number => {
  let i = index;
  while (i < source.length && isWhitespace(source[i]!)) i++;
  return i;
};

const parseTagAttrs = (
  source: string,
  start: number,
): { readonly attrs: Record<string, string>; readonly selfClosing: boolean; readonly nextIndex: number } | null => {
  const attrs: Record<string, string> = {};
  const len = source.length;
  let i = start;

  while (i < len) {
    i = skipWs(source, i);
    if (i >= len) return null;
    const ch = source[i]!;
    if (ch === ">") {
      return { attrs, selfClosing: false, nextIndex: i + 1 };
    }
    if (ch === "/") {
      if (source[i + 1] === ">") {
        return { attrs, selfClosing: true, nextIndex: i + 2 };
      }
      i++;
      continue;
    }

    const nameStart = i;
    while (i < len) {
      const c = source[i]!;
      if (isWhitespace(c) || c === "=" || c === ">" || c === "/") break;
      i++;
    }
    const name = source.slice(nameStart, i);
    if (name === "") {
      i++;
      continue;
    }

    i = skipWs(source, i);
    let value = "";
    if (source[i] === "=") {
      i = skipWs(source, i + 1);
      if (i >= len) return null;
      const quote = source[i]!;
      if (quote === '"' || quote === "'") {
        const valStart = i + 1;
        const valEnd = source.indexOf(quote, valStart);
        if (valEnd === -1) return null;
        value = decodeXmlEntities(source.slice(valStart, valEnd));
        i = valEnd + 1;
      } else {
        const valStart = i;
        while (i < len) {
          const c = source[i]!;
          if (isWhitespace(c) || c === ">" || (c === "/" && source[i + 1] === ">")) break;
          i++;
        }
        value = decodeXmlEntities(source.slice(valStart, i));
      }
    }

    attrs[name] = value;
  }

  return null;
};

const parseUncached = (source: string): ParsedSvg => {
  const len = source.length;
  let pos = 0;

  let root: {
    readonly viewBox: string;
    readonly fill: string;
    readonly stroke: string | undefined;
    readonly strokeLinecap: string | undefined;
    readonly strokeLinejoin: string | undefined;
    readonly children: Array<SvgChildNode>;
  } | null = null;
  const stack: Array<StackFrame> = [];

  while (pos < len) {
    const lt = source.indexOf("<", pos);
    if (lt === -1 || lt + 1 >= len) break;

    if (source.startsWith("<!--", lt)) {
      const end = source.indexOf("-->", lt + 4);
      if (end === -1) break;
      pos = end + 3;
      continue;
    }

    if (source.startsWith("<?", lt)) {
      const end = source.indexOf("?>", lt + 2);
      if (end === -1) break;
      pos = end + 2;
      continue;
    }

    if (source.startsWith("<![CDATA[", lt)) {
      const end = source.indexOf("]]>", lt + 9);
      if (end === -1) break;
      pos = end + 3;
      continue;
    }

    if (source.startsWith("<!", lt)) {
      const end = source.indexOf(">", lt + 2);
      if (end === -1) break;
      pos = end + 1;
      continue;
    }

    if (source[lt + 1] === "/") {
      const nameStart = skipWs(source, lt + 2);
      let nameEnd = nameStart;
      while (nameEnd < len && !isWhitespace(source[nameEnd]!) && source[nameEnd] !== ">") {
        nameEnd++;
      }
      const closeTag = source.slice(nameStart, nameEnd);
      const gt = source.indexOf(">", nameEnd);
      if (gt === -1) break;
      pos = gt + 1;

      if (root === null) continue;
      if (closeTag === "svg" && stack.length === 0) break;

      let matchIdx = -1;
      for (let k = stack.length - 1; k >= 0; k--) {
        const frame = stack[k]!;
        const frameTag = frame.kind === "node" ? frame.node.tag : frame.tag;
        if (frameTag === closeTag) {
          matchIdx = k;
          break;
        }
      }
      if (matchIdx !== -1) {
        stack.length = matchIdx;
      } else if (closeTag === "svg") {
        break;
      }
      continue;
    }

    const tagStart = lt + 1;
    if (!isTagNameStart(source[tagStart]!)) {
      pos = tagStart;
      continue;
    }

    let tagEnd = tagStart;
    while (tagEnd < len && !isWhitespace(source[tagEnd]!) && source[tagEnd] !== "/" && source[tagEnd] !== ">") {
      tagEnd++;
    }
    const tagName = source.slice(tagStart, tagEnd);
    const parsedTag = parseTagAttrs(source, tagEnd);
    if (parsedTag === null) break;
    pos = parsedTag.nextIndex;

    if (root === null) {
      if (tagName === "svg") {
        const rawViewBox = parsedTag.attrs["viewBox"]?.trim();
        const viewBox = rawViewBox !== undefined && rawViewBox !== "" ? rawViewBox : DEFAULT_VIEW_BOX;
        const fill = parsedTag.attrs["fill"] ?? "none";
        root = {
          viewBox,
          fill,
          stroke: parsedTag.attrs["stroke"],
          strokeLinecap: parsedTag.attrs["stroke-linecap"],
          strokeLinejoin: parsedTag.attrs["stroke-linejoin"],
          children: [],
        };
        if (parsedTag.selfClosing) break;
      }
      continue;
    }

    const skipping = stack.some((frame) => frame.kind === "skip");
    if (!skipping && isAllowedChildTag(tagName)) {
      const node: MutableSvgChildNode = {
        tag: tagName,
        attrs: sanitizeChildAttrs(parsedTag.attrs),
        children: [],
      };
      const parent = stack[stack.length - 1];
      if (parent === undefined) {
        if (!isSpacer(node.attrs)) root.children.push(node);
      } else if (parent.kind === "node") {
        parent.node.children.push(node);
      }
      if (!parsedTag.selfClosing) {
        stack.push({ kind: "node", node });
      }
    } else if (!parsedTag.selfClosing) {
      stack.push({ kind: "skip", tag: tagName });
    }
  }

  if (root === null) return EMPTY_SVG;
  return {
    viewBox: root.viewBox,
    fill: root.fill,
    stroke: root.stroke,
    strokeLinecap: root.strokeLinecap,
    strokeLinejoin: root.strokeLinejoin,
    children: root.children,
  };
};

/** Parses a Tabler or raw SVG string into sanitized root metadata and child nodes. */
export function parseSvg(source: string): ParsedSvg {
  const cached = svgCache.get(source);
  if (cached !== undefined) return cached;

  const parsed = parseUncached(source);
  if (svgCache.size >= CACHE_LIMIT) {
    const oldest = svgCache.keys().next().value;
    if (oldest !== undefined) svgCache.delete(oldest);
  }
  svgCache.set(source, parsed);
  return parsed;
}
