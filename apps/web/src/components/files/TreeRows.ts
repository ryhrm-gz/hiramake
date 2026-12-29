import type { View } from "effect/ui";
import type { Html } from "effect/ui/html";
import { Button } from "effect/ui/kit";
import folderSvg from "../icon/svg/folder.svg" with { type: "text" };
import chevronRightSvg from "../icon/svg/chevron-right.svg" with { type: "text" };
import { FileIcon } from "../icon/FileIcon";
import { defineIcon } from "../icon/Icon";
import { withTip } from "../kit/Tip";
import { type RowScrolling, virtualRows } from "../kit/VirtualRows";
import type { TreeRow } from "./lib/fileTree";
import { fileRowClass } from "./lib/styles";

const FolderIcon = defineIcon(folderSvg, { size: 14 });
const ChevronIcon = defineIcon(chevronRightSvg, { size: 14 });

const ROW_HEIGHT = 28;

/** Steps shorter than an icon, so names keep room in deep folders. */
const indent = (depth: number) => ({ "padding-left": `${8 + depth * 10}px` });

/** The scrolling column the rows of a tree are in. A new one, with another `key`, begins at its top. */
export const TreeList = <M>(
  h: Html.H<M>,
  options: {
    readonly key?: string;
    readonly label: string;
    readonly count: number;
    readonly row: (index: number) => Html.Element<M, never, Html.EventsOf<"div">, HTMLDivElement, "div">;
    readonly scrolling?: RowScrolling<M>;
  },
) =>
  virtualRows(h, {
    key: options.key ?? "tree",
    count: options.count,
    rowHeight: ROW_HEIGHT,
    viewport: h.div.class("flex-1 min-h-0 overflow-y-auto px-1.5 pb-2 outline-none"),
    list: h.div.attr("aria-label", options.label),
    row: options.row,
    scrolling: options.scrolling,
  });

/** A folder: its name after a chevron that turns down while it is open, and a folder icon if asked for. */
export const FolderRow = <M>(
  h: Html.H<M>,
  options: {
    readonly key: string;
    readonly row: Extract<TreeRow<unknown>, { readonly _tag: "Folder" }>;
    readonly icon: boolean;
    readonly onPress: M;
  },
) => {
  const { row } = options;
  return h.div
    .key(options.key)
    .class("flex")
    .children(
      Button(h, { onPress: options.onPress })
        .attr("aria-expanded", row.open ? "true" : "false")
        .class(fileRowClass, "text-tx-2 hover:bg-bg-2 hover:text-tx")
        .style(indent(row.depth))
        .children(
          ChevronIcon(h).class(
            "text-tx-3 transition-[rotate] duration-250 ease-smooth-out motion-reduce:transition-none",
            row.open && "rotate-90",
          ),
          options.icon && FolderIcon(h),
          h.span.class("min-w-0 truncate").children(row.label),
        ),
    );
};

/** A file: its icon and name, then `trailing`. The tooltip says its whole path. */
export const FileRow = <M>(
  h: Html.H<M>,
  options: {
    readonly key: string;
    readonly name: string;
    readonly tip: string;
    readonly depth: number;
    /** Leaves the room of a chevron before the icon, where folders have an icon too. */
    readonly underChevron: boolean;
    readonly selected: boolean;
    readonly trailing?: View.Input<M>;
    readonly onPress: M;
  },
) =>
  h.div
    .key(options.key)
    .class("flex")
    .children(
      withTip(h, {
        key: options.key,
        label: options.tip,
        side: "left",
        trigger: Button(h, { onPress: options.onPress })
          .attr("aria-current", options.selected ? "true" : undefined)
          .class(fileRowClass, options.selected ? "bg-ui text-tx" : "text-tx hover:bg-bg-2")
          .style(indent(options.depth))
          .children(
            options.underChevron && h.span.class("shrink-0 w-3.5"),
            h.span.class("shrink-0 inline-flex text-tx-2").children(FileIcon(h, options.name)),
            h.span.class("flex-1 min-w-0 truncate").children(options.name),
            options.trailing,
          ),
      }),
    );
