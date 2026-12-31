import { Schema } from "effect";
import { AsyncResult } from "effect/reactivity";
import { Command, Mount } from "effect/ui";
import { Html } from "effect/ui/html";
import { Button } from "effect/ui/kit";
import { type Language } from "@hiramake/i18n";
import type { FileContent } from "@hiramake/protocol";
import { splitLines } from "../../parsers/CodeHighlighter";
import { AppLocale, t } from "../../services/AppLanguage";
import { CopyText, failureMessage, ShowToast } from "../../services/Commands";
import { WorktreeFileContent, WorktreeFileList } from "../../services/FileQueries";
import {
  RefreshWorktreeGit,
  WorktreeGitBranchChanges,
  WorktreeGitDiff,
  WorktreeGitStatus,
} from "../../services/GitQueries";
import { passageOfLines } from "../comment/lib/passageText";
import { LinesComment } from "../comment/LinesComment";
import { SelectionComment } from "../comment/SelectionComment";
import { ChangeLabel, LineStats } from "../git/ChangeMark";
import { defineIcon } from "../icon/Icon";
import codeSvg from "@hiramake/design/icons/code.svg" with { type: "text" };
import folderSvg from "@hiramake/design/icons/folder.svg" with { type: "text" };
import { CenterState, LoadingState, ReadFailure } from "../kit/CenterState";
import { iconButtonClass } from "../kit/lib/styles";
import { withTip } from "../kit/Tip";
import { scrollToRow } from "../kit/VirtualRows";
import { FileImage } from "./FileImage";
import { FileLines } from "./FileLines";
import { FileMarkdown } from "./FileMarkdown";
import { type ChangedFile, changedFiles } from "./lib/fileChanges";
import { FilePanelEvents, FilePanelMessage, FilePanelModel, FileTarget } from "./lib/FilePanelModel";
import { type FilePreview, previewOf } from "./lib/filePreview";
import { KeepScroll } from "./lib/KeepScroll";
import { paneErrorClass, paneHeaderClass, paneNoticeClass } from "./lib/styles";
import { CopyPathButton, RefreshButton } from "./PaneActions";
import { PathLabel } from "./PathLabel";

const CodeIcon = defineIcon(codeSvg, { size: 14 });
const FolderIcon = defineIcon(folderSvg, { size: 14 });

/** What happened to the file since the branch left its base branch, as far as that is read. */
const changeOf = (
  file: string,
  {
    status,
    branchChanges,
  }: {
    readonly status: AsyncResult.AsyncResult<typeof WorktreeGitStatus.success.Type, unknown>;
    readonly branchChanges: AsyncResult.AsyncResult<typeof WorktreeGitBranchChanges.success.Type, unknown>;
  },
): ChangedFile | undefined =>
  changedFiles(
    AsyncResult.isSuccess(status) ? status.value : null,
    AsyncResult.isSuccess(branchChanges) ? branchChanges.value : null,
  ).files.get(file);

const FilePanelDef = Html.component({
  name: "FilePanel",
  props: Schema.Struct({
    /** The worktree's folder. */
    path: Schema.String,
    /** The file's path in it. */
    file: Schema.String,
    connected: Schema.Boolean,
    /** Whether the panel is on screen: it reads nothing while it is not. */
    active: Schema.Boolean,
    /** The tab whose composer gets the comments; null without one. */
    composer: Schema.NullOr(Schema.String),
    /** Where the file was last opened at; null for the file as a whole. */
    target: Schema.NullOr(FileTarget),
  }),
  model: FilePanelModel,
  message: FilePanelMessage,
  events: FilePanelEvents,
  reads: { lang: { provider: AppLocale, optional: true } },
  queries: {
    content: {
      query: WorktreeFileContent,
      args: ({ props }) => (props.connected && props.active ? { path: props.path, file: props.file } : undefined),
    },
    status: {
      query: WorktreeGitStatus,
      args: ({ props }) => (props.connected && props.active ? { path: props.path } : undefined),
    },
    branchChanges: {
      query: WorktreeGitBranchChanges,
      args: ({ props, queries }) =>
        AsyncResult.isSuccess(queries.status) && queries.status.value.baseBranch !== null
          ? { path: props.path }
          : undefined,
    },
    diff: {
      query: WorktreeGitDiff,
      dropPrevious: true,
      args: ({ props, queries }) => {
        const change = changeOf(props.file, queries);
        // All of a file that git doesn't know is new.
        if (change === undefined || change.binary || change.scope === "untracked") return undefined;
        return { path: props.path, file: change.path, origPath: change.origPath, scope: change.scope };
      },
    },
    /** For what a Markdown file names. */
    files: {
      query: WorktreeFileList,
      args: ({ props, model, queries }) =>
        !model.sourceShown &&
        AsyncResult.isSuccess(queries.content) &&
        previewOf(queries.content.value)?._tag === "Markdown"
          ? { path: props.path }
          : undefined,
    },
  },
});

/** What shows the lines of `target`: picked, in the middle, and as text also in a file that is drawn otherwise. */
const atTarget = ({ from, to }: FileTarget, before: FilePanelModel["scrollTo"]) => ({
  sourceShown: true,
  picked: { from, to },
  anchor: from,
  dragging: false,
  commenting: false,
  autoComment: false,
  place: { index: from - 1, offset: 0 },
  previewTop: null,
  scrollTo: scrollToRow(before, { index: from - 1 }, "center"),
});

/**
 * A file of the worktree in a tab of its own.
 *
 * ```
 * section panel
 * ├─ SelectionComment (while there is a composer)
 * ├─ FileHeader
 * ├─ div banner-error (copy failed)
 * └─ LoadingState | ReadFailure | loadedFile
 * ```
 */
export const FilePanelNoDeps = FilePanelDef.make({
  init: ($) => ({
    sourceShown: false,
    picked: null,
    anchor: null,
    dragging: false,
    commenting: false,
    autoComment: false,
    place: { index: 0, offset: 0 },
    scrollTo: null,
    previewTop: 0,
    copyError: null,
    ...($.props.target === null ? {} : atTarget($.props.target, null)),
  }),
  onPropsChange: ({ target, active }, previous) => {
    if (target !== null && target.count !== previous.target?.count) return FilePanelMessage.ReceivedTarget({ target });
    return previous.active && !active ? FilePanelMessage.LeftScreen() : undefined;
  },
  update: {
    ToggledSource: ($) =>
      $.evolve({
        sourceShown: (shown) => !shown,
        picked: null,
        anchor: null,
        dragging: false,
        commenting: false,
        autoComment: false,
        scrollTo: scrollToRow($.model.scrollTo, $.model.place, "start"),
      }),
    PickedLine: ($, { line, extend }) => {
      const { picked, anchor } = $.model;
      if (extend && picked !== null && anchor !== null) {
        return $.evolve({
          picked: { from: Math.min(anchor, line), to: Math.max(anchor, line) },
          dragging: false,
          commenting: false,
          autoComment: false,
        });
      }
      const isOnly = picked?.from === line && picked.to === line && !$.model.commenting;
      return $.evolve(
        isOnly
          ? { picked: null, anchor: null, dragging: false, commenting: false, autoComment: false }
          : { picked: { from: line, to: line }, anchor: line, dragging: false, commenting: false, autoComment: false },
      );
    },
    CommentedLine: ($, { line }) =>
      $.props.composer === null
        ? $.model
        : $.evolve({
            picked: { from: line, to: line },
            anchor: line,
            dragging: false,
            commenting: true,
            autoComment: true,
          }),
    DraggedLines: ($, { from, to }) =>
      $.evolve({
        picked: { from, to },
        anchor: from,
        dragging: true,
        commenting: false,
      }),
    FinishedLineDrag: ($, { from, to, comment }) => {
      const open = comment && $.props.composer !== null;
      return $.evolve({
        picked: { from, to },
        anchor: from,
        dragging: false,
        commenting: open,
        autoComment: open,
      });
    },
    CancelledLineDrag: ($) => $.evolve({ dragging: false }),
    OpenedLinesComment: ($) =>
      $.model.picked === null || $.props.composer === null
        ? $.model
        : $.evolve({ commenting: true, autoComment: false }),
    ClosedLinesComment: ($) =>
      $.model.autoComment
        ? $.evolve({ picked: null, anchor: null, commenting: false, autoComment: false })
        : $.evolve({ commenting: false }),
    ClearedLines: ($) =>
      $.evolve({ picked: null, anchor: null, dragging: false, commenting: false, autoComment: false }),
    // Text may be about to be selected, which can be commented on by itself. Keep picked lines while a form is open.
    PressedCode: ($) => ($.model.commenting ? $.model : $.evolve({ picked: null, anchor: null, dragging: false })),
    ScrolledLines: ($, { place }) =>
      $.evolve({
        place,
        previewTop: place.index === $.model.place.index ? $.model.previewTop : null,
      }),
    ScrolledPreview: ($, { top, line }) =>
      $.evolve({
        previewTop: top,
        place: { index: Math.max(0, line - 1), offset: 0 },
      }),
    ReceivedTarget: ($, { target }) => $.evolve(atTarget(target, $.model.scrollTo)),
    LeftScreen: ($) =>
      $.evolve({
        dragging: false,
        commenting: false,
        autoComment: false,
        scrollTo: scrollToRow($.model.scrollTo, $.model.place, "start"),
      }),
    ClickedRefresh: ($) => $.evolve({ copyError: null }).run(RefreshWorktreeGit.make({ path: $.props.path })),
    ClickedShowInList: ($) => $.emit(FilePanelEvents.ShownInList()),
    ClickedCopyPath: ($) =>
      $.evolve({ copyError: null }).run(
        CopyText.make({ text: $.props.file }).pipe(
          Command.match({
            onSuccess: ({ text }) => FilePanelMessage.SucceededCopyPath({ file: text }),
            onFailure: (err) => FilePanelMessage.FailedCopyPath({ message: err.message }),
          }),
        ),
      ),
    SucceededCopyPath: ($, { file }) =>
      $.run(ShowToast.make({ id: "copied-path", title: t()("app.copiedPath"), description: file })),
    FailedCopyPath: ($, { message }) => $.evolve({ copyError: message }),
    ClickedReference: ($, { file, lines }) => $.emit(FilePanelEvents.OpenedFile({ file, lines })),
    Commented: ($, comment) =>
      $.evolve({ picked: null, anchor: null, dragging: false, commenting: false, autoComment: false }).emit(
        FilePanelEvents.Commented(comment),
      ),
  },
  view: (h, model) => {
    const lang = h.reads.lang;
    const tr = t(lang);
    const { content } = h.queries;
    const { file, connected, composer } = h.props;
    const id = h.id("file");
    const canPreview = AsyncResult.isSuccess(content) && !content.value.binary && previewOf(content.value) !== null;
    return h.section
      .attrs({ id, "aria-label": file })
      .class("relative flex-1 min-h-0 flex flex-col overflow-hidden")
      .on("keydown", ({ key, composing }) =>
        !composing && key === "Escape" && model.picked !== null && !model.commenting
          ? FilePanelMessage.ClearedLines()
          : undefined,
      )
      .children(
        composer !== null &&
          SelectionComment(h, {
            key: "comment",
            props: { source: { _tag: "Area", id }, composer },
            onEmit: { Commented: (comment) => FilePanelMessage.Commented(comment) },
          }),
        FileHeader(h, {
          file,
          change: changeOf(file, h.queries),
          sourceShown: canPreview ? model.sourceShown : null,
          connected,
          refreshing: h.isRunning(RefreshWorktreeGit) || (AsyncResult.isSuccess(content) && content.waiting),
          language: lang,
        }),
        model.copyError !== null && h.div.attr("role", "alert").class(paneErrorClass).children(model.copyError),
        AsyncResult.match(content, {
          onInitial: () =>
            connected ? LoadingState(h, tr("files.loading")) : CenterState(h, { text: tr("common.waitingForServer") }),
          onFailure: ({ cause }) =>
            ReadFailure(h, {
              heading: tr("files.loadFailed"),
              text: failureMessage(cause),
              connected,
              onRetry: FilePanelMessage.ClickedRefresh(),
              language: lang,
            }),
          onSuccess: ({ value }) => loadedFile(h, model, value),
        }),
      );
  },
});

/** `header`: the file's path and what has changed in it, then what can be done with it. */
const FileHeader = (
  h: Html.H<FilePanelMessage>,
  options: {
    readonly file: string;
    readonly change: ChangedFile | undefined;
    /** Null where the file is never drawn as anything but its text. */
    readonly sourceShown: boolean | null;
    readonly connected: boolean;
    readonly refreshing: boolean;
    readonly language: Language | undefined;
  },
) => {
  const { file, change, sourceShown, language } = options;
  const showInList = t(language)("files.showInList");
  return h.header.class(paneHeaderClass).children(
    h.div
      .class("min-w-0 flex items-center gap-2")
      .children(
        PathLabel(h, file),
        change !== undefined && !change.binary && LineStats(h, change),
        change !== undefined && change.kind !== "modified" && ChangeLabel(h, change.kind, language),
      ),
    h.div.class("shrink-0 flex items-center gap-0.5").children(
      sourceShown !== null && SourceToggle(h, sourceShown, language),
      withTip(h, {
        key: "show-in-list",
        label: showInList,
        trigger: Button(h, { onPress: FilePanelMessage.ClickedShowInList() })
          .attr("aria-label", showInList)
          .class(iconButtonClass(), "shrink-0")
          .children(FolderIcon(h)),
      }),
      CopyPathButton(h, FilePanelMessage.ClickedCopyPath(), language),
      RefreshButton(h, {
        disabled: !options.connected || options.refreshing,
        refreshing: options.refreshing,
        onPress: FilePanelMessage.ClickedRefresh(),
        language,
      }),
    ),
  );
};

/** `button`: shows the text of a file that is drawn as more than that, and goes back. */
const SourceToggle = (h: Html.H<FilePanelMessage>, shown: boolean, language: Language | undefined) => {
  const label = t(language)("files.showSource");
  return withTip(h, {
    key: "source",
    label,
    trigger: Button(h, { onPress: FilePanelMessage.ToggledSource() })
      .attrs({ "aria-label": label, "aria-pressed": shown ? "true" : "false" })
      .class(iconButtonClass({ active: shown }), "shrink-0")
      .children(CodeIcon(h)),
  });
};

/**
 * ```
 * div notice (cut short)
 * CenterState (binary, empty) | FileImage | div scroller └─ FileMarkdown | FileLines
 * LinesComment (while lines are picked)
 * ```
 */
const loadedFile = FilePanelDef.fragment((h, model: FilePanelModel, content: FileContent) => {
  const tr = t(h.reads.lang);
  const preview = previewOf(content);
  if (preview !== null && (content.binary || !model.sourceShown)) {
    return [
      content.truncated && h.div.key("truncated").class(paneNoticeClass).children(tr("files.truncatedNotice")),
      drawnFile(h, model, preview),
    ];
  }
  if (content.binary) {
    return CenterState(h, { heading: tr("files.binaryHeading"), text: tr("files.binaryText") });
  }
  if (content.content === "") return CenterState(h, { text: tr("files.emptyFile") });
  const viewportId = h.id("lines");
  return [
    content.truncated && h.div.key("truncated").class(paneNoticeClass).children(tr("files.truncatedNotice")),
    FileLines(h, {
      key: "lines",
      props: {
        content,
        diff: AsyncResult.isSuccess(h.queries.diff) ? h.queries.diff.value : null,
        untracked: changeOf(h.props.file, h.queries)?.scope === "untracked",
        picked: model.picked,
        canComment: h.props.composer !== null,
        viewportId,
        scrollTo: model.scrollTo,
      },
      onEmit: {
        Picked: ({ line, extend }) => FilePanelMessage.PickedLine({ line, extend }),
        CommentedLine: ({ line }) => FilePanelMessage.CommentedLine({ line }),
        DraggedLines: ({ from, to }) => FilePanelMessage.DraggedLines({ from, to }),
        FinishedDrag: ({ from, to, comment }) => FilePanelMessage.FinishedLineDrag({ from, to, comment }),
        CancelledDrag: () => FilePanelMessage.CancelledLineDrag(),
        PressedCode: () => FilePanelMessage.PressedCode(),
        Scrolled: ({ place }) => FilePanelMessage.ScrolledLines({ place }),
      },
    }),
    linesComment(h, model, content, viewportId),
  ];
});

/** The file as what its text or its data stands for. */
const drawnFile = FilePanelDef.fragment((h, model: FilePanelModel, preview: FilePreview) => {
  const { path, file } = h.props;
  if (preview._tag === "Image") {
    return FileImage(h, { key: "image", props: { file, url: preview.url, size: preview.size } });
  }
  return h.div
    .key("markdown")
    .class("flex-1 min-h-0 overflow-auto")
    .onMount(
      KeepScroll({ top: model.previewTop, line: model.place.index + 1 }).pipe(
        Mount.map(({ top, line }) => FilePanelMessage.ScrolledPreview({ top, line })),
      ),
    )
    .children(
      FileMarkdown(h, {
        key: "markdown",
        props: {
          root: path,
          file,
          text: preview.text,
          files: AsyncResult.isSuccess(h.queries.files) ? h.queries.files.value : [],
        },
        onEmit: { OpenedFile: ({ file, lines }) => FilePanelMessage.ClickedReference({ file, lines }) },
      }),
    );
});

/** The button for a comment on the lines that are picked, as far as the file has them. */
const linesComment = FilePanelDef.fragment(
  (h, { picked, commenting, dragging }: FilePanelModel, { file, content }: FileContent, viewportId: string) => {
    const { composer } = h.props;
    if (picked === null || composer === null) return null;
    const lines = splitLines(content).slice(picked.from - 1, picked.to);
    if (lines.length === 0) return null;
    return LinesComment(h, {
      key: "lines-comment",
      props: {
        from: picked.from,
        to: picked.from + lines.length - 1,
        passage: passageOfLines(file, lines, picked.from),
        composer,
        viewportId,
        open: commenting,
        dragging,
      },
      onEmit: {
        Opened: () => FilePanelMessage.OpenedLinesComment(),
        Closed: () => FilePanelMessage.ClosedLinesComment(),
        Cleared: () => FilePanelMessage.ClearedLines(),
        Commented: (comment) => FilePanelMessage.Commented(comment),
      },
    });
  },
);
