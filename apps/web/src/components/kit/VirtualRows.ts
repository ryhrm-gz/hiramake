import type { Html } from "effect/ui/html";
import { VirtualList } from "effect/ui/kit";

/**
 * A scrolling column of rows that all have the same height, of which only those in view are drawn, so
 * a file of thousands of lines scrolls as smoothly as a short one. `row` draws a keyed element for an
 * index, and `viewport` and `list` are the elements around them. Start a new list from its top by
 * giving it another `key`.
 */
export const virtualRows = <M>(
  h: Html.H<M>,
  options: {
    readonly key: string;
    readonly count: number;
    readonly rowHeight: number;
    readonly viewport: Html.Element<M, never, Html.EventsOf<"div">, HTMLDivElement, "div">;
    readonly list: Html.Element<M, never, Html.EventsOf<"div">, HTMLDivElement, "div">;
    readonly row: (index: number) => Html.Element<M, never, Html.EventsOf<"div">, HTMLDivElement, "div">;
  },
) =>
  VirtualList(h, {
    key: options.key,
    props: { count: options.count, itemSize: options.rowHeight, measure: false, overscan: 12, initialCount: 60 },
    view: (rows) =>
      rows
        .viewport(options.viewport)
        .children(
          rows
            .list(options.list)
            .children(rows.items.map((index) => rows.item({ element: options.row(index), index }))),
        ),
  });
