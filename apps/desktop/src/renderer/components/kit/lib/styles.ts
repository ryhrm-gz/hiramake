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
export type ButtonTone = keyof typeof BUTTON_TONES;

const BUTTON_SIZES = {
  md: "px-3 py-1.75 text-sm",
  sm: "px-2.5 py-1 text-xs",
  xs: "px-2 py-0.75 text-2xs",
} as const;
export type ButtonSize = keyof typeof BUTTON_SIZES;

/** A button with a text label. */
export const buttonClass = (tone: ButtonTone, size: ButtonSize = "md"): string =>
  `inline-flex items-center justify-center gap-1.5 rounded-lg border font-medium whitespace-nowrap cursor-pointer disabled:cursor-not-allowed disabled:opacity-45 ${focusRing} ${textPress} ${BUTTON_TONES[tone]} ${BUTTON_SIZES[size]}`;

/** The composer's round button, holding one icon: it sends the draft or stops the turn. */
export const roundButtonClass = `inline-flex items-center justify-center shrink-0 size-7 rounded-full bg-tx text-bg cursor-pointer enabled:hover:opacity-85 disabled:cursor-not-allowed disabled:bg-ui-2 disabled:text-tx-2 ${focusRing} ${fadeTransition} ${iconPress}`;

/** A round button with a soft fill and one icon, such as the composer's "+". */
export const roundFilledButtonClass = `inline-flex items-center justify-center shrink-0 size-7 rounded-full bg-ui text-tx cursor-pointer enabled:hover:bg-ui-2 disabled:cursor-not-allowed disabled:opacity-45 ${focusRing} ${quietIconPressClass}`;

/** A borderless button that fills on hover, for the title bar and the sidebar; `active` while what it toggles is on. */
const quietButton = (active: boolean): string =>
  `inline-flex items-center justify-center rounded-md leading-none cursor-pointer disabled:cursor-not-allowed disabled:opacity-45 ${focusRing} ${quietIconPressClass} ${
    active ? "bg-ui text-tx" : "text-tx-2 enabled:hover:bg-ui enabled:hover:text-tx"
  }`;

const ICON_BUTTON_SIZES = {
  md: "size-7",
  sm: "size-5",
} as const;

/** A square quiet button holding one icon. */
export const iconButtonClass = (
  options: { readonly active?: boolean; readonly size?: keyof typeof ICON_BUTTON_SIZES } = {},
): string => `${quietButton(options.active === true)} ${ICON_BUTTON_SIZES[options.size ?? "md"]}`;

/** A round button with a border and one icon, over the content it closes. */
export const roundQuietButtonClass = `inline-flex items-center justify-center size-7 rounded-full border border-ui-2 bg-bg-2 text-tx-2 cursor-pointer hover:bg-ui hover:text-tx ${focusRing} ${quietIconPressClass}`;

const BADGE_TONES = {
  neutral: "bg-ui text-tx-2",
  running: "bg-bl-bg-2 text-bl-tx",
  completed: "bg-gr-bg-2 text-gr-tx",
  idle: "bg-gr-bg-2 text-gr-tx",
  error: "bg-re-bg-2 text-re-tx",
  approval: "bg-ye-bg-2 text-ye-tx",
  subagent: "bg-pu-bg-2 text-pu-tx",
} as const;
export type BadgeTone = keyof typeof BADGE_TONES;

/** A pill with a status word in it. */
export const badgeClass = (tone: BadgeTone = "neutral"): string =>
  `rounded-full px-1.75 py-0.5 text-2xs font-medium lowercase whitespace-nowrap ${BADGE_TONES[tone]}`;

const FIELD_SIZES = {
  md: "px-2.5 py-1.75 text-sm",
  sm: "px-2 py-1.25 text-xs",
} as const;
export type FieldSize = keyof typeof FIELD_SIZES;

const field = (size: FieldSize): string =>
  `rounded-lg border border-ui-2 bg-bg text-tx focus:outline-2 focus:outline-offset-1 focus:outline-bl ${FIELD_SIZES[size]}`;

/** A text input. */
export const inputClass = (size: FieldSize = "md"): string => `w-full ${field(size)}`;

const SELECT_TRIGGERS = {
  /** Fills a form's field. */
  field: `w-full gap-2 ${field("md")}`,
  /** As wide as its value, at the end of a settings row. */
  inline: `max-w-65 gap-1.5 ${field("md")}`,
  /** Borderless and as wide as its value, for the composer. */
  quiet: `h-7 min-w-0 max-w-65 gap-1 rounded-md px-2 text-xs text-tx-2 enabled:hover:bg-ui enabled:hover:text-tx ${focusRing}`,
} as const;
export type SelectTriggerVariant = keyof typeof SELECT_TRIGGERS;

/** A button that opens a select. */
export const selectTriggerClass = (variant: SelectTriggerVariant = "field"): string =>
  `group flex items-center text-start cursor-pointer disabled:cursor-not-allowed disabled:opacity-50 ${SELECT_TRIGGERS[variant]}`;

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

/** Fades a part of a kit dialog in and out, in step with `dialogPopupClass`. */
export const fadeClass =
  "transition-opacity duration-250 ease-smooth-out data-ending-style:duration-150 data-starting-style:opacity-0 data-ending-style:opacity-0";

/** Grows a kit dialog's popup from its center as it opens, and shrinks it back, faster, as it closes. */
export const dialogPopupClass =
  "transition-[opacity,scale] duration-250 ease-smooth-out data-ending-style:duration-150 data-starting-style:opacity-0 data-ending-style:opacity-0 motion-safe:data-starting-style:scale-96 motion-safe:data-ending-style:scale-96";

/**
 * Grows a kit menu or select popup out of its trigger as it opens, and fades it, faster, as it closes, unless the
 * keyboard did it. Draw what is in it for as long as it is `mounted`, or it closes empty.
 */
export const popupMotionClass =
  "origin-(--transform-origin) transition-[opacity,scale] duration-250 ease-smooth-out data-ending-style:duration-150 motion-reduce:transition-none data-instant:transition-none data-starting-style:opacity-0 data-starting-style:scale-97 data-ending-style:opacity-0 data-ending-style:scale-99";

/**
 * Opens and closes a kit `Collapsible`'s panel by its height. It clips a little outside its box, so the focus ring of
 * a row as wide as the panel stays whole. Lay the rows out in an element of their own inside it: as a flex container
 * it would squeeze them as it closes.
 */
export const collapsePanelClass =
  "min-h-0 overflow-clip [overflow-clip-margin:2px] transition-[height,opacity,filter] duration-250 ease-smooth-out motion-reduce:transition-none not-data-starting-style:not-data-ending-style:h-(--collapsible-panel-height) data-starting-style:h-0 data-starting-style:opacity-0 data-starting-style:blur-[2px] data-ending-style:h-0 data-ending-style:opacity-0 data-ending-style:blur-[2px]";
