import { Schema } from "effect";
import { UiSchema } from "effect/ui";
import { Html } from "effect/ui/html";
import { GitDiffScope } from "@hiramake/protocol";
import { buildTree, isFiltered, togglePath, type TreeRow, treeRows } from "../files/lib/fileTree";
import { treePaneClass } from "../files/lib/styles";
import { FileRow, FolderRow, TreeList } from "../files/TreeRows";
import { searchField } from "../kit/SearchField";
import { ChangeMark, LineStats } from "./ChangeMark";
import { type DiffFileEntry, DiffGroup, entryDisplayPath, filterEntries } from "./lib/diffEntries";

export const DiffFileListMessage = UiSchema.TaggedEnum({
  UpdatedFilter: { filter: Schema.String },
  /** `folder` is the group's name and the folder's path: each group has its own folders. */
  ToggledFolder: { folder: Schema.String },
  ClickedFile: { file: Schema.String, scope: GitDiffScope },
});
export type DiffFileListMessage = typeof DiffFileListMessage.Type;

export const DiffFileListEvents = UiSchema.TaggedEnum({
  SelectedFile: { file: Schema.String, scope: GitDiffScope },
});
export type DiffFileListEvents = typeof DiffFileListEvents.Type;

type H = Html.H<DiffFileListMessage>;

type Row =
  | { readonly _tag: "Heading"; readonly text: string }
  | {
      readonly _tag: "Tree";
      readonly group: DiffGroup["name"];
      readonly row: TreeRow<DiffFileEntry>;
    };

const folderKey = (group: string, path: string) => `${group}:${path}`;

const headingOf = (group: DiffGroup["name"], count: number): string =>
  group === "staged" ? `ステージ済み ${count} 件` : `${count} 件のファイルを変更`;

/** A group's heading and its tree, or nothing when it has no files. */
const groupRows = ({ name: group, entries }: DiffGroup, closed: ReadonlySet<string>): ReadonlyArray<Row> =>
  entries.length === 0
    ? []
    : [
        { _tag: "Heading", text: headingOf(group, entries.length) },
        ...treeRows(
          buildTree(entries, (entry) => entry.file),
          (path) => !closed.has(folderKey(group, path)),
        ).map((row): Row => ({ _tag: "Tree", group, row })),
      ];

/**
 * The changed files as a tree, staged ones apart. It is its own component so typing in the filter does
 * not re-render the diff body, and copy errors in GitDiffPanel do not re-render the list.
 *
 * ```
 * aside file-sidebar
 * ├─ label filter
 * └─ div rows  GroupHeading | FolderRow | ChangedFileRow
 * ```
 */
export const DiffFileList = Html.component({
  name: "DiffFileList",
  props: Schema.Struct({
    groups: Schema.Array(DiffGroup),
    selectedFile: Schema.NullOr(Schema.String),
    selectedScope: Schema.NullOr(GitDiffScope),
  }),
  model: Schema.Struct({
    filter: Schema.String,
    closedFolders: Schema.Array(Schema.String),
  }),
  message: DiffFileListMessage,
  events: DiffFileListEvents,
}).make({
  init: () => ({ filter: "", closedFolders: [] }),
  update: {
    UpdatedFilter: ($, { filter }) => $.evolve({ filter }),
    // A filter has all of them open.
    ToggledFolder: ($, { folder }) =>
      isFiltered($.model.filter) ? $.model : $.evolve({ closedFolders: (folders) => togglePath(folders, folder) }),
    ClickedFile: ($, { file, scope }) => $.emit(DiffFileListEvents.SelectedFile({ file, scope })),
  },
  view: (h, model) => {
    const { selectedFile, selectedScope } = h.props;
    // A filter shows every match, whatever was closed before.
    const closed = new Set(isFiltered(model.filter) ? [] : model.closedFolders);
    const rows = h.props.groups.flatMap(({ name, entries }) =>
      groupRows({ name, entries: filterEntries(entries, model.filter) }, closed),
    );
    return h.aside
      .attr("aria-label", "変更されたファイル")
      .class(treePaneClass)
      .children(
        h.div.class("shrink-0 p-2").children(
          searchField(h, {
            label: "変更ファイルを絞り込み",
            placeholder: "ファイルを検索",
            value: model.filter,
            onUpdate: (filter) => DiffFileListMessage.UpdatedFilter({ filter }),
          }),
        ),
        rows.length === 0
          ? h.p.class("my-1 mx-3 text-xs text-tx-2").children("一致するファイルがありません")
          : TreeList(h, {
              label: "変更されたファイル",
              count: rows.length,
              row: (index) => {
                const item = rows[index]!;
                if (item._tag === "Heading") return GroupHeading(h, item.text);
                const { group, row } = item;
                if (row._tag === "File") {
                  return ChangedFileRow(h, row, row.path === selectedFile && row.item.scope === selectedScope);
                }
                const folder = folderKey(group, row.path);
                return FolderRow(h, {
                  key: `folder:${folder}`,
                  row,
                  icon: false,
                  onPress: DiffFileListMessage.ToggledFolder({ folder }),
                });
              },
            }),
      );
  },
});

/** `div`: what the files under it are, and how many. */
const GroupHeading = (h: H, text: string) =>
  h.div.key(`heading:${text}`).class("flex items-center px-2 text-xs text-tx-2").children(text);

/** A changed file: its lines added and deleted (or that it is binary), and what happened to it. */
const ChangedFileRow = (h: H, row: Extract<TreeRow<DiffFileEntry>, { readonly _tag: "File" }>, selected: boolean) => {
  const entry = row.item;
  return FileRow(h, {
    key: entry.id,
    name: row.name,
    tip: entryDisplayPath(entry),
    depth: row.depth,
    underChevron: false,
    selected,
    trailing: [
      // A narrow tree keeps its room for the name; the pane's header has the numbers too.
      h.span
        .class("shrink-0 inline-flex @max-[220px]/tree:hidden")
        .children(entry.binary ? h.span.class("text-2xs text-tx-2").children("bin") : LineStats(h, entry)),
      ChangeMark(h, entry.kind),
    ],
    onPress: DiffFileListMessage.ClickedFile({ file: entry.file, scope: entry.scope }),
  });
};
