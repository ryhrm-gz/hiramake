/** The centered column a thread's messages, approvals and composer share. */
export const threadColumnClass = "w-full mx-auto px-6.5 max-w-193";

/** The centered column a new thread's composer sits in, also centered from top to bottom. */
export const newThreadColumnClass = "w-full mx-auto px-6.5 max-w-173 my-auto";

/** A thread's pane, which `overThreadPaneClass` covers. */
export const threadPaneClass = "[anchor-name:--thread-pane] [anchor-scope:--thread-pane]";

/** Covers the thread pane it is drawn in, from the top layer, where the pane cannot clip it; without one, the window. */
export const overThreadPaneClass = "fixed [position-anchor:--thread-pane] [inset:anchor(inside,0px)]";

/** The id of the element a thread's timeline scrolls in. Popups in it keep inside it, as the app's composer is below. */
export const TIMELINE_ID = "timeline";

/** On what of the timeline can be commented on (`FollowSelection`). */
export const COMMENTABLE = "data-commentable";

/** A passage that a message quotes. */
export const quoteClass = "border-l-2 border-ui-3 pl-2.5 text-tx-2 whitespace-pre-wrap wrap-anywhere";

/** The card of a message the user sent. */
export const userCardClass = "mt-4 first:mt-0 mb-1 rounded-2xl py-2.5 px-4 border border-ui bg-bg-2";

/** What rises into place as it arrives, such as an approval or question card: the thread now waits for the user. */
export const arrivingCardClass =
  "transition-[opacity,translate] duration-250 ease-smooth-out motion-reduce:transition-none starting:opacity-0 starting:translate-y-1";

/**
 * On the timeline's column: an entry added to it rises from the composer's edge, while `KeepAtEnd` slides the column up
 * to make room for it.
 */
export const risingEntriesClass =
  "*:transition-[opacity,translate] *:duration-350 *:ease-smooth-out motion-reduce:*:transition-none *:starting:opacity-0 *:starting:translate-y-5";

/**
 * The content of a `<details>` fold, which fades in as it opens. Give the fold a `group/` name of its own: a fold in an
 * open one would otherwise look open too.
 */
export const foldContentClass =
  "details-content:transition-[opacity,content-visibility] details-content:transition-discrete details-content:duration-250 details-content:ease-smooth-out motion-reduce:details-content:transition-none not-open:details-content:opacity-0";

/** The chevron at the end of a fold's `<summary>`; the fold's own group shows and turns it. */
export const foldChevronMotionClass =
  "shrink-0 inline-flex opacity-0 transition-[opacity,rotate] duration-[150ms,250ms] ease-smooth-out motion-reduce:transition-none";

/** The dot before what is under way. */
export const runningDotClass = "shrink-0 size-1.5 rounded-full bg-bl motion-safe:animate-pulse";

/** An action's error, with a button that dismisses it. */
export const threadAlertClass =
  "py-2 pl-3 pr-2 rounded-xl bg-re-bg border border-re-ui text-re-tx text-sm flex items-start justify-between gap-3";
