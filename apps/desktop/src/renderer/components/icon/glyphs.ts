import plusSvg from "iconoir/icons/regular/plus.svg" with { type: "text" }
import xmarkSvg from "iconoir/icons/regular/xmark.svg" with { type: "text" }
import { defineIcon } from "./Icon"

/** The "×" of every button that closes, dismisses or removes something. */
export const CloseIcon = defineIcon(xmarkSvg, { size: 14 })

/**
 * The "+" of every button that adds something. Its strokes span only half of the view box, so it is
 * drawn larger than the other icons to look their size, with the stroke thinned to match their 1px.
 */
export const PlusIcon = defineIcon(plusSvg, { size: 22, strokeWidth: 1.1 })
