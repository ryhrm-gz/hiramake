/** The centered column a thread's messages, approvals and composer share. */
export const threadColumnClass = "mx-auto w-full max-w-190 px-5"

/** The card a composer's text box and controls sit in; it takes the focus ring for the text box. */
export const composerCardClass =
  "flex flex-col rounded-2xl border border-ui-2 bg-bg-2 shadow-composer transition-colors focus-within:border-ui-3"

const PROMPT_INPUT_HEIGHTS = {
  /** A thread's follow-up message. */
  reply: "min-h-11",
  /** The message that starts a thread. */
  start: "min-h-18",
} as const

/**
 * A prompt's text box, which grows with its text inside the composer card. Its editor sets
 * `data-empty`, which shows the placeholder: a float as wide as the box that takes no room on the line.
 */
export const promptInputClass = (height: keyof typeof PROMPT_INPUT_HEIGHTS): string =>
  `w-full max-h-55 overflow-y-auto px-4 pt-3 pb-1 text-base leading-[1.6] whitespace-pre-wrap wrap-anywhere text-tx outline-none cursor-text aria-disabled:opacity-60 aria-disabled:cursor-default data-empty:before:content-[attr(aria-placeholder)] before:float-left before:w-full before:-mr-[100%] before:pointer-events-none before:text-tx-2 ${PROMPT_INPUT_HEIGHTS[height]}`

const chipClass =
  "inline-flex items-center gap-1 max-w-full h-5 mx-px px-1.5 rounded-full border align-middle text-sm leading-none whitespace-nowrap select-all cursor-default"

/** A file, folder or skill inside a prompt's text. */
export const promptChipClasses = {
  file: `${chipClass} border-ui-2 bg-ui text-tx`,
  directory: `${chipClass} border-ui-2 bg-ui text-tx`,
  skill: `${chipClass} border-or-ui bg-or-bg text-or-tx`,
} as const

/** The composer card's bottom row: what the turn runs with, then the round button. */
export const composerFooterClass = "flex items-center gap-1 pl-2 pr-2 pb-2"

/** An action's error, with a button that dismisses it. */
export const threadAlertClass =
  "py-2 pl-3 pr-2 rounded-xl bg-re-bg border border-re-ui text-re-tx text-sm flex items-start justify-between gap-3"
