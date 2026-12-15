/**
 * Class strings for the styles several features share. Each variant is a complete set of utilities:
 * two utilities for one property on one element are resolved by stylesheet order, not by the order
 * of the class names, so add a variant here rather than overriding one from a caller.
 */

const focusRing = "focus-visible:outline-2 focus-visible:outline-offset-1 focus-visible:outline-bl"

const BUTTON_TONES = {
  primary: "border-bl bg-bl text-bg",
  secondary: "border-ui-2 bg-ui text-tx",
  allow: "border-gr-ui bg-gr-bg-2 text-gr-tx",
  allowAlways: "border-bl bg-bl-bg-2 text-bl-tx",
  danger: "border-re-ui bg-re-bg-2 text-re-tx",
} as const
export type ButtonTone = keyof typeof BUTTON_TONES

const BUTTON_SIZES = {
  md: "px-3 py-1.75 text-sm",
  sm: "px-2.5 py-1 text-xs",
  xs: "px-2 py-0.75 text-2xs",
} as const
export type ButtonSize = keyof typeof BUTTON_SIZES

/** A filled button. */
export const buttonClass = (tone: ButtonTone, size: ButtonSize = "md"): string =>
  `inline-flex items-center justify-center gap-1.5 rounded-md border font-medium whitespace-nowrap cursor-pointer enabled:hover:brightness-110 disabled:cursor-not-allowed disabled:opacity-45 ${focusRing} ${BUTTON_TONES[tone]} ${BUTTON_SIZES[size]}`

/** A borderless button that fills on hover, for the title bar and the sidebar; `active` while what it toggles is on. */
const quietButton = (active: boolean): string =>
  `inline-flex items-center justify-center rounded-md border leading-none cursor-pointer enabled:hover:bg-bg-2 disabled:cursor-not-allowed disabled:opacity-45 focus-visible:outline-2 focus-visible:outline-offset-1 focus-visible:outline-ui ${
    active ? "border-ui bg-bg-2 text-tx" : "border-transparent text-tx-2"
  }`

const ICON_BUTTON_SIZES = {
  md: "size-6 text-base",
  sm: "size-5 text-sm",
} as const

/** A square quiet button holding one glyph. */
export const iconButtonClass = (
  options: { readonly active?: boolean; readonly size?: keyof typeof ICON_BUTTON_SIZES } = {},
): string => `${quietButton(options.active === true)} ${ICON_BUTTON_SIZES[options.size ?? "md"]}`

/** A quiet button with a text label. */
export const quietButtonClass = (active = false): string =>
  `${quietButton(active)} h-6 gap-1.25 px-2 text-xs font-medium whitespace-nowrap`

const BADGE_TONES = {
  neutral: "bg-ui text-tx-2",
  running: "bg-bl-bg-2 text-bl-tx",
  completed: "bg-gr-bg-2 text-gr-tx",
  idle: "bg-gr-bg-2 text-gr-tx",
  error: "bg-re-bg-2 text-re-tx",
  approval: "bg-ye-bg-2 text-ye-tx",
  subagent: "bg-pu-bg-2 text-pu-tx",
} as const
export type BadgeTone = keyof typeof BADGE_TONES

/** A pill with a status word in it. */
export const badgeClass = (tone: BadgeTone = "neutral"): string =>
  `rounded-full px-1.75 py-0.5 text-2xs font-semibold lowercase whitespace-nowrap ${BADGE_TONES[tone]}`

/** A pill with a provider's logo and name, which keeps its capitals. */
export const providerBadgeClass = "shrink-0 rounded-full bg-ui px-1.75 py-0.5 text-2xs font-medium text-tx-2"

const FIELD_SIZES = {
  md: "px-2.5 py-1.75 text-sm",
  sm: "px-2 py-1.25 text-xs",
} as const
export type FieldSize = keyof typeof FIELD_SIZES

const field = (size: FieldSize): string =>
  `rounded-md border border-ui bg-bg text-tx focus:outline-2 focus:outline-offset-1 focus:outline-bl ${FIELD_SIZES[size]}`

/** A text input. */
export const inputClass = (size: FieldSize = "md"): string => `w-full ${field(size)}`

/** A prompt's `<textarea>`. */
export const promptInputClass = `${inputClass()} min-h-17 max-h-55 leading-[1.45]`

/** A button that opens a select. It fills its field unless it is `sm`, which fits its value. */
export const selectTriggerClass = (size: FieldSize = "md"): string =>
  `group flex items-center gap-2 text-start cursor-pointer disabled:cursor-not-allowed disabled:opacity-50 ${
    size === "sm" ? "max-w-65" : "w-full"
  } ${field(size)}`

const CODE_BLOCKS = {
  card: "max-h-65 rounded-md border border-ui",
  preview: "max-h-40 rounded-md border border-ui",
  error: "max-h-65 rounded-md border border-re-ui text-re-tx",
  /** Inside a frame that draws its own border. */
  embedded: "max-h-65",
} as const

/** A `<pre>` of wrapped, scrolling code or output. */
export const codeBlockClass = (variant: keyof typeof CODE_BLOCKS = "card"): string =>
  `overflow-y-auto bg-bg px-2.5 py-2 font-mono text-xs leading-[1.4] whitespace-pre-wrap wrap-anywhere ${CODE_BLOCKS[variant]}`
