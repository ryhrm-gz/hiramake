import { Schema } from "effect";
import { AsyncResult } from "effect/reactivity";
import { Command, Component } from "effect/ui";
import { Html } from "effect/ui/html";
import { type Language } from "@hiramake/i18n";
import { AppLocale, t } from "../../services/AppLanguage";
import { CopyText, failureMessage, ShowToast } from "../../services/Commands";
import { WorktreeFileContent, WorktreeFileList } from "../../services/FileQueries";
import { RefreshWorktreeGit } from "../../services/GitQueries";
import { CenterState, LoadingState, ReadFailure } from "../kit/CenterState";
import { FileTree } from "./FileTree";
import { FileView } from "./FileView";
import { FilesPanelMessage, FilesPanelModel } from "./lib/FilesPanelModel";
import { paneErrorClass, paneHeaderClass } from "./lib/styles";
import { CopyPathButton, RefreshButton, TreeToggle } from "./PaneActions";
import { PathLabel } from "./PathLabel";

const FilesPanelDef = Html.component({
  name: "FilesPanel",
  props: Schema.Struct({
    path: Schema.String,
    connected: Schema.Boolean,
    /** Whether the panel is on screen: it reads nothing while it is not. */
    active: Schema.Boolean,
  }),
  model: FilesPanelModel,
  message: FilesPanelMessage,
  reads: { lang: { provider: AppLocale, optional: true } },
  queries: {
    files: {
      query: WorktreeFileList,
      args: ({ props }) => (props.connected && props.active ? { path: props.path } : undefined),
    },
    content: {
      query: WorktreeFileContent,
      dropPrevious: true,
      args: ({ props, model }) =>
        props.connected && props.active && model.selected !== null
          ? { path: props.path, file: model.selected }
          : undefined,
    },
  },
  children: ($) => ({
    // Bound even while the files are not read, so its filter and open folders survive tab and worktree switches.
    tree: Component.child<typeof FileTree, FilesPanelMessage>(FileTree, {
      key: "file-tree",
      props: {
        files: AsyncResult.isSuccess($.queries.files) ? $.queries.files.value : [],
        selected: $.model.selected,
      },
      onEmit: { SelectedFile: ({ file }) => FilesPanelMessage.SelectedFile({ file }) },
    }),
  }),
});

/**
 * The worktree's files: a tree, and the content of the one picked in it.
 *
 * ```
 * section panel
 * ├─ FilesHeader
 * ├─ div copy error
 * └─ LoadingState | ReadFailure | browser
 * ```
 */
export const FilesPanelNoDeps = FilesPanelDef.make({
  init: () => ({ selected: null, treeOpen: true, copyError: null }),
  update: {
    SelectedFile: ($, { file }) => $.evolve({ selected: file, copyError: null }),
    ToggledTree: ($) => $.evolve({ treeOpen: (open) => !open }),
    ClickedRefresh: ($) => $.run(RefreshWorktreeGit.make({ path: $.props.path })),
    ClickedCopyPath: ($, { file }) =>
      $.evolve({ copyError: null }).run(
        CopyText.make({ text: file }).pipe(
          Command.match({
            onSuccess: ({ text }) => FilesPanelMessage.SucceededCopyPath({ file: text }),
            onFailure: (err) => FilesPanelMessage.FailedCopyPath({ message: err.message }),
          }),
        ),
      ),
    SucceededCopyPath: ($, { file }) =>
      $.run(ShowToast.make({ id: "copied-path", title: t()("app.copiedPath"), description: file })),
    FailedCopyPath: ($, { message }) => $.evolve({ copyError: message }),
  },
  view: (h, model) => {
    const lang = h.reads.lang;
    const tr = t(lang);
    const { files } = h.queries;
    return h.section
      .attr("aria-label", tr("common.toolFiles"))
      .class("flex-1 min-h-0 flex flex-col overflow-hidden")
      .children(
        FilesHeader(h, {
          model,
          connected: h.props.connected,
          refreshing: h.isRunning(RefreshWorktreeGit) || (AsyncResult.isSuccess(files) && files.waiting),
          language: lang,
        }),
        model.copyError !== null && h.div.attr("role", "alert").class(paneErrorClass).children(model.copyError),
        AsyncResult.match(files, {
          onInitial: () =>
            h.props.connected
              ? LoadingState(h, tr("files.loading"))
              : CenterState(h, { text: tr("common.waitingForServer") }),
          onFailure: ({ cause }) =>
            ReadFailure(h, {
              heading: tr("files.loadFailed"),
              text: failureMessage(cause),
              connected: h.props.connected,
              onRetry: FilesPanelMessage.ClickedRefresh(),
              language: lang,
            }),
          onSuccess: () => browser(h, model),
        }),
      );
  },
});

/** `header`: the picked file's path, and the panel's actions. */
const FilesHeader = (
  h: Html.H<FilesPanelMessage>,
  options: {
    readonly model: FilesPanelModel;
    readonly connected: boolean;
    readonly refreshing: boolean;
    readonly language: Language | undefined;
  },
) => {
  const { selected, treeOpen } = options.model;
  const { language } = options;
  return h.header.class(paneHeaderClass).children(
    selected === null
      ? h.span.class("min-w-0 truncate text-xs text-tx-2").children(t(language)("files.noneSelected"))
      : PathLabel(h, selected),
    h.div.class("shrink-0 flex items-center gap-0.5").children(
      selected !== null && CopyPathButton(h, FilesPanelMessage.ClickedCopyPath({ file: selected }), language),
      RefreshButton(h, {
        disabled: !options.connected || options.refreshing,
        refreshing: options.refreshing,
        onPress: FilesPanelMessage.ClickedRefresh(),
        language,
      }),
      TreeToggle(h, { open: treeOpen, onPress: FilesPanelMessage.ToggledTree(), language }),
    ),
  );
};

/**
 * ```
 * div split
 * ├─ div content  FileView | CenterState (none picked)
 * └─ h.children.tree()
 * ```
 */
const browser = FilesPanelDef.fragment((h, model: FilesPanelModel) => {
  const lang = h.reads.lang;
  return h.div
    .class("flex-1 min-h-0 flex overflow-hidden")
    .children(
      h.div
        .class("flex-1 min-w-0 flex flex-col overflow-hidden")
        .children(
          model.selected === null
            ? CenterState(h, { text: t(lang)("files.selectPrompt") })
            : FileView(h, h.queries.content, lang),
        ),
      model.treeOpen && h.children.tree(),
    );
});
