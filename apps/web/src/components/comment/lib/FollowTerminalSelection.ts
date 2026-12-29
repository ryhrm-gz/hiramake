import type { IBuffer, Terminal as XTerm } from "@xterm/xterm";
import { Effect, Queue, Schema, Stream } from "effect";
import { Mount } from "effect/ui";
import { shownTerminal } from "../../terminal/lib/shownTerminals";
import { placeAtLine } from "./placeAtLine";

/**
 * As `FollowSelection`, for what the user selects in a terminal: xterm draws that itself, so the page has no selection
 * of it. From a click in the element on, it stays with the passage, which is given up once `open` is false again.
 */
export const FollowTerminalSelection = Mount.makeStream(
  "FollowTerminalSelection",
  { args: { terminalId: Schema.String, open: Schema.Boolean } },
  (element: HTMLElement, { terminalId }, changes) =>
    // One that is connected again is drawn anew.
    Stream.switchMap(shownTerminal(terminalId), (term) =>
      term === undefined
        ? Stream.succeed(null)
        : Stream.callback<string | null>(
            Effect.fnUntraced(function* (queue) {
              const follower = yield* Effect.acquireRelease(
                Effect.sync(() => followSelection(element, term, (passage) => Queue.offerUnsafe(queue, passage))),
                ({ stop }) => Effect.sync(stop),
              );
              yield* Stream.runForEach(changes, ({ open }) =>
                Effect.sync(() => {
                  if (!open) follower.letGo();
                }),
              ).pipe(Effect.forkScoped);
            }),
          ),
    ),
);

const followSelection = (element: HTMLElement, term: XTerm, report: (passage: string | null) => void) => {
  let reported: string | null = null;
  let isPressed = false;
  let isHeld = false;

  const place = () => {
    if (reported === null || term.element === undefined) return;
    const line = lastSelectedLine(term);
    if (line === undefined) return;
    const area = term.element.getBoundingClientRect();
    placeAtLine(element, line, { seen: area, area });
  };

  const tell = (passage: string | null) => {
    if (passage === reported) return;
    reported = passage;
    place();
    report(passage);
  };

  const read = () => {
    // It is not done while the pointer is down.
    if (isHeld || isPressed) return;
    const text = term.getSelection();
    tell(text.trim() === "" ? null : text);
    place();
  };

  const subscriptions = [term.onSelectionChange(read), term.onRender(place)];
  const observer = new ResizeObserver(place);
  if (term.element !== undefined) observer.observe(term.element);

  const listening = new AbortController();
  const { signal } = listening;
  const options = { capture: true, signal };
  term.element?.addEventListener(
    "pointerdown",
    () => {
      if (isHeld) return;
      isPressed = true;
      tell(null);
    },
    options,
  );
  const onRelease = () => {
    if (!isPressed) return;
    isPressed = false;
    // xterm takes the end of the selection from the mouse event that comes next.
    setTimeout(() => {
      if (!signal.aborted) read();
    });
  };
  document.addEventListener("pointerup", onRelease, options);
  document.addEventListener("pointercancel", onRelease, options);
  // Or the press would take the keyboard from the terminal before its click.
  element.addEventListener("mousedown", (event) => event.preventDefault(), { signal });
  element.addEventListener(
    "click",
    () => {
      if (reported !== null) isHeld = true;
    },
    options,
  );

  return {
    letGo: () => {
      if (!isHeld) return;
      isHeld = false;
      // There is no button now, also for the same passage selected again.
      reported = null;
      term.clearSelection();
    },
    stop: () => {
      listening.abort();
      observer.disconnect();
      for (const subscription of subscriptions) subscription.dispose();
    },
  };
};

/** Where the last line of the selection is on the page, up to the end of what is selected in it. */
const lastSelectedLine = (
  term: XTerm,
): { readonly right: number; readonly top: number; readonly bottom: number } | undefined => {
  const position = term.getSelectionPosition();
  const screen = term.element?.querySelector(".xterm-screen");
  if (position === undefined || screen == null) return undefined;
  const { start, end } = position;
  const buffer = term.buffer.active;
  // One that goes up to where a line starts has nothing of that line.
  const isWholeLine = end.x === 0 && end.y > start.y;
  const y = isWholeLine ? end.y - 1 : end.y;
  const x = endOfText(buffer, y, isWholeLine ? term.cols : end.x);
  const { left, top, width, height } = screen.getBoundingClientRect();
  const rowHeight = height / term.rows;
  const rowTop = top + (y - buffer.viewportY) * rowHeight;
  return { right: left + (x * width) / term.cols, top: rowTop, bottom: rowTop + rowHeight };
};

/** The column after the last character of the row that is before the column `x`. */
const endOfText = (buffer: IBuffer, y: number, x: number): number => {
  const row = buffer.getLine(y);
  for (let column = x - 1; column >= 0; column--) {
    const cell = row?.getCell(column);
    if (cell !== undefined && cell.getChars().trim() !== "") return column + Math.max(1, cell.getWidth());
  }
  return 0;
};
