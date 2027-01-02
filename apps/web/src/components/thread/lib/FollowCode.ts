import { Effect, Queue, Schema, Stream } from "effect";
import { Mount } from "effect/ui";

/** On code in a line of a reply that a press copies. */
export const COPYABLE = "data-copyable";

/** In a link or a button, a press is for that. */
const COPYABLE_CODE = `[${COPYABLE}]:not(a *, button *)`;

/** How long the pointer is on code before that is told of, so that nothing flickers on its way over the text. */
const POINTED_AFTER = 150;

/** For how long the code may go on moving once something has moved it, as the timeline slides (`KeepAtEnd`). */
const MOVES_FOR = 500;

/** The room that the tip takes above the code, with the gap to it. */
const TIP_ROOM = 34;

export type CodeAction =
  { readonly _tag: "Pointed" } | { readonly _tag: "Left" } | { readonly _tag: "Pressed"; readonly code: string };

/**
 * Reports what the user does with the code in the lines (`COPYABLE`) of the element that this one is in, and keeps this
 * one over the line of it that the pointer is on. A reply may have dozens of them, so they have no listeners of their
 * own. What only ends a selection is no press. While something is `shown` in it, it goes along with the code, also as the
 * timeline grows or the pane gets another size.
 *
 * The element has `data-below` where there is no room above the code, and `--before` and `--after` are how far its middle
 * is from the sides.
 */
export const FollowCode = Mount.makeStream(
  "FollowCode",
  { args: { shown: Schema.Boolean } },
  (element: HTMLElement, _args, changes) =>
    Stream.callback<CodeAction>(
      Effect.fnUntraced(function* (queue) {
        const follower = yield* Effect.acquireRelease(
          Effect.sync(() => followCode(element, (action) => Queue.offerUnsafe(queue, action))),
          ({ stop }) => Effect.sync(stop),
        );
        yield* Stream.runForEach(changes, ({ shown }) =>
          Effect.sync(() => {
            follower.show(shown);
          }),
        ).pipe(Effect.forkScoped);
      }),
    ),
);

/** The code that the element is over, and which of its lines. */
interface Place {
  readonly code: Element;
  readonly line: number;
}

const followCode = (element: HTMLElement, report: (action: CodeAction) => void) => {
  const area = element.parentElement!;
  let pointed: Element | null = null;
  let waiting: ReturnType<typeof setTimeout> | undefined;
  let place: Place | null = null;
  let isShown = false;
  let frame = 0;
  let movesUntil = 0;

  const keepUp = () => {
    if (place === null) return;
    placeOver(element, place, area);
    if (isShown && performance.now() < movesUntil) frame = requestAnimationFrame(keepUp);
  };

  /**
   * No event tells of each step that the code makes, so it is looked at with each frame until it must have come to rest.
   * It is also at once, as a timeline that has grown begins to slide only after the callbacks of the frame.
   */
  const follow = () => {
    if (!isShown) return;
    movesUntil = performance.now() + MOVES_FOR;
    cancelAnimationFrame(frame);
    keepUp();
  };
  const observer = new ResizeObserver(follow);

  const putAt = (next: Place) => {
    place = next;
    placeOver(element, next, area);
    // What moves the code without a scroll changes the size of something that it is in.
    observer.disconnect();
    for (let around = next.code.parentElement; around !== null; around = around.parentElement) {
      observer.observe(around);
      if (around === area) break;
    }
  };

  const leave = () => {
    clearTimeout(waiting);
    if (pointed === null) return;
    pointed = null;
    report({ _tag: "Left" });
  };

  const listening = new AbortController();
  const { signal } = listening;
  area.addEventListener(
    "pointerover",
    ({ target, clientY, pointerType }) => {
      if (pointerType === "touch") return;
      const code = codeAround(target);
      if (code === pointed) return;
      leave();
      if (code === null) return;
      pointed = code;
      const line = lineAt(code.getClientRects(), clientY);
      waiting = setTimeout(() => {
        putAt({ code, line });
        report({ _tag: "Pointed" });
      }, POINTED_AFTER);
    },
    { signal },
  );
  area.addEventListener("pointerleave", leave, { signal });
  area.addEventListener(
    "click",
    ({ target, clientY }) => {
      const code = codeAround(target);
      if (code === null || document.getSelection()?.isCollapsed === false) return;
      clearTimeout(waiting);
      putAt({ code, line: lineAt(code.getClientRects(), clientY) });
      report({ _tag: "Pressed", code: code.textContent });
    },
    { signal },
  );
  area.addEventListener("scroll", follow, { capture: true, passive: true, signal });

  return {
    show: (shown: boolean) => {
      isShown = shown;
      follow();
    },
    stop: () => {
      clearTimeout(waiting);
      cancelAnimationFrame(frame);
      observer.disconnect();
      listening.abort();
    },
  };
};

const codeAround = (target: EventTarget | null): Element | null =>
  target instanceof Element ? target.closest(COPYABLE_CODE) : null;

interface Box {
  readonly left: number;
  readonly top: number;
  readonly right: number;
  readonly bottom: number;
}

/**
 * Which of the lines of the code, which may go on in the next one, is at `y`, or the nearest one: where a line begins may
 * be within a pixel, and the pointer is then on it from the whole pixel on.
 */
export const lineAt = (lines: Iterable<Pick<Box, "top" | "bottom">>, y: number): number => {
  const distances = Array.from(lines, ({ top, bottom }) => Math.max(top - y, y - bottom, 0));
  return Math.max(0, distances.indexOf(Math.min(...distances)));
};

/** Where the tip for a line of code goes in `area`, or null while the line is scrolled out of that. */
export const tipPlace = (line: Box, area: Box) => {
  if (line.bottom <= area.top || line.top >= area.bottom) return null;
  const middle = (line.left + line.right) / 2;
  return { middle, before: middle - area.left, after: area.right - middle, below: line.top - TIP_ROOM < area.top };
};

const placeOver = (element: HTMLElement, { code, line }: Place, area: Element): void => {
  const lines = code.getClientRects();
  const box = lines[line] ?? lines[0];
  const place = box === undefined ? null : tipPlace(box, area.getBoundingClientRect());
  const { style } = element;
  style.visibility = place === null ? "hidden" : "";
  if (box === undefined || place === null) return;
  style.left = `${place.middle}px`;
  style.top = `${box.top}px`;
  style.height = `${box.height}px`;
  style.setProperty("--before", `${place.before}px`);
  style.setProperty("--after", `${place.after}px`);
  element.toggleAttribute("data-below", place.below);
};
