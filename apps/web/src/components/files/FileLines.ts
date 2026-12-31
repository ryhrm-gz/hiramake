import { FileContent, GitFileDiff } from "@hiramake/protocol";
import { Schema, Stream } from "effect";
import { Subscription, UiSchema } from "effect/ui";
import { Html } from "effect/ui/html";
import { VirtualListScrollTo } from "effect/ui/kit";
import { type CodeLine, languageOf, splitLines } from "../../parsers/CodeHighlighter";
import { AppLocale, t } from "../../services/AppLanguage";
import { awaitHighlight, isHighlighted, lookupHighlightedLines } from "../../services/CodeHighlight";
import { type CodeRow, CodeRows } from "../code/CodeRows";
import { LineDragEvent } from "../code/lib/FollowLineDrag";
import { RowPlace } from "../kit/VirtualRows";
import { type LineMark, lineMarks } from "./lib/fileChanges";
import { LineRange } from "./lib/fileReferences";

export const FileLinesMessage = UiSchema.TaggedEnum({
  ClickedNumber: { line: Schema.Int, extend: Schema.Boolean },
  ClickedComment: { line: Schema.Int },
  Dragged: { event: LineDragEvent },
  PressedCode: {},
  CameToRest: { place: RowPlace },
  Highlighted: { revision: Schema.Int },
});

export const FileLinesEvents = UiSchema.TaggedEnum({
  Picked: { line: Schema.Int, extend: Schema.Boolean },
  CommentedLine: { line: Schema.Int },
  DraggedLines: { from: Schema.Int, to: Schema.Int },
  FinishedDrag: { from: Schema.Int, to: Schema.Int, comment: Schema.Boolean },
  CancelledDrag: {},
  PressedCode: {},
  Scrolled: { place: RowPlace },
});

const rawLines = new WeakMap<FileContent, ReadonlyArray<string>>();
const rawLinesOf = (content: FileContent): ReadonlyArray<string> => {
  let lines = rawLines.get(content);
  if (lines === undefined) {
    lines = splitLines(content.content);
    rawLines.set(content, lines);
  }
  return lines;
};

const contentIds = new WeakMap<FileContent, number>();
let nextContentId = 1;
const contentIdOf = (content: FileContent): number => {
  let id = contentIds.get(content);
  if (id === undefined) {
    id = nextContentId++;
    contentIds.set(content, id);
  }
  return id;
};

const highlighted = new WeakMap<FileContent, ReadonlyArray<CodeLine>>();

/** The file's lines in color, worked out once however often some of them are picked. */
const linesOf = (content: FileContent): ReadonlyArray<CodeLine> => {
  const cached = highlighted.get(content);
  if (cached !== undefined) return cached;
  const result = lookupHighlightedLines(rawLinesOf(content), languageOf(content.file));
  if (result.ready) highlighted.set(content, result.lines);
  return result.lines;
};

const markClasses: Readonly<Record<LineMark, string>> = {
  added: "w-0.75 h-full bg-gr",
  changed: "w-0.75 h-full bg-ye",
  // Nothing of it is left but the place, above the line that came after it.
  deleted: "w-2 h-0.5 bg-re",
};

/**
 * The file's numbered lines, with a mark on those that have changed. A press on a number picks the line, and with Shift
 * all up to it.
 */
export const FileLines = Html.component({
  name: "FileLines",
  props: Schema.Struct({
    content: FileContent,
    /** What has changed in the file; null while that is not read, or if nothing has. */
    diff: Schema.NullOr(GitFileDiff),
    /** Whether git doesn't know the file yet, so that all of it is new. */
    untracked: Schema.Boolean,
    picked: Schema.NullOr(LineRange),
    /** Whether lines can be commented on from the gutter (`+` trigger). */
    canComment: Schema.Boolean,
    /** Element id on the scrolling viewport, so `LinesComment` can follow picked lines inside it. */
    viewportId: Schema.String,
    scrollTo: Schema.NullOr(VirtualListScrollTo),
  }),
  model: Schema.Struct({ highlighted: Schema.Int }),
  message: FileLinesMessage,
  events: FileLinesEvents,
  reads: { lang: { provider: AppLocale, optional: true } },
}).make({
  init: () => ({ highlighted: 0 }),
  subscriptions: ({ props: { content } }) => {
    if (highlighted.has(content)) return [];
    const lines = rawLinesOf(content);
    const language = languageOf(content.file);
    return isHighlighted(lines, language)
      ? []
      : [
          Subscription.make(
            `highlight:${contentIdOf(content)}`,
            awaitHighlight(lines, language).pipe(Stream.map((revision) => FileLinesMessage.Highlighted({ revision }))),
          ),
        ];
  },
  update: {
    ClickedNumber: ($, { line, extend }) => $.emit(FileLinesEvents.Picked({ line, extend })),
    ClickedComment: ($, { line }) => $.emit(FileLinesEvents.CommentedLine({ line })),
    Dragged: ($, { event }) => {
      switch (event._tag) {
        case "Updated":
          return $.emit(FileLinesEvents.DraggedLines({ from: event.from, to: event.to }));
        case "Finished":
          return $.emit(FileLinesEvents.FinishedDrag({ from: event.from, to: event.to, comment: event.comment }));
        case "Cancelled":
          return $.emit(FileLinesEvents.CancelledDrag());
      }
    },
    PressedCode: ($) => ($.props.picked === null ? $.model : $.emit(FileLinesEvents.PressedCode())),
    CameToRest: ($, { place }) => $.emit(FileLinesEvents.Scrolled({ place })),
    Highlighted: ($, { revision }) => $.evolve({ highlighted: revision }),
  },
  view: (h) => {
    const { content, diff, untracked, picked, canComment, viewportId, scrollTo } = h.props;
    const tr = t(h.reads.lang);
    const marks = diff === null ? null : lineMarks(diff);
    const isPicked = (line: number) => picked !== null && line >= picked.from && line <= picked.to;
    return CodeRows(h, {
      testId: "file-lines",
      viewportId,
      commentable: content.file,
      rows: linesOf(content).map((code, index): CodeRow => {
        const number = index + 1;
        const mark = untracked ? "added" : marks?.get(number);
        return {
          rowClass: isPicked(number) ? "bg-cy-bg" : "bg-bg",
          number,
          sign: "",
          numberClass: isPicked(number) ? "text-tx" : "text-tx-3",
          markClass: mark === undefined ? undefined : markClasses[mark],
          code,
        };
      }),
      picking: {
        label: (line) => tr("files.pickLine", { line }),
        isPicked,
        onPick: (line, extend) => FileLinesMessage.ClickedNumber({ line, extend }),
        onPressCode: FileLinesMessage.PressedCode(),
        onDrag: (event) => FileLinesMessage.Dragged({ event }),
        comment: canComment
          ? {
              label: (line) => tr("comment.onLine", { line }),
              isActive: (line) => picked !== null && line === picked.to,
              onComment: (line) => FileLinesMessage.ClickedComment({ line }),
            }
          : undefined,
      },
      scrolling: { to: scrollTo, onRest: (place) => FileLinesMessage.CameToRest({ place }) },
    });
  },
});
