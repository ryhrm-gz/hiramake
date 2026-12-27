/**
 * Class strings for the styles several features share. Each variant is a complete set of utilities:
 * two utilities for one property on one element are resolved by stylesheet order, not by the order
 * of the class names, so add a variant here rather than overriding one from a caller.
 */

/** The ring around what has the keyboard's focus. */
export const focusRingClass = "focus-visible:outline-2 focus-visible:outline-offset-1 focus-visible:outline-bl";

/** The same inside the element's edge, for a row as wide as what scrolls or clips it. */
export const insetFocusRingClass = "focus-visible:outline-2 focus-visible:-outline-offset-2 focus-visible:outline-bl";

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
const quietIconPress = `${colorTransition} ${iconPress}`;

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
  `inline-flex items-center justify-center gap-1.5 rounded-lg border font-medium whitespace-nowrap cursor-pointer disabled:cursor-not-allowed disabled:opacity-45 ${focusRingClass} ${textPress} ${BUTTON_TONES[tone]} ${BUTTON_SIZES[size]}`;

const iconButtonBase = `inline-flex items-center justify-center rounded-lg leading-none cursor-pointer disabled:cursor-not-allowed disabled:opacity-45 ${focusRingClass} ${quietIconPress}`;

/** A borderless square button holding one icon, which fills on hover; `active` while what it toggles is on. */
export const iconButtonClass = (options: { readonly active?: boolean } = {}): string =>
  `${iconButtonBase} size-7 ${
    options.active === true ? "bg-ui text-tx" : "text-tx-2 enabled:hover:bg-ui enabled:hover:text-tx"
  }`;

const CLOSE_TONES = {
  quiet: "text-tx-2 enabled:hover:bg-ui enabled:hover:text-tx",
  /** On a red notice. */
  danger: "text-re-tx enabled:hover:bg-re-bg-2",
} as const;

/** The button at the end of a notice that closes it. It is no higher than a line of text, so the notice isn't either. */
export const closeButtonClass = (tone: keyof typeof CLOSE_TONES = "quiet"): string =>
  `${iconButtonBase} shrink-0 size-6 -my-0.5 ${CLOSE_TONES[tone]}`;

const roundIconButtonBase = `inline-flex items-center justify-center rounded-full border border-ui-2 bg-bg-2 text-tx-2 cursor-pointer enabled:hover:bg-ui enabled:hover:text-tx ${focusRingClass} ${quietIconPress}`;

/** A round button holding one icon, over what scrolls below it. */
export const floatingIconButtonClass = `${roundIconButtonBase} size-8 shadow-popup`;

/** A small one on the edge of a card. */
export const edgeIconButtonClass = `${roundIconButtonBase} size-5`;

/** A button with an icon and a label, over what scrolls below it. */
export const floatingButtonClass = `inline-flex items-center justify-center gap-1.5 h-8 pl-2.5 pr-3 rounded-full border border-ui-2 bg-bg-2 text-tx text-xs font-medium whitespace-nowrap shadow-popup cursor-pointer enabled:hover:bg-ui ${focusRingClass} ${colorTransition} ${textPress}`;

/** The pill with the kind of a subagent. */
export const subagentBadgeClass =
  "rounded-full px-1.75 py-0.5 text-2xs font-medium whitespace-nowrap bg-pu-bg-2 text-pu-tx";

/** A text input. */
export const inputClass =
  "w-full rounded-lg border border-ui-2 bg-bg text-tx px-2.5 py-1.75 text-sm focus:outline-2 focus:outline-offset-1 focus:outline-bl";

/** A button that opens a select: borderless and as wide as its value, as the app's `GhostPopupButton.swift`. */
export const selectTriggerClass = `group flex items-center text-start cursor-pointer disabled:cursor-not-allowed disabled:opacity-45 h-7 min-w-0 max-w-65 gap-1.25 rounded-lg px-2 text-sm font-medium text-tx enabled:hover:bg-ui data-popup-open:bg-ui ${focusRingClass}`;

/**
 * The card of a menu, its rows and the line between two groups of them. They look as the app's own menus do
 * (`GlassMenu/MenuParts.swift`, with the measures of `ModelMenuLayout.swift`), but for the glass: change both together.
 */
export const menuClass =
  "p-1.5 border border-ui-2 rounded-[14px] bg-bg-2 shadow-popup text-sm font-medium text-tx outline-none";
export const menuItemClass =
  "flex items-center gap-2 px-2.5 rounded-lg cursor-pointer select-none outline-none data-highlighted:bg-tx/14 data-disabled:opacity-45 data-disabled:cursor-not-allowed";
export const menuDividerClass = "shrink-0 h-px my-1 mx-2.5 bg-tx/15";

const CODE_BLOCKS = {
  card: "max-h-65 rounded-xl border border-ui",
  preview: "max-h-40 rounded-xl border border-ui",
  error: "max-h-65 rounded-xl border border-re-ui text-re-tx",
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
