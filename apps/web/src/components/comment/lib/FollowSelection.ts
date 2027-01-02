import { Effect, Queue, Schema, Stream } from "effect";
import { Mount } from "effect/ui";
import { COMMENTABLE, LINE_SIGN, SOURCE_LINE, SOURCE_LINE_END } from "./commentable";
import { passageFrom } from "./passageText";
import { placeAtLine } from "./placeAtLine";

/** The name of the highlight in `global.css`. */
const HIGHLIGHT = "commented";

/** A part of what is selected, in the `commentable` it is in, or begins in. */
interface Passage {
  readonly range: Range;
  readonly commentable: Element;
}

/**
 * Keeps the element at the end of what the user selects in what can be commented on (`COMMENTABLE`) in the element with
 * the id `area`, and reports the text, or null once there is none. A selection that starts elsewhere is not its own. From
 * a click in the element on, it stays with the passage, which is highlighted in place of the selection until `open` is
 * false again.
 *
 * `placeAtLine` puts the element there. While the end of the passage is scrolled out of view, it is hidden.
 */
export const FollowSelection = Mount.makeStream(
  "FollowSelection",
  { args: { area: Schema.String, open: Schema.Boolean } },
  (element: HTMLElement, { area }, changes) =>
    Stream.callback<string | null>(
      Effect.fnUntraced(function* (queue) {
        const follower = yield* Effect.acquireRelease(
          Effect.sync(() => followSelection(element, area, (passage) => Queue.offerUnsafe(queue, passage))),
          ({ stop }) => Effect.sync(stop),
        );
        yield* Stream.runForEach(changes, ({ open }) =>
          Effect.sync(() => {
            if (!open) follower.letGo();
          }),
        ).pipe(Effect.forkScoped);
      }),
    ),
);

const followSelection = (element: HTMLElement, areaId: string, report: (passage: string | null) => void) => {
  let passages: ReadonlyArray<Passage> = [];
  let reported: string | null = null;
  let isPressed = false;
  let isHeld = false;

  const place = () => {
    const area = document.getElementById(areaId);
    const end = passages.length === 0 ? undefined : endOf(passages[passages.length - 1]!.range);
    if (area === null || end === undefined) return;
    placeAtLine(element, end.line, { seen: seenAround(end.text, area), area: area.getBoundingClientRect() });
  };
  const observer = new ResizeObserver(place);

  const follow = (next: ReadonlyArray<Passage>) => {
    const text = next.map(textOf).join("\n");
    const passage = text.trim() === "" ? null : text;
    passages = passage === null ? [] : next;
    observer.disconnect();
    const area = document.getElementById(areaId);
    if (passage !== null && area !== null) observer.observe(area);
    place();
    if (passage !== reported) report((reported = passage));
  };

  const read = () => {
    if (isHeld) return;
    const selection = document.getSelection();
    const isEmpty = selection === null || selection.isCollapsed;
    // It is not done while the pointer is down.
    if (isEmpty) follow([]);
    else if (!isPressed) follow(passagesOf(selection, document.getElementById(areaId)));
  };

  const listening = new AbortController();
  const { signal } = listening;
  const options = { capture: true, signal };
  document.addEventListener("selectionchange", read, options);
  document.addEventListener("scroll", place, { ...options, passive: true });
  document.addEventListener(
    "pointerdown",
    ({ target }) => {
      isPressed = !(target instanceof Node && element.contains(target));
    },
    options,
  );
  const onRelease = () => {
    isPressed = false;
    // The click may still take the selection away.
    setTimeout(() => {
      if (!signal.aborted) read();
    });
  };
  document.addEventListener("pointerup", onRelease, options);
  document.addEventListener("pointercancel", onRelease, options);
  // Or the press would take the selection away before its click.
  element.addEventListener("mousedown", (event) => event.preventDefault(), { signal });
  element.addEventListener(
    "click",
    () => {
      if (passages.length === 0) return;
      isHeld = true;
      highlight(passages);
      document.getSelection()?.removeAllRanges();
    },
    options,
  );

  const letGo = () => {
    if (!isHeld) return;
    isHeld = false;
    unhighlight(passages);
    // There is no button now, also for the same passage selected again.
    reported = null;
    read();
  };

  return {
    letGo,
    stop: () => {
      listening.abort();
      observer.disconnect();
      if (isHeld) unhighlight(passages);
    },
  };
};

// There is one for the page, with a comment in the timeline and one beside it both open.
const highlight = (passages: ReadonlyArray<Passage>) => {
  const all = CSS.highlights.get(HIGHLIGHT) ?? new Highlight();
  for (const { range } of passages) all.add(range);
  CSS.highlights.set(HIGHLIGHT, all);
};

const unhighlight = (passages: ReadonlyArray<Passage>) => {
  for (const { range } of passages) CSS.highlights.get(HIGHLIGHT)?.delete(range);
};

/** The parts of the selection that can be commented on, if it was started in `area`. */
const passagesOf = (selection: Selection, area: Element | null): ReadonlyArray<Passage> => {
  if (area === null || !area.contains(selection.anchorNode)) return [];
  const range = selection.getRangeAt(0);
  const selected = Array.from(area.querySelectorAll(`[${COMMENTABLE}]`)).filter(
    (commentable) =>
      range.intersectsNode(commentable) &&
      // Notes that are gone from sight, which are not copied either.
      commentable.closest("[inert]") === null &&
      !(commentable.matches(`[${LINE_SIGN}]`) && isOnlyTouched(range, commentable)),
  );
  return joined(selected)
    .map(({ first, last }) => ({ range: withoutTouched(partIn(range, first, last)), commentable: first }))
    .filter((passage) => textOf(passage).trim() !== "");
};

/** The elements from the `first` to the `last`, which follow each other and are from the same place, as lines of a diff. */
interface Joined {
  readonly first: Element;
  readonly last: Element;
}

const joined = (commentables: ReadonlyArray<Element>): ReadonlyArray<Joined> => {
  const all: Array<Joined> = [];
  for (const commentable of commentables) {
    const before = all.at(-1);
    const goesOn =
      before !== undefined &&
      before.last.nextElementSibling === commentable &&
      before.last.getAttribute(COMMENTABLE) === commentable.getAttribute(COMMENTABLE);
    if (goesOn) all[all.length - 1] = { first: before.first, last: commentable };
    else all.push({ first: commentable, last: commentable });
  }
  return all;
};

/** The part of `range` that is in the elements from the `first` to the `last`. */
const partIn = (range: Range, first: Element, last: Element = first): Range => {
  const part = document.createRange();
  part.setStart(first, 0);
  part.setEnd(last, last.childNodes.length);
  if (range.compareBoundaryPoints(Range.START_TO_START, part) > 0) {
    part.setStart(range.startContainer, range.startOffset);
  }
  if (range.compareBoundaryPoints(Range.END_TO_END, part) < 0) part.setEnd(range.endContainer, range.endOffset);
  return part;
};

/** The range without the lines of code that it only touches: it may start at the end of one, or end where one starts. */
const withoutTouched = (range: Range): Range => {
  const first = lineAround(range.startContainer);
  const last = lineAround(range.endContainer);
  if (first === last) return range;
  if (last !== null && isOnlyTouched(range, last)) range.setEndBefore(last);
  if (first !== null && isOnlyTouched(range, first)) range.setStartAfter(first);
  return range;
};

const lineAround = (node: Node): Element | null => elementOf(node)?.closest(`[${LINE_SIGN}]`) ?? null;

const elementOf = (node: Node): Element | null => (node instanceof Element ? node : node.parentElement);

const isOnlyTouched = (range: Range, line: Element): boolean => {
  const code = line.querySelector("pre, code");
  return code !== null && code.textContent !== "" && partIn(range, code).toString() === "";
};

const textOf = ({ range, commentable }: Passage): string =>
  passageFrom(commentable.getAttribute(COMMENTABLE) ?? "", contentOf(range, commentable));

/** What is in the range, still as code or as the line of a diff where it is within one, with any source line span. */
const contentOf = (range: Range, commentable: Element): Node => {
  let content: Node = range.cloneContents();
  for (
    let around = elementOf(range.commonAncestorContainer);
    around !== null && commentable.contains(around);
    around = around.parentElement
  ) {
    if (!around.matches(`pre, code, [${LINE_SIGN}]`)) continue;
    const shell = around.cloneNode(false);
    shell.appendChild(content);
    content = shell;
  }
  const sourced = elementOf(range.commonAncestorContainer)?.closest(`[${SOURCE_LINE}]`) ?? null;
  if (sourced !== null && commentable.contains(sourced)) {
    const shell = document.createElement("span");
    shell.setAttribute(SOURCE_LINE, sourced.getAttribute(SOURCE_LINE)!);
    const end = sourced.getAttribute(SOURCE_LINE_END);
    if (end !== null) shell.setAttribute(SOURCE_LINE_END, end);
    shell.appendChild(content);
    content = shell;
  }
  return content;
};

/** The last text in the range, and where its last line is. The range's own boxes have those of whole blocks too. */
const endOf = (range: Range): { readonly text: Text; readonly line: DOMRect } | undefined => {
  const texts = document.createTreeWalker(range.commonAncestorContainer, NodeFilter.SHOW_TEXT);
  let last: { readonly text: Text; readonly line: DOMRect } | undefined;
  for (let node: Node | null = texts.currentNode; node !== null; node = texts.nextNode()) {
    if (!(node instanceof Text) || node.data.trim() === "" || !range.intersectsNode(node)) continue;
    const part = document.createRange();
    part.selectNodeContents(node);
    if (node === range.startContainer) part.setStart(node, range.startOffset);
    if (node === range.endContainer) part.setEnd(node, range.endOffset);
    for (const rect of part.getClientRects()) if (rect.width > 0) last = { text: node, line: rect };
  }
  return last;
};

/** Where `node` is seen: in `area`, and in all that scrolls by itself between the two. */
const seenAround = (node: Node, area: Element) => {
  let { left, top, right, bottom } = area.getBoundingClientRect();
  for (let around = node.parentElement; around !== null && around !== area; around = around.parentElement) {
    if (getComputedStyle(around).overflow === "visible") continue;
    const box = around.getBoundingClientRect();
    left = Math.max(left, box.left);
    top = Math.max(top, box.top);
    right = Math.min(right, box.right);
    bottom = Math.min(bottom, box.bottom);
  }
  return { left, top, right, bottom };
};
