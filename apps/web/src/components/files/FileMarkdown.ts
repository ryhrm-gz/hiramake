import { Schema } from "effect";
import { UiSchema } from "effect/ui";
import { Html } from "effect/ui/html";
import { COMMENTABLE } from "../comment/lib/commentable";
import { renderMarkdown } from "../thread/MarkdownView";
import { filesNamedIn, LineRange } from "./lib/fileReferences";
import { splitPath } from "./lib/fileTree";

export const FileMarkdownMessage = UiSchema.TaggedEnum({
  ClickedFile: { file: Schema.String, lines: Schema.NullOr(LineRange) },
});

export const FileMarkdownEvents = UiSchema.TaggedEnum({
  OpenedFile: { file: Schema.String, lines: Schema.NullOr(LineRange) },
});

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
    return h.article
      .attr(COMMENTABLE, file)
      .class("max-w-180 mx-auto py-6 px-6 text-base")
      .children(
        renderMarkdown(h, text, {
          files: filesNamedIn(text, { root, files }, splitPath(file).directory),
          onOpen: ({ file, lines }) => FileMarkdownMessage.ClickedFile({ file, lines }),
        }),
      );
  },
});
