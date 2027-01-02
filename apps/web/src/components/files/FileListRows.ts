import type { Html } from "effect/ui/html";
import { Button } from "effect/ui/kit";
import { type Language } from "@hiramake/i18n";
import { t } from "../../services/AppLanguage";
import { ChangeMark, LineStats } from "../git/ChangeMark";
import { FileIcon } from "../icon/FileIcon";
import { defineIcon } from "../icon/Icon";
import chevronRightSvg from "@hiramake/design/icons/chevron-right.svg" with { type: "text" };
import folderSvg from "@hiramake/design/icons/folder.svg" with { type: "text" };
import { withTip } from "../kit/Tip";
import type { ChangedFile } from "./lib/fileChanges";
import type { FilesRow } from "./lib/filesRows";
import { splitPath } from "./lib/fileTree";
import { fileRowClass } from "./lib/styles";

const FolderIcon = defineIcon(folderSvg, { size: 14 });
const ChevronIcon = defineIcon(chevronRightSvg, { size: 14 });

interface RowOptions<M> {
  /** The arrow keys are at it. */
  readonly current: boolean;
  readonly onPress: M;
  readonly language?: Language | undefined;
}

/** What git leaves out is fainter. */
const RowButton = <M>(h: Html.H<M>, { outside }: FilesRow, { current, onPress }: RowOptions<M>) =>
  Button(h, { onPress })
    .attr("aria-current", current ? "true" : undefined)
    .class(fileRowClass, "pl-2", outside ? "text-tx-2" : "text-tx", current ? "bg-ui" : "hover:bg-bg-2");

/** `div`: a folder to go into, with a dot where a file in it has changed. */
export const FolderItem = <M>(
  h: Html.H<M>,
  row: Extract<FilesRow, { readonly _tag: "Folder" }>,
  options: RowOptions<M> & { readonly changed: boolean },
) =>
  h.div
    .key(`folder:${row.path}`)
    .class("flex")
    .children(
      RowButton(h, row, options).children(
        h.span.class("shrink-0 inline-flex text-tx-2").children(FolderIcon(h)),
        h.span.class("flex-1 min-w-0 truncate").children(row.label),
        options.changed &&
          h.span
            .class("shrink-0 size-1.25 mx-1 rounded-full bg-ye")
            .children(h.span.class("sr-only").children(t(options.language)("files.changedInside"))),
        ChevronIcon(h).class("shrink-0 text-tx-3"),
      ),
    );

/** `div`: a file to open, and what has changed in it. One that was searched for has its folder after its name. */
export const FileItem = <M>(
  h: Html.H<M>,
  row: Extract<FilesRow, { readonly _tag: "File" }>,
  options: RowOptions<M> & { readonly change: ChangedFile | undefined },
) => {
  const { path, hits } = row;
  const { change, language } = options;
  const { name, directory } = splitPath(path);
  const trailing = change !== undefined && [
    !change.binary && LineStats(h, change),
    h.span.class("shrink-0 inline-flex").children(ChangeMark(h, change.kind, language)),
  ];
  const icon = h.span.class("shrink-0 inline-flex text-tx-2").children(FileIcon(h, name));
  const button = RowButton(h, row, options);
  return h.div
    .key(`file:${path}`)
    .class("flex")
    .children(
      hits === null
        ? button.children(icon, h.span.class("flex-1 min-w-0 truncate").children(name), trailing)
        : withTip(h, {
            key: path,
            label: path,
            side: "left",
            trigger: button.children(
              icon,
              h.span.class("min-w-0 truncate").children(...marked(h, name, path.length - name.length, hits)),
              h.span.class("flex-1 min-w-0 truncate text-2xs text-tx-2").children(...marked(h, directory, 0, hits)),
              trailing,
            ),
          }),
    );
};

/** `text`, which begins at `start` of the path, with the characters at the `hits` in it set apart. */
const marked = <M>(h: Html.H<M>, text: string, start: number, hits: ReadonlyArray<number>) => {
  const found = new Set(hits);
  const parts: Array<{ readonly isHit: boolean; text: string }> = [];
  for (const [index, char] of text.split("").entries()) {
    const isHit = found.has(start + index);
    const last = parts.at(-1);
    if (last?.isHit === isHit) last.text += char;
    else parts.push({ isHit, text: char });
  }
  return parts.map(({ isHit, text }) => (isHit ? h.b.class("font-semibold text-tx").children(text) : text));
};
