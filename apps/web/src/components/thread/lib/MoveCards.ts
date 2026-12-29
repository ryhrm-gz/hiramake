import { Effect } from "effect";
import { Component, Mount } from "effect/ui";

/**
 * Marks what comes and goes as a whole in an element of `MoveCards`: a card above the composer, or a row in one. Its
 * height is all that opens and closes, so it can have a margin, but no padding or border.
 */
export const CARD = "data-card";

/** What `MoveCards` tells the page of as a card has come or gone, before it moves. */
export const CARDS_CHANGED = "hiramake:cards-changed";

const OPEN = { duration: 380, easing: "cubic-bezier(0.22, 1, 0.36, 1)" };
const CLOSE = { duration: 300, easing: "cubic-bezier(0.22, 1, 0.36, 1)", fill: "forwards" } as const;
const FADE_IN = { duration: 220, easing: "ease-out" };
const FADE_OUT = { duration: 170, easing: "ease-out", fill: "forwards" } as const;

/**
 * Lets each `CARD` that is added to the element open from behind what is below it, and close to there once it is gone, so
 * that the timeline above moves with it instead of jumping. Those that are there from the start, as in a thread that is
 * only opened, are just there.
 *
 * A card is gone from the page at once, as what it asked is answered. What closes is a copy, which can't be used.
 */
export const MoveCards = Mount.make("MoveCards", {}, (stack: HTMLElement) =>
  Effect.acquireRelease(
    Effect.sync(() => moveCards(stack)),
    (stop) => Effect.sync(stop),
  ).pipe(Effect.as(Component.noop)),
);

const isCard = (node: Node): node is HTMLElement => node instanceof HTMLElement && node.hasAttribute(CARD);

const moveCards = (stack: HTMLElement) => {
  const reducedMotion = window.matchMedia("(prefers-reduced-motion: reduce)");
  /** What opens a card, and the part of its height that it does so from. */
  const opening = new WeakMap<Element, { readonly animation: Animation; readonly from: number }>();
  /** Where the lists in the cards are scrolled to, which an element forgets as it is taken out. */
  const scrolled = new WeakMap<Element, number>();

  const openFrom = (card: HTMLElement, from: number) => {
    const at = heightsOf(card);
    opening.set(card, { animation: card.animate([at(from), at(1)], OPEN), from });
  };

  const open = (card: HTMLElement) => {
    openFrom(card, 0);
    card.animate([{ opacity: 0 }, { opacity: 1 }], FADE_IN);
  };

  /** A card that is still on its way in goes on from there to its new height, with the row that was added to it. */
  const openFurther = (card: HTMLElement) => {
    const { height } = card.getBoundingClientRect();
    opening.get(card)?.animation.cancel();
    openFrom(card, height / card.getBoundingClientRect().height);
  };

  /** The part of its height that a card has come to. */
  const reachedBy = (card: Element): number => {
    const { animation, from } = opening.get(card) ?? { animation: undefined, from: 0 };
    return from + (1 - from) * (animation?.effect?.getComputedTiming().progress ?? 1);
  };

  const isOpening = (card: Element | null | undefined): card is HTMLElement =>
    card instanceof HTMLElement && opening.get(card)?.animation.playState === "running";

  const close = (card: HTMLElement, { target, previousSibling, nextSibling }: MutationRecord) => {
    const copy = card.cloneNode(true) as HTMLElement;
    copy.removeAttribute(CARD);
    copy.inert = true;
    // What had come in there would do so again.
    for (const shown of copy.querySelectorAll("[data-shown]")) shown.removeAttribute("data-shown");
    const after = previousSibling?.parentNode === target ? previousSibling.nextSibling : null;
    target.insertBefore(copy, nextSibling?.parentNode === target ? nextSibling : after);
    const copies = copy.querySelectorAll("*");
    card.querySelectorAll("*").forEach((element, index) => {
      const top = scrolled.get(element);
      if (top !== undefined) copies[index]!.scrollTop = top;
    });
    // It may still have been on its way in.
    const reached = reachedBy(card);
    const at = heightsOf(copy);
    copy.animate([{ opacity: 1 }, { opacity: 0 }], FADE_OUT);
    copy.animate([at(reached), at(0)], CLOSE).onfinish = () => copy.remove();
  };

  const move = (records: ReadonlyArray<MutationRecord>, added: ReadonlySet<HTMLElement>) => {
    for (const record of records) {
      for (const node of record.removedNodes) {
        // One that is still there was only moved, and one that was added too has never been seen.
        if (isCard(node) && !node.isConnected && !added.has(node) && record.target.isConnected) close(node, record);
      }
    }
    for (const card of added) {
      // A row comes with its card.
      const isPart = [...added].some((other) => other !== card && other.contains(card));
      if (!card.isConnected || isPart) continue;
      const around = card.parentElement?.closest(`[${CARD}]`);
      if (isOpening(around)) openFurther(around);
      else open(card);
    }
  };

  const observer = new MutationObserver((records) => {
    const added = new Set(records.flatMap(({ addedNodes }) => [...addedNodes].filter(isCard)));
    if (added.size === 0 && !records.some(({ removedNodes }) => [...removedNodes].some(isCard))) return;
    if (!reducedMotion.matches) move(records, added);
    stack.dispatchEvent(new Event(CARDS_CHANGED, { bubbles: true }));
  });
  observer.observe(stack, { childList: true, subtree: true });
  const listening = new AbortController();
  stack.addEventListener(
    "scroll",
    ({ target }) => {
      if (target instanceof Element) scrolled.set(target, target.scrollTop);
    },
    { signal: listening.signal, capture: true, passive: true },
  );

  return () => {
    observer.disconnect();
    listening.abort();
  };
};

/** The styles of a card that is open by a part of its height, from 0 to 1. Closed, it leaves no gap to the next one. */
const heightsOf = (card: HTMLElement) => {
  const { height, bottom } = card.getBoundingClientRect();
  const margin = Number.parseFloat(getComputedStyle(card).marginBottom);
  const siblings = card.parentElement!;
  const gap = siblings.childElementCount > 1 ? Number.parseFloat(getComputedStyle(siblings).rowGap) || 0 : 0;
  // How far it goes on behind what is below it, as the cards that stand on the composer do.
  const behind = Math.max(0, ...Array.from(card.children, (child) => child.getBoundingClientRect().bottom - bottom));
  return (part: number): Keyframe => ({
    height: `${height * part}px`,
    marginBottom: `${margin * part - gap * (1 - part)}px`,
    clipPath: `inset(0px -8px ${-behind}px)`,
  });
};
