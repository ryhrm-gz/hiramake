import { Effect, Queue, Schema, Stream } from "effect";
import { Mount } from "effect/ui";
import { passageText } from "./passageText";
import { COMMENTABLE, TIMELINE_ID } from "./styles";

/** The name of the highlight in `global.css`. */
const HIGHLIGHT = "commented";

/** The room a button below the selection takes, with the gap to it. */
const BUTTON_ROOM = 40;

/**
 * Keeps the element at the end of what the user selects of the agent's replies, and reports the text, or null once there
 * is none. From a click in the element on, it stays with the passage, which is highlighted until `open` is false again:
 * the selection goes to the text box that has opened.
 *
 * The element has `data-above` where there is no room below it in the timeline, and `--room` is how far it is from the
 * timeline's right edge. It is hidden while the end of the passage is scrolled out of view.
 */
export const FollowSelection = Mount.makeStream(
  "FollowSelection",
  { args: { open: Schema.Boolean } },
  (element: HTMLElement, _, changes) =>
    Stream.callback<string | null>(
      Effect.fnUntraced(function* (queue) {
        const follower = yield* Effect.acquireRelease(
          Effect.sync(() => followSelection(element, (passage) => Queue.offerUnsafe(queue, passage))),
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

const followSelection = (element: HTMLElement, report: (passage: string | null) => void) => {
  let passages: ReadonlyArray<Range> = [];
  let reported: string | null = null;
  let isPressed = false;
  let isHeld = false;

  const place = () => {
    const timeline = document.getElementById(TIMELINE_ID);
    const end = passages.length === 0 ? undefined : endOf(passages[passages.length - 1]!);
    if (timeline === null || end === undefined) return;
    const area = timeline.getBoundingClientRect();
    const { style } = element;
    style.left = `${end.right}px`;
    style.top = `${end.top}px`;
    style.height = `${end.height}px`;
    style.visibility = end.bottom > area.top && end.top < area.bottom ? "" : "hidden";
    style.setProperty("--room", `${area.right - end.right}px`);
    element.toggleAttribute("data-above", end.bottom + BUTTON_ROOM > area.bottom);
  };
  const observer = new ResizeObserver(place);

  const follow = (next: ReadonlyArray<Range>) => {
    const text = next.map((range) => passageText(range.cloneContents())).join("\n");
    const passage = text.trim() === "" ? null : text;
    passages = passage === null ? [] : next;
    observer.disconnect();
    const timeline = document.getElementById(TIMELINE_ID);
    if (passage !== null && timeline !== null) observer.observe(timeline);
    place();
    if (passage !== reported) report((reported = passage));
  };

  const read = () => {
    if (isHeld) return;
    const selection = document.getSelection();
    const isEmpty = selection === null || selection.isCollapsed || selection.rangeCount === 0;
    // It is not done while the pointer is down.
    if (isEmpty) follow([]);
    else if (!isPressed) follow(repliesIn(selection.getRangeAt(0)));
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
      CSS.highlights.set(HIGHLIGHT, new Highlight(...passages));
    },
    options,
  );

  const letGo = () => {
    if (!isHeld) return;
    isHeld = false;
    CSS.highlights.delete(HIGHLIGHT);
    read();
  };

  return {
    letGo,
    stop: () => {
      listening.abort();
      observer.disconnect();
      if (isHeld) CSS.highlights.delete(HIGHLIGHT);
    },
  };
};

/** The parts of `range` that are in the agent's replies. */
const repliesIn = (range: Range): ReadonlyArray<Range> => {
  const replies = document.getElementById(TIMELINE_ID)?.querySelectorAll(`[${COMMENTABLE}]`) ?? [];
  return Array.from(replies)
    .filter((reply) => range.intersectsNode(reply))
    .map((reply) => {
      const part = document.createRange();
      part.selectNodeContents(reply);
      if (range.compareBoundaryPoints(Range.START_TO_START, part) > 0) {
        part.setStart(range.startContainer, range.startOffset);
      }
      if (range.compareBoundaryPoints(Range.END_TO_END, part) < 0) part.setEnd(range.endContainer, range.endOffset);
      return part;
    })
    .filter((part) => part.toString().trim() !== "");
};

/** Where the last line of the text in `range` is. The range's own boxes have those of whole blocks too. */
const endOf = (range: Range): DOMRect | undefined => {
  const texts = document.createTreeWalker(range.commonAncestorContainer, NodeFilter.SHOW_TEXT);
  let last: DOMRect | undefined;
  for (let node: Node | null = texts.currentNode; node !== null; node = texts.nextNode()) {
    if (!(node instanceof Text) || node.data.trim() === "" || !range.intersectsNode(node)) continue;
    const line = document.createRange();
    line.selectNodeContents(node);
    if (node === range.startContainer) line.setStart(node, range.startOffset);
    if (node === range.endContainer) line.setEnd(node, range.endOffset);
    for (const rect of line.getClientRects()) if (rect.width > 0) last = rect;
  }
  return last;
};
