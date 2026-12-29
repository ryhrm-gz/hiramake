import { Schema } from "effect";
import type { Html } from "effect/ui/html";
import { VirtualList, type VirtualListAlign, VirtualListScrollTarget, type VirtualListScrollTo } from "effect/ui/kit";

/** Where a list is scrolled to: its first row in view, and how far that one is out of view. */
export const RowPlace = Schema.Struct({ index: Schema.Finite, offset: Schema.Finite });
export type RowPlace = typeof RowPlace.Type;

/** A request that a list has not had yet, also for the place of the one `before`. */
export const scrollToRow = (
  before: VirtualListScrollTo | null,
  { index, offset }: { readonly index: number; readonly offset?: number },
  align: VirtualListAlign,
): VirtualListScrollTo => ({
  target: VirtualListScrollTarget.Index({ index, ...(offset === undefined ? {} : { offset }) }),
  align,
  id: typeof before?.id === "number" ? before.id + 1 : 1,
});

/** How a list goes to a place, and tells where it is. */
export interface RowScrolling<M> {
  /** The list goes there when it is drawn, and whenever this is another. Only the user scrolls it from then on. */
  readonly to: VirtualListScrollTo | null;
  /** The list has come to rest. */
  readonly onRest: (place: RowPlace) => M;
}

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
    readonly scrolling?: RowScrolling<M> | undefined;
  },
) =>
  VirtualList(h, {
    key: options.key,
    props: {
      count: options.count,
      itemSize: options.rowHeight,
      measure: false,
      overscan: 12,
      initialCount: 60,
      ...(options.scrolling?.to != null ? { scrollTo: options.scrolling.to } : {}),
    },
    onEmit: {
      Scrolled: ({ first, firstOffset, scrolling }) =>
        scrolling ? undefined : options.scrolling?.onRest({ index: first, offset: firstOffset }),
    },
    view: (rows) =>
      rows
        .viewport(options.viewport)
        .children(
          rows
            .list(options.list)
            .children(rows.items.map((index) => rows.item({ element: options.row(index), index }))),
        ),
  });
