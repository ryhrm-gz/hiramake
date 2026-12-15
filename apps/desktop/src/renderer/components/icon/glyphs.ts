import plusSvg from "iconoir/icons/regular/plus.svg" with { type: "text" }
import xmarkSvg from "iconoir/icons/regular/xmark.svg" with { type: "text" }
import { defineIcon } from "./Icon"

/** The "×" of every button that closes, dismisses or removes something. */
export const CloseIcon = defineIcon(xmarkSvg, { size: 14 })

/** The "+" of every button that adds something. */
export const PlusIcon = defineIcon(plusSvg, { size: 16 })
