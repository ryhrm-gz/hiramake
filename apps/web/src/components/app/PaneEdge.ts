import { Schema } from "effect";
import { Mount, UiSchema } from "effect/ui";
import { Html } from "effect/ui/html";
import { AppLocale, t } from "../../services/AppLanguage";
import { DragPaneEdge, EDGE_FROM, EDGE_TO, PaneEdgeDrag } from "./lib/DragPaneEdge";

export const PaneEdgeEvents = UiSchema.TaggedEnum({
  /** The part before the edge is to take `share` of the room that it and the one after it have. */
  Resized: { share: Schema.Finite },
  /** The edge was let go. */
  FinishedResizing: {},
});

const PaneEdgeMessage = UiSchema.TaggedEnum({ Dragged: { drag: PaneEdgeDrag } });

/** Where something is among the panes, as CSS. */
const share = (value: number): string => `${value * 100}%`;

/**
 * The drag handle on the edge between two panes that are side by side (`row`) or one above the other, by which the
 * user gives room of the one to the other. It is cyan only while it is dragged: it would flash as the pointer passes.
 */
export const PaneEdgeNoDeps = Html.component({
  name: "PaneEdge",
  props: Schema.Struct({
    direction: Schema.Literals(["row", "column"]),
    /** Where the two parts begin and end, and the edge between them, along `direction` as shares of all the panes' room. */
    from: Schema.Finite,
    at: Schema.Finite,
    to: Schema.Finite,
    /** The edge's own beginning and length, across `direction`. */
    start: Schema.Finite,
    length: Schema.Finite,
  }),
  model: Schema.Struct({ dragging: Schema.Boolean }),
  message: PaneEdgeMessage,
  events: PaneEdgeEvents,
  reads: { lang: { provider: AppLocale, optional: true } },
}).make({
  init: () => ({ dragging: false }),
  update: {
    Dragged: ($, { drag }) =>
      drag._tag === "Moved"
        ? $.evolve({ dragging: true }).emit(PaneEdgeEvents.Resized({ share: drag.share }))
        : $.evolve({ dragging: false }).emit(PaneEdgeEvents.FinishedResizing()),
  },
  view: (h, model) => {
    const { direction, from, at, to, start, length } = h.props;
    const isRow = direction === "row";
    return h.div
      .attrs({
        role: "separator",
        "aria-orientation": isRow ? "vertical" : "horizontal",
        "aria-label": t(h.reads.lang)("app.resizePane"),
        [EDGE_FROM]: String(from),
        [EDGE_TO]: String(to),
      })
      .class(
        "absolute z-10 touch-none",
        isRow ? "w-1.25 border-l-2 cursor-col-resize" : "h-1.25 border-t-2 cursor-row-resize",
        model.dragging ? "border-cy" : "border-transparent",
      )
      .style(
        isRow
          ? { left: share(at), top: share(start), height: share(length) }
          : { top: share(at), left: share(start), width: share(length) },
      )
      .onMount(DragPaneEdge({ direction }).pipe(Mount.map((drag) => PaneEdgeMessage.Dragged({ drag }))));
  },
});
