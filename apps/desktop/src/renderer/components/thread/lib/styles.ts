/*
 * A thread's columns are centered on the pane and the rail right of it (`SidePanelRail`, 2.75rem wide) together, not on
 * the pane alone: the left margin is half the rail more than the right, as far as the room the column leaves allows.
 */

/** The centered column a thread's messages, approvals and composer share. */
export const threadColumnClass =
  "w-full max-w-190 px-5 mr-auto ml-[clamp(0px,(100%_-_47.5rem)/2_+_1.375rem,100%_-_47.5rem)]";

/** The centered column a new thread's composer sits in, also centered from top to bottom. */
export const newThreadColumnClass =
  "w-full max-w-170 px-5 my-auto mr-auto ml-[clamp(0px,(100%_-_42.5rem)/2_+_1.375rem,100%_-_42.5rem)]";

/** A thread's pane, which `overThreadPaneClass` covers. */
export const threadPaneClass = "[anchor-name:--thread-pane] [anchor-scope:--thread-pane]";

/** Covers the thread pane it is drawn in, from the top layer, where the pane cannot clip it; without one, the window. */
export const overThreadPaneClass = "fixed [position-anchor:--thread-pane] [inset:anchor(inside,0px)]";

/** An approval or question card, which rises into place as it arrives: the thread now waits for the user. */
export const arrivingCardClass =
  "transition-[opacity,translate] duration-250 ease-smooth-out motion-reduce:transition-none starting:opacity-0 starting:translate-y-1";

/** The icon of the composer's button, which fades in as sending and interrupting take each other's place. */
export const arrivingIconClass =
  "transition-[opacity,filter] duration-250 ease-[ease-in-out] motion-reduce:transition-opacity starting:opacity-0 starting:blur-[2px]";

/** The card a composer's text box and controls sit in; it takes the focus ring for the text box, and lights up under dragged files. */
export const composerCardClass =
  "flex flex-col rounded-2xl border border-ui-2 bg-bg-2 shadow-composer transition-colors not-data-drag-over:focus-within:border-ui-3 data-drag-over:border-bl";

const PROMPT_INPUT_HEIGHTS = {
  /** A thread's follow-up message. */
  reply: "min-h-11",
  /** The message that starts a thread. */
  start: "min-h-18",
} as const;

/**
 * A prompt's text box, which grows with its text inside the composer card. Its editor sets
 * `data-empty`, which shows the placeholder: a float as wide as the box that takes no room on the line.
 */
export const promptInputClass = (height: keyof typeof PROMPT_INPUT_HEIGHTS): string =>
  `w-full max-h-55 overflow-y-auto px-4 pt-3 pb-1 text-base leading-[1.6] whitespace-pre-wrap wrap-anywhere text-tx outline-none cursor-text aria-disabled:opacity-60 aria-disabled:cursor-default data-empty:before:content-[attr(aria-placeholder)] before:float-left before:w-full before:-mr-[100%] before:pointer-events-none before:text-tx-2 ${PROMPT_INPUT_HEIGHTS[height]}`;

const chipClass =
  "inline-flex items-center gap-1 max-w-full h-5 mx-px px-1.5 rounded-full border align-middle text-sm leading-none whitespace-nowrap select-all cursor-default";

/** A file, folder or skill inside a prompt's text. */
export const promptChipClasses = {
  file: `${chipClass} border-ui-2 bg-ui text-tx`,
  directory: `${chipClass} border-ui-2 bg-ui text-tx`,
  skill: `${chipClass} border-or-ui bg-or-bg text-or-tx`,
} as const;

/** Takes a file out of a draft: at its corner, on hover and on keyboard focus. */
export const removeAttachmentClass =
  "absolute -top-1.5 -right-1.5 inline-flex items-center justify-center size-5 rounded-full border border-ui-2 bg-bg text-tx-2 cursor-pointer opacity-0 group-hover/attachment:opacity-100 focus-visible:opacity-100 enabled:hover:text-tx disabled:hidden focus-visible:outline-2 focus-visible:outline-bl";

/** The composer card's bottom row: the attach button, what the turn runs with, then the round button. */
export const composerFooterClass = "flex items-center gap-1 pl-2 pr-2 pb-2";

/** An action's error, with a button that dismisses it. */
export const threadAlertClass =
  "py-2 pl-3 pr-2 rounded-xl bg-re-bg border border-re-ui text-re-tx text-sm flex items-start justify-between gap-3";
