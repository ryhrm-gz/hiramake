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

/** The room above the first row in the viewport of a `CodeRows`. */
export const rowsPadTop = (viewport: HTMLElement): number => {
  const list = viewport.firstElementChild;
  return list === null ? 0 : parseFloat(getComputedStyle(list).paddingTop) || 0;
};

/** How far to scroll in one frame while the pointer is at the viewport's top or bottom edge; 0 anywhere else. */
const edgeScrollStep = (viewport: HTMLElement, clientY: number): number => {
  const { top, bottom } = viewport.getBoundingClientRect();
  const step = (past: number) => Math.min(MAX_SCROLL_STEP, Math.ceil(past / 3));
  if (clientY < top + EDGE_ZONE) return -step(top + EDGE_ZONE - clientY);
  if (clientY > bottom - EDGE_ZONE) return step(clientY - (bottom - EDGE_ZONE));
  return 0;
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

  const lineAt = (clientY: number): number =>
    lineIndexAt({
      clientY,
      viewportTop: viewport.getBoundingClientRect().top,
      scrollTop: viewport.scrollTop,
      padTop: rowsPadTop(viewport),
      rowHeight,
      lineCount,
    });

  const startDrag = (startLine: number, comment: boolean, startY: number) => {
    stopDrag();
    const { signal } = (drag = new AbortController());
    let currentLine = startLine;
    let clientY = startY;
    let moved = false;

    const range = () => ({ from: Math.min(startLine, currentLine), to: Math.max(startLine, currentLine) });

    const followPointer = () => {
      const line = lineAt(clientY);
      if (line === currentLine) return;
      moved = true;
      currentLine = line;
      emit(LineDragEvent.Updated(range()));
    };

    const autoScroll = () => {
      autoScrollFrame = 0;
      const step = edgeScrollStep(viewport, clientY);
      if (step === 0) return;
      viewport.scrollTop += step;
      followPointer();
      autoScrollFrame = requestAnimationFrame(autoScroll);
    };

    if (comment) emit(LineDragEvent.Updated(range()));

    document.addEventListener(
      "pointermove",
      (event) => {
        clientY = event.clientY;
        followPointer();
        if ((comment || moved) && autoScrollFrame === 0 && edgeScrollStep(viewport, clientY) !== 0) {
          autoScrollFrame = requestAnimationFrame(autoScroll);
        }
      },
      { signal },
    );
    document.addEventListener(
      "pointerup",
      () => {
        stopDrag();
        if (!comment && !moved) return;
        suppressNextClick();
        emit(LineDragEvent.Finished({ ...range(), comment }));
      },
      { signal },
    );
    document.addEventListener(
      "pointercancel",
      () => {
        stopDrag();
        if (comment || moved) emit(LineDragEvent.Cancelled());
      },
      { signal },
    );
  };

  viewport.addEventListener(
    "pointerdown",
    (event) => {
      if (event.button !== 0 || !(event.target instanceof Element)) return;
      const commentLine = event.target.closest(`[${LINE_COMMENT_ATTR}]`)?.getAttribute(LINE_COMMENT_ATTR);
      if (commentLine != null) {
        event.preventDefault();
        startDrag(Number(commentLine), true, event.clientY);
        return;
      }
      const pickedLine = event.target.closest(`[${LINE_PICK_ATTR}]`)?.getAttribute(LINE_PICK_ATTR);
      // Leave Shift+click on line numbers to the button's click handler so it extends from the anchor.
      if (pickedLine != null && !event.shiftKey) startDrag(Number(pickedLine), false, event.clientY);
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
