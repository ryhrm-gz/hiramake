import { type Cause, Schema } from "effect";
import { AsyncResult } from "effect/reactivity";
import { Html } from "effect/ui/html";
import { Button } from "effect/ui/kit";
import { type Language } from "@hiramake/i18n";
import type { FileEntry, FileList } from "@hiramake/protocol";
import { AppLocale, t } from "../../services/AppLanguage";
import { type CommandError, failureMessage } from "../../services/Commands";
import { WorktreeFileList, WorktreeFolder } from "../../services/FileQueries";
import { RefreshWorktreeGit, WorktreeGitBranchChanges, WorktreeGitStatus } from "../../services/GitQueries";
import { CenterState, LoadingState, ReadFailure } from "../kit/CenterState";
import { focusRingClass } from "../kit/lib/styles";
import { searchField } from "../kit/SearchField";
import { scrollToRow } from "../kit/VirtualRows";
import { FileItem, FolderItem } from "./FileListRows";
import { changedFiles } from "./lib/fileChanges";
import { cursorIndex, type FilesRow, filesRows, isOutside, outsideRows, shownFolder } from "./lib/filesRows";
import { FilesLocation, FilesPanelEvents, FilesPanelMessage, FilesPanelModel, ListKey } from "./lib/FilesPanelModel";
import { isFiltered } from "./lib/fileTree";
import { paneHeaderClass } from "./lib/styles";
import { RefreshButton } from "./PaneActions";
import { TreeList } from "./TreeRows";

const FilesPanelDef = Html.component({
  name: "FilesPanel",
  props: Schema.Struct({
    path: Schema.String,
    /** What the worktree's own folder is called: the name of its repository. */
    name: Schema.String,
    location: FilesLocation,
    connected: Schema.Boolean,
    /** Whether the panel is on screen: it reads no files while it is not. */
    active: Schema.Boolean,
  }),
  model: FilesPanelModel,
  message: FilesPanelMessage,
  events: FilesPanelEvents,
  reads: { lang: { provider: AppLocale, optional: true } },
  queries: {
    files: {
      query: WorktreeFileList,
      args: ({ props }) => (props.connected && props.active ? { path: props.path } : undefined),
    },
    /** What is in the folder that is shown, where git leaves that out. */
    entries: {
      query: WorktreeFolder,
      dropPrevious: true,
      args: ({ props, queries }) =>
        AsyncResult.isSuccess(queries.files) && isOutside(queries.files.value, props.location.folder)
          ? { path: props.path, folder: props.location.folder }
          : undefined,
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
  },
});

const listTop = { index: 0, offset: 0 };

/** What the list shows, or why there is none yet. */
const rowsOf = (
  {
    files,
    entries,
  }: {
    readonly files: AsyncResult.AsyncResult<FileList, CommandError>;
    readonly entries: AsyncResult.AsyncResult<ReadonlyArray<FileEntry>, CommandError>;
  },
  folder: string,
  { filter }: Pick<FilesPanelModel, "filter">,
): AsyncResult.AsyncResult<ReadonlyArray<FilesRow>, CommandError> =>
  AsyncResult.isSuccess(files) && !isFiltered(filter) && isOutside(files.value, folder)
    ? AsyncResult.map(entries, (entries) => outsideRows(entries, folder))
    : AsyncResult.map(files, (files) => filesRows(files, folder, filter));

/** What a press on the row does, or Enter. */
const openRow = (row: FilesRow) =>
  row._tag === "Folder"
    ? FilesPanelEvents.EnteredFolder({ folder: row.path })
    : FilesPanelEvents.OpenedFile({ file: row.path });

/**
 * The worktree's files, a folder at a time, and a search through all of them. The one that is picked opens in a tab of
 * its own (`FilePanel`), so the list stays where it is.
 *
 * ```
 * section panel
 * ├─ FilesHeader
 * └─ LoadingState | ReadFailure | fileList
 * ```
 */
export const FilesPanelNoDeps = FilesPanelDef.make({
  init: ($) => ({ filter: "", cursor: $.props.location.at, place: listTop, scrollTo: null }),
  onPropsChange: (props, previous) => {
    if (props.location.count !== previous.location.count) return FilesPanelMessage.Moved({ at: props.location.at });
    return previous.active && !props.active ? FilesPanelMessage.LeftScreen() : undefined;
  },
  update: {
    UpdatedFilter: ($, { filter }) => $.evolve({ filter, cursor: null, place: listTop, scrollTo: null }),
    PressedKey: ($, { key }) => {
      const { cursor, filter, scrollTo } = $.model;
      if (key === "Escape") return $.evolve({ filter: "", cursor: null, place: listTop, scrollTo: null });
      const rows = AsyncResult.getOrElse(rowsOf($.queries, $.props.location.folder, $.model), () => []);
      const at = cursorIndex(rows, cursor, filter);
      if (key === "Enter") return rows[at] === undefined ? $.model : $.emit(openRow(rows[at]));
      const index = Math.min(Math.max(at + (key === "ArrowDown" ? 1 : -1), 0), rows.length - 1);
      const row = rows[index];
      return row === undefined
        ? $.model
        : $.evolve({ cursor: row.path, scrollTo: scrollToRow(scrollTo, { index }, "nearest") });
    },
    ClickedFolder: ($, { folder }) => $.emit(FilesPanelEvents.EnteredFolder({ folder })),
    ClickedFile: ($, { file }) => $.evolve({ cursor: file }).emit(FilesPanelEvents.OpenedFile({ file })),
    ClickedRefresh: ($) => $.run(RefreshWorktreeGit.make({ path: $.props.path })),
    ScrolledList: ($, { place }) => $.evolve({ place }),
    Moved: ($, { at }) => $.evolve({ filter: "", cursor: at, place: listTop, scrollTo: null }),
    LeftScreen: ($) => $.evolve({ scrollTo: scrollToRow($.model.scrollTo, $.model.place, "start") }),
  },
  view: (h, model) => {
    const lang = h.reads.lang;
    const tr = t(lang);
    const { files, entries } = h.queries;
    const { connected, name, location } = h.props;
    return h.section
      .attr("aria-label", tr("common.toolFiles"))
      .class("flex-1 min-h-0 flex flex-col overflow-hidden")
      .children(
        FilesHeader(h, {
          name,
          folder: AsyncResult.isSuccess(files) ? shownFolder(files.value, location.folder) : location.folder,
          connected,
          refreshing:
            h.isRunning(RefreshWorktreeGit) ||
            (AsyncResult.isSuccess(files) && files.waiting) ||
            (AsyncResult.isSuccess(entries) && entries.waiting),
          language: lang,
        }),
        AsyncResult.match(files, {
          onInitial: () =>
            connected ? LoadingState(h, tr("files.loading")) : CenterState(h, { text: tr("common.waitingForServer") }),
          onFailure: ({ cause }) => ListFailure(h, { cause, connected, language: lang }),
          onSuccess: () => fileList(h, model),
        }),
      );
  },
});

/** The files, or what is in a folder, could not be read. */
const ListFailure = (
  h: Html.H<FilesPanelMessage>,
  {
    cause,
    connected,
    language,
  }: {
    readonly cause: Cause.Cause<CommandError>;
    readonly connected: boolean;
    readonly language: Language | undefined;
  },
) =>
  ReadFailure(h, {
    heading: t(language)("files.loadFailed"),
    text: failureMessage(cause),
    connected,
    onRetry: FilesPanelMessage.ClickedRefresh(),
    language,
  });

/** `header`: the way to the folder that is shown, and the button that reads the files again. */
const FilesHeader = (
  h: Html.H<FilesPanelMessage>,
  options: {
    readonly name: string;
    readonly folder: string;
    readonly connected: boolean;
    readonly refreshing: boolean;
    readonly language: Language | undefined;
  },
) =>
  h.header.class(paneHeaderClass).children(
    Breadcrumbs(h, options),
    RefreshButton(h, {
      disabled: !options.connected || options.refreshing,
      refreshing: options.refreshing,
      onPress: FilesPanelMessage.ClickedRefresh(),
      language: options.language,
    }),
  );

/** `nav`: a button for each folder down to the one that is shown. Without room for all, the last keeps its name. */
const Breadcrumbs = (
  h: Html.H<FilesPanelMessage>,
  {
    name,
    folder,
    language,
  }: { readonly name: string; readonly folder: string; readonly language: Language | undefined },
) => {
  const names = folder === "" ? [] : folder.split("/");
  const crumbs = [
    { name, path: "" },
    ...names.map((name, index) => ({ name, path: names.slice(0, index + 1).join("/") })),
  ];
  return h.nav
    .attr("aria-label", t(language)("files.locationLabel"))
    .class("flex-1 min-w-0 flex items-center -ml-1.5 text-xs text-tx-2")
    .children(
      crumbs.flatMap(({ name, path }, index) => {
        const isShown = index === crumbs.length - 1;
        return [
          index > 0 &&
            h.span.key(`slash:${path}`).attr("aria-hidden", "true").class("shrink-0 text-tx-3").children("/"),
          Button(h, { onPress: FilesPanelMessage.ClickedFolder({ folder: path }) })
            .key(`crumb:${path}`)
            .attr("aria-current", isShown ? "location" : undefined)
            .class(
              "px-1.5 py-0.75 rounded-lg truncate cursor-pointer hover:bg-ui hover:text-tx",
              isShown ? "shrink-0 max-w-[60%] text-tx" : "min-w-6",
              focusRingClass,
            )
            .children(name),
        ];
      }),
    );
};

const isListKey = Schema.is(ListKey);

/**
 * ```
 * div search
 * LoadingState | ListFailure | listedRows
 * ```
 */
const fileList = FilesPanelDef.fragment((h, model: FilesPanelModel) => {
  const lang = h.reads.lang;
  const tr = t(lang);
  return [
    h.div
      .key("search")
      .class("shrink-0 p-2")
      .children(
        searchField(h, {
          label: tr("files.searchLabel"),
          placeholder: tr("files.searchLabel"),
          value: model.filter,
          onUpdate: (filter) => FilesPanelMessage.UpdatedFilter({ filter }),
          onKey: (key) => (isListKey(key) ? FilesPanelMessage.PressedKey({ key }) : undefined),
        }),
      ),
    AsyncResult.match(rowsOf(h.queries, h.props.location.folder, model), {
      onInitial: () => LoadingState(h, tr("files.loading")).key("loading"),
      onFailure: ({ cause }) => ListFailure(h, { cause, connected: h.props.connected, language: lang }).key("failed"),
      onSuccess: ({ value }) => listedRows(h, model, value),
    }),
  ];
});

/**
 * ```
 * TreeList | p (nothing in it)
 * └─ FolderItem | FileItem
 * ```
 */
const listedRows = FilesPanelDef.fragment((h, model: FilesPanelModel, rows: ReadonlyArray<FilesRow>) => {
  const lang = h.reads.lang;
  const tr = t(lang);
  const { status, branchChanges } = h.queries;
  const { folder } = h.props.location;
  const { filter, cursor, scrollTo } = model;
  const current = cursorIndex(rows, cursor, filter);
  const changes = changedFiles(
    AsyncResult.isSuccess(status) ? status.value : null,
    AsyncResult.isSuccess(branchChanges) ? branchChanges.value : null,
  );
  return rows.length === 0
    ? h.p
        .key("empty")
        .class("my-1 mx-3 text-xs text-tx-2")
        .children(isFiltered(filter) ? tr("files.noMatchingFiles") : tr("files.noFiles"))
    : TreeList(h, {
        key: isFiltered(filter) ? `found:${filter}` : `folder:${folder}`,
        label: tr("common.toolFiles"),
        count: rows.length,
        scrolling: {
          // Where the user came from is in view at first.
          to: scrollTo ?? (current < 0 ? null : scrollToRow(null, { index: current }, "nearest")),
          onRest: (place) => FilesPanelMessage.ScrolledList({ place }),
        },
        row: (index) => {
          const row = rows[index]!;
          const options = { current: index === current, language: lang };
          return row._tag === "Folder"
            ? FolderItem(h, row, {
                ...options,
                changed: changes.folders.has(row.path),
                onPress: FilesPanelMessage.ClickedFolder({ folder: row.path }),
              })
            : FileItem(h, row, {
                ...options,
                change: changes.files.get(row.path),
                onPress: FilesPanelMessage.ClickedFile({ file: row.path }),
              });
        },
      });
});
