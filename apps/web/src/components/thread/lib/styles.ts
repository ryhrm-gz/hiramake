import { focusRingClass } from "../../kit/lib/styles";

/** The centered column a thread's messages, approvals and composer share. */
export const threadColumnClass = "w-full mx-auto px-6.5 max-w-193";

/** The centered column a new thread's composer sits in, also centered from top to bottom. */
export const newThreadColumnClass = "w-full mx-auto px-6.5 max-w-173 my-auto";

/** A thread's pane, which `overThreadPaneClass` covers. */
export const threadPaneClass = "[anchor-name:--thread-pane] [anchor-scope:--thread-pane]";

/** Marks a thread's pane, by which `HoldComposer` finds it. */
export const THREAD_PANE = "data-thread-pane";

/** Covers the thread pane it is drawn in, from the top layer, where the pane cannot clip it; without one, the window. */
export const overThreadPaneClass = "fixed [position-anchor:--thread-pane] [inset:anchor(inside,0px)]";

/**
 * The id of the element a thread's timeline scrolls in. Popups in it keep inside it, as the app's composer is below. Each
 * thread has its own, as two can be on screen side by side.
 */
export const timelineId = (threadId: string): string => `timeline-${threadId}`;

/** A passage that a message quotes. */
export const quoteClass = "border-l-2 border-ui-3 pl-2.5 text-tx-2";

/** A message the user sent: at the column's right, as wide as what is in it, and never as wide as a reply. */
export const userEntryClass = "ml-auto w-fit max-w-[80%] mt-4 first:mt-0";

/** The card of such a message. */
export const userCardClass = "rounded-2xl py-2.5 px-4 border border-ui bg-bg-2";

/** The card in the composer's place, where a thread takes no messages. */
export const noticeCardClass = "rounded-2xl border border-ui bg-bg-2 text-tx-2 text-sm";

/** What went wrong, in red among what is said. */
export const errorNoticeClass = "rounded-xl border border-re-ui bg-re-bg text-re-tx text-sm";

/** The answers to choose from on a card that asks the user something. Their radios begin at the title's left. */
export const optionsClass = "flex flex-col gap-px pl-7.5 pr-3.5";

/** An answer to choose: a row with its radio or checkbox. */
export const optionClass = (isSelected: boolean): string => `rounded-lg ${isSelected ? "bg-ui" : "hover:bg-ui"}`;

/** What can be pressed of it: all of the row. */
export const optionLabelClass = "flex items-start gap-2.25 py-1.5 px-2 cursor-pointer text-sm text-tx";

/** A round button with a dot while picked, for the kit's `RadioGroup`. */
export const radioClass = `shrink-0 inline-grid place-items-center mt-0.5 border border-ui-2 rounded-full bg-bg cursor-pointer size-3.75 data-checked:border-cy data-disabled:cursor-not-allowed data-disabled:opacity-45 ${focusRingClass}`;

const TAG_TONES = {
  neutral: "bg-ui border-ui-2 text-tx-2",
  warning: "bg-or-bg border-or-ui text-or-tx",
  danger: "bg-re-bg border-re-ui text-re-tx",
} as const;

/** A small monospace tag, such as for one of a tool call's options. */
export const tagClass = (tone: keyof typeof TAG_TONES = "neutral"): string =>
  `shrink-0 font-mono text-2xs py-px px-1.5 rounded-sm border whitespace-nowrap ${TAG_TONES[tone]}`;

const CHIP_TONES = {
  neutral: "border-ui-2 bg-ui text-tx",
  skill: "border-ma-ui bg-ma-bg text-ma-tx",
} as const;

/**
 * What a message names, such as a model or a skill, in its text. The composer draws the same (`MentionChip.swift`). Its
 * name is a `chipNameClass`, which is on the baseline of the text around the chip.
 */
export const chipClass = (tone: keyof typeof CHIP_TONES = "neutral"): string =>
  `inline-flex items-center gap-1 h-5 max-w-full px-1.75 rounded-full border text-sm leading-none align-baseline ${CHIP_TONES[tone]}`;

/** The name in a chip. It gives the chip its baseline, and its line is as high as the chip within its border. */
export const chipNameClass = "self-baseline min-w-0 truncate leading-4.5";

/** What an entry of the timeline (`group/entry`) shows only while the pointer or the keyboard is on it, or a menu of it is open. A touch screen shows it always. */
export const shownOnEntryHoverClass =
  "pointer-fine:opacity-0 transition-opacity duration-150 motion-reduce:transition-none group-hover/entry:opacity-100 has-focus-visible:opacity-100 has-aria-expanded:opacity-100";

/** The same for what is on a block of code (`group/code`). */
export const shownOnCodeHoverClass =
  "pointer-fine:opacity-0 transition-opacity duration-150 motion-reduce:transition-none group-hover/code:opacity-100 has-focus-visible:opacity-100";

/** The line below a message with what can be done with it. Its room is always kept, so that nothing moves. */
export const messageFooterClass = `flex items-center gap-2.5 -mb-2 text-xs text-tx-2 tabular-nums select-none ${shownOnEntryHoverClass}`;

/** The line of an agent that works for the thread's own, such as a subagent. */
export const agentLineClass = `group/agent flex items-center gap-2 w-full min-h-5 px-2 rounded-lg text-start text-sm text-tx-2 cursor-pointer hover:text-tx ${focusRingClass}`;

/** Marks what opens the thread of a subagent or a delegate with that one's id, by which `SlideThreads` finds it again. */
export const AGENT_LINE = "data-agent-line";

/**
 * The card stands on the composer and goes on behind it, narrower than that one. It reaches down far enough to be
 * behind the composer's round corners, also when the tab over the composer's edge (`FollowUpTab.swift`) pushes them down.
 * Its border is the composer's.
 */
export const onComposerCardClass = "mx-5.5 -mb-10 pb-10 rounded-t-2xl border border-b-0 border-ui-2 bg-bg-2";

/** What rises into place as it arrives by itself. The cards above the composer have `MoveCards` for it. */
export const arrivingCardClass =
  "transition-[opacity,translate] duration-250 ease-smooth-out motion-reduce:transition-none starting:opacity-0 starting:translate-y-1";

/**
 * Marks an entry of the timeline that is at its place as soon as it is added: a reply whose words come in by themselves,
 * or were there already as a note of the running activity (`ActivityGroup`).
 */
export const IN_PLACE = "data-in-place";

/**
 * On the timeline's column: an entry added to it rises from the composer's edge, while `KeepAtEnd` slides the column up
 * to make room for it, unless it is `IN_PLACE`.
 */
export const risingEntriesClass =
  "*:transition-[opacity,translate] *:duration-350 *:ease-smooth-out motion-reduce:*:transition-none *:not-data-in-place:starting:opacity-0 *:not-data-in-place:starting:translate-y-5";

/**
 * Marks a fold in the timeline, the root of a `Collapsible`, by which `KeepAtEnd` finds it: as the user presses anything
 * in it, what they look at stays where it is and what opens goes on below. Without it, the timeline's end stays in view.
 */
export const FOLD = "data-fold";

/**
 * The line that opens a fold in the timeline, the `Collapsible`'s trigger. Give the fold a `group/` name of its own: a
 * fold in an open one would otherwise look open too.
 */
export const foldLineClass = `flex items-center gap-2 w-full min-h-5 rounded-lg text-start text-sm text-tx-2 cursor-pointer hover:text-tx ${focusRingClass}`;

/** What it opens, the `Collapsible`'s panel, whose height moves what is below it, with the margins in it (`flow-root`). */
export const foldPanelClass =
  "flow-root h-(--collapsible-panel-height) overflow-y-clip transition-[height,opacity] duration-300 ease-smooth-out motion-reduce:transition-none data-starting-style:h-0 data-starting-style:opacity-0 data-ending-style:h-0 data-ending-style:opacity-0";

/** The chevron at the end of a fold's line; the fold's own group shows and turns it. */
export const foldChevronMotionClass =
  "shrink-0 inline-flex opacity-0 transition-[opacity,rotate] duration-[150ms,250ms] ease-smooth-out motion-reduce:transition-none";
