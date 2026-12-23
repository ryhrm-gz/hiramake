import type { Html } from "effect/ui/html";
import { FileIcon } from "../icon/FileIcon";
import { splitPath } from "./lib/fileTree";

/** The shown file's icon and path. A path too long for its place loses its start, so the name stays in view. */
export const PathLabel = <M>(h: Html.H<M>, path: string, title = path) => {
  const { name, directory } = splitPath(path);
  return h.span
    .attr("title", title)
    .class("min-w-0 flex items-center gap-1.75 text-xs")
    .children(
      h.span.class("shrink-0 inline-flex text-tx-2").children(FileIcon(h, name)),
      h.span
        .class("min-w-0 truncate [direction:rtl]")
        .children(
          h.bdi
            .attr("dir", "ltr")
            .children(directory !== "" && h.span.class("text-tx-2").children(`${directory}/`), name),
        ),
    );
};
