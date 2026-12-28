import { Schema } from "effect";
import { UiSchema } from "effect/ui";
import { Html } from "effect/ui/html";
import { AppLocale, t } from "../../services/AppLanguage";
import { searchField } from "../kit/SearchField";
import { buildTree, isFiltered, togglePath, treeRows } from "./lib/fileTree";
import { treePaneClass } from "./lib/styles";
import { FileRow, FolderRow, TreeList } from "./TreeRows";

export const FileTreeMessage = UiSchema.TaggedEnum({
  UpdatedFilter: { filter: Schema.String },
  ToggledFolder: { path: Schema.String },
  ClickedFile: { file: Schema.String },
});
export type FileTreeMessage = typeof FileTreeMessage.Type;

export const FileTreeEvents = UiSchema.TaggedEnum({
  SelectedFile: { file: Schema.String },
});

const treeOf = (files: ReadonlyArray<string>) => buildTree(files, (file) => file);

// Opening a folder draws again, but the files are still the same list.
const trees = new WeakMap<ReadonlyArray<string>, ReturnType<typeof treeOf>>();
const cachedTreeOf = (files: ReadonlyArray<string>) => {
  let tree = trees.get(files);
  if (tree === undefined) trees.set(files, (tree = treeOf(files)));
  return tree;
};

/**
 * The worktree's files as folders that open and close. A filter shows every match, with its folders open.
 *
 * ```
 * aside file-tree
 * ├─ label filter
 * └─ div rows  FolderRow | FileRow
 * ```
 */
export const FileTree = Html.component({
  name: "FileTree",
  props: Schema.Struct({
    files: Schema.Array(Schema.String),
    selected: Schema.NullOr(Schema.String),
  }),
  model: Schema.Struct({
    filter: Schema.String,
    openFolders: Schema.Array(Schema.String),
  }),
  message: FileTreeMessage,
  events: FileTreeEvents,
  reads: { lang: { provider: AppLocale, optional: true } },
}).make({
  init: () => ({ filter: "", openFolders: [] }),
  update: {
    UpdatedFilter: ($, { filter }) => $.evolve({ filter }),
    // A filter has all of them open.
    ToggledFolder: ($, { path }) =>
      isFiltered($.model.filter) ? $.model : $.evolve({ openFolders: (paths) => togglePath(paths, path) }),
    ClickedFile: ($, { file }) => $.emit(FileTreeEvents.SelectedFile({ file })),
  },
  view: (h, model) => {
    const tr = t(h.reads.lang);
    const { files, selected } = h.props;
    const query = model.filter.trim().toLowerCase();
    const open = new Set(model.openFolders);
    const rows =
      query === ""
        ? treeRows(cachedTreeOf(files), (path) => open.has(path))
        : treeRows(treeOf(files.filter((file) => file.toLowerCase().includes(query))), () => true);
    return h.aside
      .attr("aria-label", tr("files.treeLabel"))
      .class(treePaneClass)
      .children(
        h.div.class("shrink-0 p-2").children(
          searchField(h, {
            label: tr("files.filterLabel"),
            placeholder: tr("files.filterPlaceholder"),
            value: model.filter,
            onUpdate: (filter) => FileTreeMessage.UpdatedFilter({ filter }),
          }),
        ),
        rows.length === 0
          ? h.p
              .class("my-1 mx-3 text-xs text-tx-2")
              .children(query === "" ? tr("files.noFiles") : tr("diff.noMatchingFiles"))
          : TreeList(h, {
              label: tr("common.toolFiles"),
              count: rows.length,
              row: (index) => {
                const row = rows[index]!;
                return row._tag === "Folder"
                  ? FolderRow(h, {
                      key: `folder:${row.path}`,
                      row,
                      icon: true,
                      onPress: FileTreeMessage.ToggledFolder({ path: row.path }),
                    })
                  : FileRow(h, {
                      key: `file:${row.path}`,
                      name: row.name,
                      tip: row.path,
                      depth: row.depth,
                      underChevron: true,
                      selected: row.path === selected,
                      onPress: FileTreeMessage.ClickedFile({ file: row.path }),
                    });
              },
            }),
      );
  },
});
