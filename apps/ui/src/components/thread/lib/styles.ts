/** The centered column a thread's messages, approvals and composer share. */
export const threadColumnClass = "w-full mx-auto px-6.5 max-w-193";

/** The centered column a new thread's composer sits in, also centered from top to bottom. */
export const newThreadColumnClass = "w-full mx-auto px-6.5 max-w-173 my-auto";

/** A thread's pane, which `overThreadPaneClass` covers. */
export const threadPaneClass = "[anchor-name:--thread-pane] [anchor-scope:--thread-pane]";

/** Covers the thread pane it is drawn in, from the top layer, where the pane cannot clip it; without one, the window. */
export const overThreadPaneClass = "fixed [position-anchor:--thread-pane] [inset:anchor(inside,0px)]";
/** Marks a thread's pane, by which `HoldComposer` finds it. */
export const THREAD_PANE = "data-thread-pane";


/** The id of the element a thread's timeline scrolls in. Popups in it keep inside it, as the app's composer is below. */
export const TIMELINE_ID = "timeline";

/** A passage that a message quotes. */
export const quoteClass = "border-l-2 border-ui-3 pl-2.5 text-tx-2";

/** The card of a message the user sent: at the column's right, as wide as what is in it, and never as wide as a reply. */
export const userCardClass =
  "ml-auto w-fit max-w-[80%] mt-4 first:mt-0 mb-1 rounded-2xl py-2.5 px-4 border border-ui bg-bg-2";

/** What an entry of the timeline (`group/entry`) shows only while the pointer or the keyboard is on it, or a menu of it is open. */
export const shownOnEntryHoverClass =
  "opacity-0 transition-opacity duration-150 motion-reduce:transition-none group-hover/entry:opacity-100 has-focus-visible:opacity-100 has-data-popup-open:opacity-100";

/** The line of an agent that works for the thread's own, such as a subagent. */
export const agentLineClass =
  "group/agent flex items-center gap-2 w-full min-h-5 px-2 rounded-md text-start text-sm text-tx-2 cursor-pointer hover:text-tx focus-visible:outline-2 focus-visible:outline-bl";

/**
 * The card stands on the composer and goes on behind it, narrower than that one. It reaches down far enough to be
 * behind the composer's round corners, also when the tab over the composer's edge (`FollowUpTab.swift`) pushes them down.
 */
export const onComposerCardClass = "mx-5.5 -mb-10 pb-10 rounded-t-2xl border border-b-0 border-ui bg-bg-2";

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
