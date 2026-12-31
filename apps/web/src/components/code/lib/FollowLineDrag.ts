import { Effect, Queue, Schema, Stream } from "effect";
import { Mount, UiSchema } from "effect/ui";

export const LINE_PICK_ATTR = "data-line-pick";
export const LINE_COMMENT_ATTR = "data-line-comment";
export const CODE_GUTTER_ATTR = "data-code-gutter";

/** Where a pointer drag across gutter buttons stands. */
export const LineDragEvent = UiSchema.TaggedEnum({
  Updated: { from: Schema.Int, to: Schema.Int },
  /** The drag ended; `comment` is true when it started from a line's `+` comment trigger. */
  Finished: { from: Schema.Int, to: Schema.Int, comment: Schema.Boolean },
  Cancelled: {},
});
export type LineDragEvent = typeof LineDragEvent.Type;

const EDGE_ZONE = 18;
const MAX_SCROLL_STEP = 14;

/** Maps a pointer's `clientY` inside a virtualized `CodeRows` viewport to its 1-based line number. */
export const lineIndexAt = ({
  clientY,
  viewportTop,
  scrollTop,
  padTop,
  rowHeight,
  lineCount,
}: {
  readonly clientY: number;
  readonly viewportTop: number;
  readonly scrollTop: number;
  readonly padTop: number;
  readonly rowHeight: number;
  readonly lineCount: number;
}): number => {
  const y = clientY - viewportTop + scrollTop - padTop;
  return Math.min(Math.max(Math.floor(y / rowHeight) + 1, 1), Math.max(1, lineCount));
};

/**
 * Tracks vertical pointer drags starting from a line number (`LINE_PICK_ATTR`) or its gutter comment trigger
 * (`LINE_COMMENT_ATTR`) inside a virtualized `CodeRows` viewport. Normal single clicks on line numbers (and Shift+click
 * range extensions) are left to the buttons' own click handlers.
 */
export const FollowLineDrag = Mount.makeStream(
  "FollowLineDrag",
  { args: { lineCount: Schema.Int, rowHeight: Schema.Int } },
  (viewport: HTMLElement, { lineCount, rowHeight }, changes) =>
    Stream.callback<LineDragEvent>(
      Effect.fnUntraced(function* (queue) {
        const tracker = yield* Effect.acquireRelease(
          Effect.sync(() => trackLineDrag(viewport, lineCount, rowHeight, (event) => Queue.offerUnsafe(queue, event))),
          ({ stop }) => Effect.sync(stop),
        );
        yield* Stream.runForEach(changes, ({ lineCount }) => Effect.sync(() => tracker.setLineCount(lineCount))).pipe(
          Effect.forkScoped,
        );
      }),
    ),
);

const trackLineDrag = (
  viewport: HTMLElement,
  initialCount: number,
  rowHeight: number,
  emit: (event: LineDragEvent) => void,
) => {
  let lineCount = initialCount;
  const listening = new AbortController();
  let drag: AbortController | null = null;
  let clickSuppress: AbortController | null = null;
  let suppressTimer = 0;
  let autoScrollFrame = 0;

  const stopDrag = () => {
    drag?.abort();
    drag = null;
    cancelAnimationFrame(autoScrollFrame);
    autoScrollFrame = 0;
  };

  const clearClickSuppress = () => {
    clickSuppress?.abort();
    clickSuppress = null;
    clearTimeout(suppressTimer);
    suppressTimer = 0;
  };

  const suppressNextClick = () => {
    clearClickSuppress();
    const controller = new AbortController();
    clickSuppress = controller;
    viewport.addEventListener(
      "click",
      (event) => {
        event.preventDefault();
        event.stopPropagation();
        clearClickSuppress();
      },
      { capture: true, once: true, signal: controller.signal },
    );
    suppressTimer = window.setTimeout(clearClickSuppress, 0);
  };

  const lineAt = (clientY: number): number => {
    const rect = viewport.getBoundingClientRect();
    const list = viewport.firstElementChild;
    const padTop = list instanceof HTMLElement ? parseFloat(getComputedStyle(list).paddingTop) || 0 : 0;
    return lineIndexAt({ clientY, viewportTop: rect.top, scrollTop: viewport.scrollTop, padTop, rowHeight, lineCount });
  };

  viewport.addEventListener(
    "pointerdown",
    (event) => {
      if (event.button !== 0 || lineCount <= 0) return;
      const target = event.target instanceof Element ? event.target : null;
      const commentEl = target?.closest<HTMLElement>(`[${LINE_COMMENT_ATTR}]`) ?? null;
      const pickEl = commentEl === null ? (target?.closest<HTMLElement>(`[${LINE_PICK_ATTR}]`) ?? null) : null;
      if (commentEl === null && pickEl === null) return;

      const isComment = commentEl !== null;
      // Leave Shift+click on line numbers to the button's click handler so it extends from the anchor.
      if (!isComment && event.shiftKey) return;

      const raw = isComment ? commentEl.getAttribute(LINE_COMMENT_ATTR) : pickEl!.getAttribute(LINE_PICK_ATTR);
      const startLine = Number(raw);
      if (!Number.isInteger(startLine) || startLine < 1) return;

      if (isComment) event.preventDefault();
      stopDrag();

      const currentDrag = new AbortController();
      drag = currentDrag;
      let currentLine = startLine;
      let moved = false;
      let lastClientY = event.clientY;

      const emitUpdate = () =>
        emit(LineDragEvent.Updated({ from: Math.min(startLine, currentLine), to: Math.max(startLine, currentLine) }));

      if (isComment) emitUpdate();

      const tickAutoScroll = () => {
        if (drag !== currentDrag) return;
        const rect = viewport.getBoundingClientRect();
        let delta = 0;
        if (lastClientY < rect.top + EDGE_ZONE) {
          delta = -Math.min(MAX_SCROLL_STEP, Math.ceil((rect.top + EDGE_ZONE - lastClientY) / 3));
        } else if (lastClientY > rect.bottom - EDGE_ZONE) {
          delta = Math.min(MAX_SCROLL_STEP, Math.ceil((lastClientY - (rect.bottom - EDGE_ZONE)) / 3));
        }
        if (delta === 0) {
          autoScrollFrame = 0;
          return;
        }
        const before = viewport.scrollTop;
        viewport.scrollTop += delta;
        if (viewport.scrollTop !== before) {
          const line = lineAt(lastClientY);
          if (line !== currentLine) {
            moved = true;
            currentLine = line;
            emitUpdate();
          }
        }
        autoScrollFrame = requestAnimationFrame(tickAutoScroll);
      };

      document.addEventListener(
        "pointermove",
        (moveEvent) => {
          lastClientY = moveEvent.clientY;
          const line = lineAt(moveEvent.clientY);
          if (line !== currentLine) {
            moved = true;
            currentLine = line;
            emitUpdate();
          }
          if ((isComment || moved) && autoScrollFrame === 0) {
            const rect = viewport.getBoundingClientRect();
            if (lastClientY < rect.top + EDGE_ZONE || lastClientY > rect.bottom - EDGE_ZONE) {
              autoScrollFrame = requestAnimationFrame(tickAutoScroll);
            }
          }
        },
        { signal: currentDrag.signal },
      );

      document.addEventListener(
        "pointerup",
        () => {
          stopDrag();
          if (isComment || moved) {
            suppressNextClick();
            emit(
              LineDragEvent.Finished({
                from: Math.min(startLine, currentLine),
                to: Math.max(startLine, currentLine),
                comment: isComment,
              }),
            );
          }
        },
        { signal: currentDrag.signal },
      );

      document.addEventListener(
        "pointercancel",
        () => {
          stopDrag();
          if (isComment || moved) emit(LineDragEvent.Cancelled());
        },
        { signal: currentDrag.signal },
      );
    },
    { signal: listening.signal },
  );

  return {
    setLineCount: (next: number) => {
      lineCount = next;
    },
    stop: () => {
      listening.abort();
      stopDrag();
      clearClickSuppress();
    },
  };
};
