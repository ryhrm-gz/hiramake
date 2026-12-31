import { Effect, Queue, Schema, Stream } from "effect";
import { Mount } from "effect/ui";
import { CODE_ROW_HEIGHT } from "../../code/CodeRows";
import { CODE_GUTTER_ATTR } from "../../code/lib/FollowLineDrag";

/** Where the anchor stands relative to the viewport: on the picked line, or docked at the top/bottom edge. */
export const LineDock = Schema.Literals(["line", "above", "below"]);
export type LineDock = typeof LineDock.Type;

/** How the floating pill sits on the anchor element (`data-place`). */
export type AnchorPlace = "below" | "above" | "docked";

/** Minimum vertical room below the last picked line for the floating button (`h-8` + gap). */
const BUTTON_ROOM = 40;
/** Margin from the viewport's top or bottom edge when docked. */
const DOCK_INSET = 8;
/** Height of the floating pill (`h-8`). */
const PILL_HEIGHT = 32;
/** Horizontal gap between the sticky gutter and the pill. */
const GUTTER_GAP = 8;
/** Fallback gutter width before any row is measured. */
const FALLBACK_GUTTER_WIDTH = 48;

export interface LineAnchorGeometry {
  readonly viewTop: number;
  readonly viewBottom: number;
  readonly viewLeft: number;
  readonly viewRight: number;
  readonly scrollTop: number;
  readonly padTop: number;
  readonly gutterWidth: number;
  readonly to: number;
  readonly rowHeight?: number;
}

export interface LineAnchorLayout {
  readonly left: number;
  readonly top: number;
  readonly height: number;
  readonly room: number;
  readonly dock: LineDock;
  readonly place: AnchorPlace;
}

/** Pure geometry calculation for positioning the `LinesComment` anchor relative to the viewport. */
export const computeLineAnchor = ({
  viewTop,
  viewBottom,
  viewLeft,
  viewRight,
  scrollTop,
  padTop,
  gutterWidth,
  to,
  rowHeight = CODE_ROW_HEIGHT,
}: LineAnchorGeometry): LineAnchorLayout => {
  const lastLineTop = viewTop + padTop + (to - 1) * rowHeight - scrollTop;
  const lastLineBottom = lastLineTop + rowHeight;
  const left = Math.min(viewLeft + gutterWidth + GUTTER_GAP, Math.max(viewLeft + 8, viewRight - 12));
  const room = Math.max(0, viewRight - left);

  if (lastLineBottom <= viewTop + 4) {
    return { left, top: viewTop + DOCK_INSET, height: PILL_HEIGHT, room, dock: "above", place: "docked" };
  }
  if (lastLineTop >= viewBottom - 4) {
    const top = Math.max(viewTop + DOCK_INSET, viewBottom - PILL_HEIGHT - DOCK_INSET);
    return { left, top, height: PILL_HEIGHT, room, dock: "below", place: "docked" };
  }
  const top = Math.min(Math.max(lastLineTop, viewTop), Math.max(viewTop, viewBottom - rowHeight));
  const above = top + rowHeight + BUTTON_ROOM > viewBottom;
  return { left, top, height: rowHeight, room, dock: "line", place: above ? "above" : "below" };
};

/**
 * Keeps the element anchored at the last picked line (`to`) inside the virtualized `CodeRows` viewport `viewportId`,
 * aligned right beside the sticky gutter. When the line scrolls out of view, docks the anchor gently at the top or
 * bottom edge of the viewport so the user never loses the comment action (or an open popover).
 */
export const FollowLines = Mount.makeStream(
  "FollowLines",
  { args: { viewportId: Schema.String, from: Schema.Int, to: Schema.Int } },
  (element: HTMLElement, args, changes) =>
    Stream.callback<LineDock>(
      Effect.fnUntraced(function* (queue) {
        const follower = yield* Effect.acquireRelease(
          Effect.sync(() => followLines(element, args, (dock) => Queue.offerUnsafe(queue, dock))),
          ({ stop }) => Effect.sync(stop),
        );
        yield* Stream.runForEach(changes, (next) => Effect.sync(() => follower.update(next))).pipe(Effect.forkScoped);
      }),
    ),
);

interface Target {
  readonly viewportId: string;
  readonly from: number;
  readonly to: number;
}

const followLines = (element: HTMLElement, initial: Target, report: (dock: LineDock) => void) => {
  let target = initial;
  let lastDock: LineDock = "line";
  let observedViewport: HTMLElement | null = null;
  let scrollAbort: AbortController | null = null;
  let initialFrame = 0;

  const place = () => {
    const viewport = document.getElementById(target.viewportId);
    const parent = element.offsetParent;
    if (viewport === null || !(parent instanceof HTMLElement)) {
      element.style.visibility = "hidden";
      return;
    }
    bindViewport(viewport);
    const viewRect = viewport.getBoundingClientRect();
    if (viewRect.width === 0 || viewRect.height === 0) {
      element.style.visibility = "hidden";
      return;
    }

    const list = viewport.firstElementChild;
    const padTop = list instanceof HTMLElement ? parseFloat(getComputedStyle(list).paddingTop) || 0 : 0;
    const gutter = list?.querySelector(`[${CODE_GUTTER_ATTR}]`) ?? null;
    const gutterWidth = gutter instanceof HTMLElement ? gutter.getBoundingClientRect().width : FALLBACK_GUTTER_WIDTH;

    const layout = computeLineAnchor({
      viewTop: viewRect.top,
      viewBottom: viewRect.top + viewport.clientHeight,
      viewLeft: viewRect.left,
      viewRight: viewRect.left + viewport.clientWidth,
      scrollTop: viewport.scrollTop,
      padTop,
      gutterWidth,
      to: target.to,
    });

    const parentRect = parent.getBoundingClientRect();
    const { style } = element;
    style.left = `${layout.left - parentRect.left}px`;
    style.top = `${layout.top - parentRect.top}px`;
    style.height = `${layout.height}px`;
    style.visibility = "";
    style.setProperty("--room", `${layout.room}px`);
    element.dataset.place = layout.place;

    if (layout.dock !== lastDock) {
      lastDock = layout.dock;
      report(layout.dock);
    }
  };

  const observer = new ResizeObserver(place);

  const bindViewport = (viewport: HTMLElement) => {
    if (observedViewport === viewport) return;
    scrollAbort?.abort();
    observer.disconnect();
    observedViewport = viewport;
    scrollAbort = new AbortController();
    viewport.addEventListener("scroll", place, { passive: true, signal: scrollAbort.signal });
    observer.observe(viewport);
    if (element.offsetParent instanceof HTMLElement) observer.observe(element.offsetParent);
  };

  place();
  // Catch programmatic `scrollTo` adjustments that settle on the frame after mount.
  initialFrame = requestAnimationFrame(place);

  return {
    update: (next: Target) => {
      target = next;
      place();
    },
    stop: () => {
      cancelAnimationFrame(initialFrame);
      scrollAbort?.abort();
      observer.disconnect();
    },
  };
};
