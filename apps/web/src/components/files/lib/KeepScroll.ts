import { Schema, Stream } from "effect";
import { Mount } from "effect/ui";
import { SOURCE_LINE, SOURCE_LINE_END } from "../../comment/lib/commentable";

/** A leaf block's source line span and vertical bounds in viewport coordinates. */
export interface SourcedBox {
  readonly start: number;
  readonly end: number;
  readonly top: number;
  readonly bottom: number;
}

const isHiddenInClosedDetails = (el: Element): boolean => {
  let current: Element | null = el;
  while (current !== null) {
    const parent: Element | null = current.parentElement;
    if (parent?.tagName === "DETAILS" && !parent.hasAttribute("open") && current.tagName !== "SUMMARY") {
      return true;
    }
    current = parent;
  }
  return false;
};

/**
 * The innermost visible elements with `SOURCE_LINE` inside `container`, in document order. Elements hidden inside a
 * closed `<details>` (anything other than its `<summary>`) are excluded because WebKit still reports non-zero bounds
 * for them, which would overlap visible siblings.
 */
export const leafSourcedElements = (container: Element): ReadonlyArray<Element> => {
  const visible = Array.from(container.querySelectorAll(`[${SOURCE_LINE}]`)).filter(
    (el) => !isHiddenInClosedDetails(el),
  );
  return visible.filter((el, index) => {
    const next = visible[index + 1];
    return next === undefined || !el.contains(next);
  });
};

const sourcedBoxes = (container: Element): ReadonlyArray<SourcedBox> =>
  leafSourcedElements(container).map((el) => {
    const start = Number(el.getAttribute(SOURCE_LINE));
    const end = Number(el.getAttribute(SOURCE_LINE_END) ?? start);
    const { top, bottom } = el.getBoundingClientRect();
    return { start, end, top, bottom };
  });

/** The 1-based source line at the top edge of `container` (`containerTop` in viewport coordinates). */
export const lineAtViewportTop = (
  boxes: ReadonlyArray<SourcedBox>,
  containerTop: number,
  scrollTop: number,
): number => {
  if (scrollTop <= 0 || boxes.length === 0) return 1;
  for (const { start, end, top, bottom } of boxes) {
    if (bottom <= containerTop) continue;
    const height = bottom - top;
    if (top < containerTop && height > 0 && end > start) {
      const fraction = (containerTop - top) / height;
      return Math.min(end, start + Math.floor(fraction * (end - start + 1)));
    }
    return start;
  }
  return boxes[boxes.length - 1]!.end;
};

/** The `scrollTop` that brings 1-based `line` to the top edge of `container`. */
export const scrollTopForLine = (
  boxes: ReadonlyArray<SourcedBox>,
  containerTop: number,
  currentScrollTop: number,
  line: number,
): number => {
  if (line <= 1 || boxes.length === 0) return 0;
  for (const { start, end, top, bottom } of boxes) {
    const blockTop = top - containerTop + currentScrollTop;
    if (line < start) return Math.max(0, blockTop);
    if (line <= end) {
      const height = bottom - top;
      if (end > start && height > 0) {
        const fraction = (line - start) / (end - start + 1);
        return Math.max(0, blockTop + fraction * height);
      }
      return Math.max(0, blockTop);
    }
  }
  const last = boxes[boxes.length - 1]!;
  return Math.max(0, last.top - containerTop + currentScrollTop);
};

/**
 * Scrolls a Markdown preview to `top` when returning to the preview as left, or to the block covering 1-based `line`
 * when coming from the source view. Reports both the pixel offset and the topmost visible source line as it scrolls.
 */
export const KeepScroll = Mount.makeStream(
  "KeepScroll",
  { args: { top: Schema.NullOr(Schema.Finite), line: Schema.Int } },
  (element: HTMLElement, { top, line }) => {
    element.scrollTop =
      top ?? scrollTopForLine(sourcedBoxes(element), element.getBoundingClientRect().top, element.scrollTop, line);
    return Stream.fromEventListener(element, "scroll", { passive: true }).pipe(
      Stream.debounce("100 millis"),
      Stream.map(() => ({
        top: element.scrollTop,
        line: lineAtViewportTop(sourcedBoxes(element), element.getBoundingClientRect().top, element.scrollTop),
      })),
    );
  },
);
