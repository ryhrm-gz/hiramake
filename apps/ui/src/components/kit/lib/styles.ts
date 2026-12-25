/**
 * Class strings for the styles several features share. Each variant is a complete set of utilities:
 * two utilities for one property on one element are resolved by stylesheet order, not by the order
 * of the class names, so add a variant here rather than overriding one from a caller.
 */

const focusRing = "focus-visible:outline-2 focus-visible:outline-offset-1 focus-visible:outline-bl";

/**
 * A press takes 80ms and its release 150ms; a hover's color comes in over 120ms and leaves over 200ms. A button that
 * gets disabled changes at once.
 */
const pressTiming =
  "ease-[var(--ease-smooth-out),ease,ease] duration-[150ms,200ms,200ms] enabled:not-active:hover:duration-[150ms,120ms,120ms] enabled:active:duration-[80ms,120ms,120ms] disabled:transition-none";

/** For a button whose colors change on hover. */
const colorTransition = `transition-[scale,background-color,color] ${pressTiming}`;

/** For a filled button, which fades on hover. */
const fadeTransition = `transition-[scale,opacity] ${pressTiming}`;

/** A button with text dips a little under the pointer, and one with only an icon, being smaller, a little more. */
const textPress = "motion-safe:enabled:active:scale-97";
const iconPress = "motion-safe:enabled:active:scale-95";

/** The press and hover of a quiet button holding one icon. */
export const quietIconPressClass = `${colorTransition} ${iconPress}`;

const BUTTON_TONES = {
  primary: `border-tx bg-tx text-bg enabled:hover:opacity-85 ${fadeTransition}`,
  secondary: `border-ui-2 bg-ui text-tx enabled:hover:bg-ui-2 ${colorTransition}`,
  danger: `border-re-ui bg-transparent text-re-tx enabled:hover:bg-re-bg ${colorTransition}`,
} as const;
type ButtonTone = keyof typeof BUTTON_TONES;

const BUTTON_SIZES = {
  md: "px-3 py-1.75 text-sm",
  xs: "px-2 py-0.75 text-2xs",
} as const;
type ButtonSize = keyof typeof BUTTON_SIZES;

/** A button with a text label. */
export const buttonClass = (tone: ButtonTone, size: ButtonSize = "md"): string =>
  `inline-flex items-center justify-center gap-1.5 rounded-lg border font-medium whitespace-nowrap cursor-pointer disabled:cursor-not-allowed disabled:opacity-45 ${focusRing} ${textPress} ${BUTTON_TONES[tone]} ${BUTTON_SIZES[size]}`;

/** A borderless square button holding one icon, which fills on hover; `active` while what it toggles is on. */
export const iconButtonClass = (options: { readonly active?: boolean } = {}): string =>
  `inline-flex items-center justify-center size-7 rounded-md leading-none cursor-pointer disabled:cursor-not-allowed disabled:opacity-45 ${focusRing} ${quietIconPressClass} ${
    options.active === true ? "bg-ui text-tx" : "text-tx-2 enabled:hover:bg-ui enabled:hover:text-tx"
  }`;

/** A round button holding one icon, over what scrolls below it. */
export const floatingIconButtonClass = `inline-flex items-center justify-center size-8 rounded-full border border-ui-2 bg-bg-2 text-tx-2 shadow-popup cursor-pointer enabled:hover:bg-ui enabled:hover:text-tx ${focusRing} ${quietIconPressClass}`;

/** A button with an icon and a label, over what scrolls below it. */
export const floatingButtonClass = `inline-flex items-center justify-center gap-1.5 h-8 pl-2.5 pr-3 rounded-full border border-ui-2 bg-bg-2 text-tx text-xs font-medium whitespace-nowrap shadow-popup cursor-pointer enabled:hover:bg-ui ${focusRing} ${colorTransition} ${textPress}`;

/** The pill that says a subagent did it. */
export const subagentBadgeClass =
  "rounded-full px-1.75 py-0.5 text-2xs font-medium lowercase whitespace-nowrap bg-pu-bg-2 text-pu-tx";

/** A text input. */
export const inputClass =
  "w-full rounded-lg border border-ui-2 bg-bg text-tx px-2.5 py-1.75 text-sm focus:outline-2 focus:outline-offset-1 focus:outline-bl";

/** A button that opens a select: borderless and as wide as its value. */
export const selectTriggerClass = `group flex items-center text-start cursor-pointer disabled:cursor-not-allowed disabled:opacity-50 h-7 min-w-0 max-w-65 gap-1 rounded-md px-2 text-xs text-tx-2 enabled:hover:bg-ui enabled:hover:text-tx ${focusRing}`;

const CODE_BLOCKS = {
  card: "max-h-65 rounded-lg border border-ui",
  preview: "max-h-40 rounded-lg border border-ui",
  error: "max-h-65 rounded-lg border border-re-ui text-re-tx",
  /** Inside a frame that draws its own border. */
  embedded: "max-h-65",
} as const;

/** A `<pre>` of wrapped, scrolling code or output. */
export const codeBlockClass = (variant: keyof typeof CODE_BLOCKS = "card"): string =>
  `overflow-y-auto bg-bg px-2.5 py-2 font-mono text-xs leading-[1.4] whitespace-pre-wrap wrap-anywhere ${CODE_BLOCKS[variant]}`;

/** Fades a kit dialog in and out. */
export const fadeClass =
  "transition-opacity duration-250 ease-smooth-out data-ending-style:duration-150 data-starting-style:opacity-0 data-ending-style:opacity-0";

/**
 * Grows a kit menu or select popup out of its trigger as it opens, and fades it, faster, as it closes, unless the
 * keyboard did it. Draw what is in it for as long as it is `mounted`, or it closes empty.
 */
export const popupMotionClass =
  "origin-(--transform-origin) transition-[opacity,scale] duration-250 ease-smooth-out data-ending-style:duration-150 motion-reduce:transition-none data-instant:transition-none data-starting-style:opacity-0 data-starting-style:scale-97 data-ending-style:opacity-0 data-ending-style:scale-99";
