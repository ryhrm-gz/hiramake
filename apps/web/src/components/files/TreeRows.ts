import type { Html } from "effect/ui/html";
import { type RowScrolling, virtualRows } from "../kit/VirtualRows";

const ROW_HEIGHT = 28;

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
