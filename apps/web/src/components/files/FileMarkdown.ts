import { Predicate, Schema } from "effect";
import { UiSchema, type View } from "effect/ui";
import { Html } from "effect/ui/html";
import { COMMENTABLE, SOURCE_LINE, SOURCE_LINE_END } from "../comment/lib/commentable";
import { renderRichDocument } from "../thread/MarkdownView";
import {
  formatFrontmatterYaml,
  frontmatterEntries,
  type FrontmatterEntry,
  type ParsedFrontmatter,
  parseFileMarkdown,
} from "./lib/fileMarkdown";
import { filesNamedIn, LineRange } from "./lib/fileReferences";
import { splitPath } from "./lib/fileTree";
import { MarkdownImage } from "./MarkdownImage";

export const FileMarkdownMessage = UiSchema.TaggedEnum({
  ClickedFile: { file: Schema.String, lines: Schema.NullOr(LineRange) },
});

export const FileMarkdownEvents = UiSchema.TaggedEnum({
  OpenedFile: { file: Schema.String, lines: Schema.NullOr(LineRange) },
});

const isScalar = (value: unknown): value is string | number | boolean =>
  Predicate.isString(value) || Predicate.isNumber(value) || Predicate.isBoolean(value);

const MAX_NESTED_DEPTH = 3;

/** A formatted value of a YAML frontmatter field. */
const FrontmatterValue = <M>(h: Html.H<M>, value: unknown, depth: number): View.Content<M> => {
  if (value === null || value === undefined) return h.span.class("font-mono text-xs text-tx-3").children("null");
  if (Predicate.isString(value)) return h.span.class("whitespace-pre-wrap").children(value);
  if (Predicate.isNumber(value) || Predicate.isBoolean(value)) {
    return h.span.class("font-mono text-xs").children(String(value));
  }
  if (Array.isArray(value)) {
    if (value.length === 0) return h.span.class("font-mono text-xs text-tx-3").children("[]");
    if (value.every(isScalar)) {
      return h.div
        .class("flex flex-wrap gap-1")
        .children(
          value.map((item) => h.span.class("rounded-sm bg-ui px-1.5 py-0.5 text-xs text-tx").children(String(item))),
        );
    }
    return YamlBlock(h, value);
  }
  if (Predicate.isReadonlyObject(value)) {
    const entries = frontmatterEntries(value);
    if (entries.length === 0) return h.span.class("font-mono text-xs text-tx-3").children("{}");
    if (depth < MAX_NESTED_DEPTH) return FrontmatterTable(h, entries, depth + 1);
    return YamlBlock(h, value);
  }
  return h.span.children(String(value));
};

/** `pre`: a value with too much in it to lay out. */
const YamlBlock = <M>(h: Html.H<M>, value: unknown) =>
  h.pre
    .class("font-mono text-xs leading-[1.4] whitespace-pre-wrap wrap-anywhere text-tx")
    .children(formatFrontmatterYaml(value));

/** `table`: key-value rows of a frontmatter mapping. */
const FrontmatterTable = <M>(h: Html.H<M>, entries: ReadonlyArray<FrontmatterEntry>, depth: number): View.Content<M> =>
  h.table
    .class("w-full text-sm")
    .children(
      h.tbody.children(
        entries.map(({ key, value }) =>
          h.tr.children(
            h.th
              .attr("scope", "row")
              .class("w-px pr-4 py-0.75 text-left align-top font-mono text-xs font-normal text-tx-2 whitespace-nowrap")
              .children(key),
            h.td.class("py-0.75 align-top text-tx wrap-anywhere").children(FrontmatterValue(h, value, depth)),
          ),
        ),
      ),
    );

/** `div`: YAML frontmatter metadata separated from the Markdown body. */
const FrontmatterCard = <M>(h: Html.H<M>, frontmatter: ParsedFrontmatter) =>
  h.div
    .attrs({
      "data-testid": "markdown-frontmatter",
      [SOURCE_LINE]: "1",
      [SOURCE_LINE_END]: String(frontmatter.endLine),
    })
    .class("mb-5 rounded-xl border border-ui bg-bg-2 px-3.5 py-2.5")
    .children(FrontmatterTable(h, frontmatter.entries, 0));

const IMAGE_FILE_RE = /\.(?:avif|bmp|gif|ico|jpe?g|png|svg|webp)$/i;
const EXTERNAL_URL_RE = /^(?:https?|mailto|data):/i;

const decodeUrlPath = (url: string): string => {
  const bare = url.split(/[?#]/, 1)[0]!;
  try {
    return decodeURI(bare);
  } catch {
    return bare;
  }
};

const normalizeRelativePath = (rawPath: string, directory: string): string | null => {
  const parts: Array<string> = [];
  for (const part of `${directory}/${rawPath}`.split("/")) {
    if (part === "" || part === ".") continue;
    if (part !== "..") parts.push(part);
    else if (parts.pop() === undefined) return null;
  }
  return parts.join("/");
};

/**
 * Resolves a local image URL in a Markdown file by exact path match (never basename/suffix fallback).
 * Leading `/` is resolved from the worktree root as on GitHub; relative paths check the file's directory first.
 */
export const resolveLocalImage = (url: string, fileSet: ReadonlySet<string>, directory: string): string | null => {
  const trimmed = url.trim();
  if (trimmed === "" || EXTERNAL_URL_RE.test(trimmed)) return null;
  const decoded = decodeUrlPath(trimmed);
  if (!IMAGE_FILE_RE.test(decoded)) return null;
  if (decoded.startsWith("/")) {
    const fromRoot = normalizeRelativePath(decoded.slice(1), "");
    return fromRoot !== null && fileSet.has(fromRoot) ? fromRoot : null;
  }
  for (const base of directory === "" ? [""] : [directory, ""]) {
    const candidate = normalizeRelativePath(decoded, base);
    if (candidate !== null && fileSet.has(candidate)) return candidate;
  }
  return null;
};

/** A Markdown file laid out, drawn once per content. The files of the worktree that it names are buttons. */
export const FileMarkdown = Html.component({
  name: "FileMarkdown",
  props: Schema.Struct({
    /** The worktree's folder. */
    root: Schema.String,
    file: Schema.String,
    text: Schema.String,
    /** All of the worktree's files, as far as they are read. */
    files: Schema.Array(Schema.String),
  }),
  model: Schema.Null,
  message: FileMarkdownMessage,
  events: FileMarkdownEvents,
}).make({
  init: () => null,
  update: {
    ClickedFile: ($, { file, lines }) => $.emit(FileMarkdownEvents.OpenedFile({ file, lines })),
  },
  view: (h) => {
    const { root, file, text, files } = h.props;
    const directory = splitPath(file).directory;
    const worktree = { root, files };
    const fileSet = new Set(files);
    const { document, frontmatter } = parseFileMarkdown(text);
    return h.article
      .attr(COMMENTABLE, file)
      .class("max-w-180 mx-auto py-6 px-6 text-base")
      .children(
        frontmatter !== null && FrontmatterCard(h, frontmatter),
        renderRichDocument(h, document, {
          links: {
            files: filesNamedIn(text, worktree, directory),
            onOpen: ({ file, lines }) => FileMarkdownMessage.ClickedFile({ file, lines }),
          },
          renderImage: (ih, image, occurrence) => {
            const resolved = resolveLocalImage(image.url, fileSet, directory);
            if (resolved === null) return undefined;
            return MarkdownImage(ih, {
              key: `img-${occurrence}-${resolved}`,
              props: {
                path: root,
                file: resolved,
                alt: image.alt,
                title: image.title,
                width: image.width,
                height: image.height,
                align: image.align,
              },
            });
          },
        }),
      );
  },
});
