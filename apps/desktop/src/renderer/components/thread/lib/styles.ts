/** The centered column a thread's messages, approvals and composer share. */
export const threadColumnClass = "mx-auto w-full max-w-190 px-5"

/** The card a composer's textarea and controls sit in; it takes the focus ring for the textarea. */
export const composerCardClass =
  "flex flex-col rounded-2xl border border-ui-2 bg-bg-2 shadow-composer transition-colors focus-within:border-ui-3"

const PROMPT_INPUT_HEIGHTS = {
  /** A thread's follow-up message. */
  reply: "min-h-11",
  /** The message that starts a thread. */
  start: "min-h-18",
} as const

/** A prompt's `<textarea>`, which grows with its text inside the composer card. */
export const promptInputClass = (height: keyof typeof PROMPT_INPUT_HEIGHTS): string =>
  `w-full field-sizing-content max-h-55 resize-none bg-transparent px-4 pt-3 pb-1 text-base leading-[1.5] text-tx placeholder:text-tx-2 outline-none disabled:opacity-60 ${PROMPT_INPUT_HEIGHTS[height]}`

/** The composer card's bottom row: what the turn runs with, then the round button. */
export const composerFooterClass = "flex items-center gap-1 pl-2 pr-2 pb-2"

/** An action's error, with a button that dismisses it. */
export const threadAlertClass =
  "py-2 pl-3 pr-2 rounded-xl bg-re-bg border border-re-ui text-re-tx text-sm flex items-start justify-between gap-3"
