import { Effect, Queue, Schema, Stream } from "effect";
import { Mount } from "effect/ui";
import { onPhone } from "../../../services/device";
import { CARDS_CHANGED } from "./MoveCards";
import { FOLD, MOVES_HEIGHT } from "./styles";

/** How near its end a timeline that is scrolled down has to come for it to stay there again. */
const NEAR_END = 32;

/** For how long after the timeline has changed iOS may still put it back to where it was, in milliseconds. */
const ECHO = 2000;

/** For how long after a touch the timeline may still move by it, in milliseconds. */
const FLICK = 1000;

/** What changes the height of a fold or a note over a moment, and of the notes that are only a line by then. */
const FOLDING = new Set(["height", "grid-template-rows"]);
const LAST_NOTES = new Set(["min-height"]);

/** The time and curve of `risingEntriesClass`. */
const SLIDE = { duration: 350, easing: "cubic-bezier(0.22, 1, 0.36, 1)" };

/**
 * Keeps a scrolling timeline at its end while what is in it grows, and slides it up by as much. Once the user scrolls
 * up, opens a fold or selects text, they are reading: what they look at then stays where it is, and what comes is added
 * below, until they scroll back to the end or `returns` goes up. Reports whether the end is in view, when that changes.
 *
 * The element scrolls, and is what its column is positioned in. The column is the only child of its only child, which
 * clips it as it slides, and is pushed down to the end by an `auto` margin at its top.
 */
export const KeepAtEnd = Mount.makeStream(
  "KeepAtEnd",
  { args: { returns: Schema.Int } },
  (scroller: HTMLElement, _, changes) =>
    Stream.callback<boolean>(
      Effect.fnUntraced(function* (queue) {
        const keeper = yield* Effect.acquireRelease(
          Effect.sync(() => keepAtEnd(scroller, (atEnd) => Queue.offerUnsafe(queue, atEnd))),
          ({ stop }) => Effect.sync(stop),
        );
        let returned = 0;
        yield* Stream.runForEach(changes, ({ returns }) =>
          Effect.sync(() => {
            if (returns > returned) keeper.returnToEnd();
            returned = returns;
          }),
        ).pipe(Effect.forkScoped);
      }),
    ),
);

/** How far down the element is drawn from where it is laid out. */
const translateY = (element: HTMLElement): number =>
  Number.parseFloat(getComputedStyle(element).translate.split(" ")[1] ?? "0");

const keepAtEnd = (scroller: HTMLElement, report: (atEnd: boolean) => void) => {
  const column = scroller.firstElementChild!.firstElementChild as HTMLElement;
  const reducedMotion = window.matchMedia("(prefers-reduced-motion: reduce)");
  let following = true;
  let reported = true;
  /** Whether it was off the screen when it last had another size, and so moves in as a whole. */
  let hidden = scroller.clientHeight === 0;
  let sliding: Animation | null = null;
  let scrollTop = 0;
  /** Where the column's top was in the timeline, and the sizes it was laid out with. */
  let top = 0;
  let columnHeight = 0;
  let paneWidth = 0;
  let paneHeight = 0;
  /** First visible entry in the viewport and its offsetTop, to anchor scroll when content above grows or prepends. */
  let anchor: HTMLElement | null = null;
  let anchorTop = 0;

  const visibleAnchor = (): HTMLElement | null => {
    const viewTop = scroller.scrollTop;
    let fallback: HTMLElement | null = null;
    for (const child of column.children) {
      if (!(child instanceof HTMLElement) || child.hasAttribute("data-earlier-sentinel")) continue;
      fallback ??= child;
      if (child.offsetTop + child.offsetHeight > viewTop) return child;
    }
    return fallback;
  };

  /** Compensates scrollTop before reading scroll state if entries or artifacts above the viewport changed height. */
  const compensateAnchor = () => {
    if (following || anchor === null || !anchor.isConnected || !column.contains(anchor)) return;
    const shifted = anchor.offsetTop - anchorTop;
    if (Math.abs(shifted) < 1) return;
    scroller.scrollTop += shifted;
    scrollTop = scroller.scrollTop;
    anchorTop = anchor.offsetTop;
  };

  /** When the timeline last had another size, and when a finger was last on it. */
  let resizedAt = 0;
  let touchedAt = Number.NEGATIVE_INFINITY;

  const distance = () => scroller.scrollHeight - scroller.clientHeight - scroller.scrollTop;

  const remember = () => {
    scrollTop = scroller.scrollTop;
    top = column.offsetTop - scrollTop;
    columnHeight = column.offsetHeight;
    paneWidth = scroller.clientWidth;
    paneHeight = scroller.clientHeight;
    anchor = visibleAnchor();
    anchorTop = anchor?.offsetTop ?? 0;
    const atEnd = following || distance() <= NEAR_END;
    if (atEnd !== reported) report((reported = atEnd));
  };

  /** Lets the column move from where it was seen, `by` pixels lower, to where it now is. */
  const slide = (by: number) => {
    if (Math.abs(by) < 1 || reducedMotion.matches) return;
    const left = sliding?.playState === "running" ? translateY(column) : 0;
    // From further away it would leave the timeline empty for a moment.
    const furthest = scroller.clientHeight / 2;
    const from = Math.max(-furthest, Math.min(furthest, left + by));
    sliding?.cancel();
    sliding = column.animate([{ translate: `0px ${from}px` }, { translate: "0px 0px" }], SLIDE);
  };

  /**
   * Asks only what moves its height. To ask all of the column would hand out the transition of each word that comes in
   * too, and WebKit keeps what was handed out, some 10 KB for a word, until it next clears all of the page's memory.
   */
  const isMoving = (properties: ReadonlySet<string>) =>
    Array.from(column.querySelectorAll(`[${MOVES_HEIGHT}]`)).some((element) =>
      element
        .getAnimations()
        .some((animation) => animation instanceof CSSTransition && properties.has(animation.transitionProperty)),
    );

  /**
   * Whether a fold in the column opens or closes, or a note comes or goes (`RecentNotes`), which moves by itself. As the
   * last notes are folded away the column only gets lower: what makes it higher then is the reply that has come.
   */
  const isFolding = () => isMoving(FOLDING) || (column.offsetHeight < columnHeight && isMoving(LAST_NOTES));

  const goToEnd = () => {
    column.style.marginTop = "";
    if (distance() >= 1) scroller.scrollTop = scroller.scrollHeight;
  };

  /** The room above the column stays as it is, so that what grows goes on below, out of the timeline if need be. */
  const hold = () => {
    if (!following) return;
    following = false;
    column.style.marginTop = getComputedStyle(column).marginTop;
  };

  /**
   * On iOS another process scrolls, and what it says of the position may be from before the timeline grew. It would look
   * as if the user had scrolled up.
   */
  const isEcho = () => {
    const now = performance.now();
    return onPhone() && following && now - resizedAt < ECHO && now - touchedAt > FLICK;
  };

  const onTouch = (event: TouchEvent) => {
    touchedAt = event.touches.length > 0 ? Number.POSITIVE_INFINITY : performance.now();
  };

  const onResize = () => {
    resizedAt = performance.now();
    const returning = hidden;
    hidden = scroller.clientHeight === 0;
    if (hidden) return;
    // All that was opened is closed again.
    if (distance() < 1) following = true;
    if (following) {
      goToEnd();
      const grew = column.offsetHeight !== columnHeight;
      // A pane that is resized is followed at once, or the column would lag behind its edge: as its cards come and go,
      // only what the column itself has grown by is left to slide.
      const resized = scroller.clientHeight - paneHeight;
      const reflowed = scroller.clientWidth !== paneWidth;
      if (grew && !returning && !reflowed && !isFolding())
        slide(top - (column.offsetTop - scroller.scrollTop) + resized);
    } else {
      compensateAnchor();
    }
    remember();
  };

  const onScroll = () => {
    // If DOM prepended or grew above before ResizeObserver fired, keep scrollTop anchored before classifying the scroll.
    compensateAnchor();
    const left = distance();
    if (left < 1) {
      following = true;
      // The room that was held is out of view.
      if (column.style.marginTop !== "") goToEnd();
    } else if (scroller.scrollTop < scrollTop) {
      if (isEcho()) goToEnd();
      else hold();
    } else if (scroller.scrollTop > scrollTop && left <= NEAR_END) {
      following = true;
    }
    remember();
  };

  /**
   * As a card is drawn for the first time, WebKit cuts `scrollTop` off for a moment, which would look as if the user had
   * scrolled up.
   */
  const onCardsChanged = () => {
    if (scroller.clientHeight === 0 || scroller.scrollTop >= scrollTop) return;
    scroller.scrollTop = scrollTop;
  };

  const onClick = (event: MouseEvent) => {
    if (event.target instanceof Element && event.target.closest(`details, [${FOLD}]`) !== null) hold();
  };

  const onSelect = () => {
    const selection = document.getSelection();
    if (selection !== null && !selection.isCollapsed && column.contains(selection.anchorNode)) hold();
  };

  goToEnd();
  remember();
  const observer = new ResizeObserver(onResize);
  observer.observe(scroller);
  observer.observe(column);
  const listening = new AbortController();
  const { signal } = listening;
  scroller.addEventListener("scroll", onScroll, { signal, passive: true });
  for (const type of ["touchstart", "touchend", "touchcancel"] as const) {
    scroller.addEventListener(type, onTouch, { signal, passive: true });
  }
  scroller.addEventListener("click", onClick, { signal, capture: true });
  document.addEventListener("selectionchange", onSelect, { signal });
  document.addEventListener(CARDS_CHANGED, onCardsChanged, { signal });

  return {
    returnToEnd: () => {
      resizedAt = performance.now();
      following = true;
      goToEnd();
      slide(top - (column.offsetTop - scroller.scrollTop));
      remember();
    },
    stop: () => {
      observer.disconnect();
      listening.abort();
      sliding?.cancel();
    },
  };
};
