import plusSvg from "iconoir/icons/regular/plus.svg" with { type: "text" }
import xmarkSvg from "iconoir/icons/regular/xmark.svg" with { type: "text" }
import { defineIcon } from "./Icon"

/** The "×" of every button that closes, dismisses or removes something. */
export const CloseIcon = defineIcon(xmarkSvg, { size: 14 })

/** The window with a panel at its left edge: Iconoir's `sidebar-expand` without its arrow. */
export const LeftPanelIcon = defineIcon(
  '<svg width="24px" height="24px" viewBox="0 0 24 24" fill="none" xmlns="http://www.w3.org/2000/svg" color="#000000" stroke-width="1.5"><path d="M19 21L5 21C3.89543 21 3 20.1046 3 19L3 5C3 3.89543 3.89543 3 5 3L19 3C20.1046 3 21 3.89543 21 5L21 19C21 20.1046 20.1046 21 19 21Z" stroke="currentColor" stroke-width="1.5" stroke-linecap="round" stroke-linejoin="round"></path><path d="M9.5 21V3" stroke="currentColor" stroke-width="1.5" stroke-linecap="round" stroke-linejoin="round"></path></svg>',
)

/** The window with a panel at its right edge: Iconoir's `sidebar-expand`, mirrored and without its arrow. */
export const RightPanelIcon = defineIcon(
  '<svg width="24px" height="24px" viewBox="0 0 24 24" fill="none" xmlns="http://www.w3.org/2000/svg" color="#000000" stroke-width="1.5"><path d="M19 21L5 21C3.89543 21 3 20.1046 3 19L3 5C3 3.89543 3.89543 3 5 3L19 3C20.1046 3 21 3.89543 21 5L21 19C21 20.1046 20.1046 21 19 21Z" stroke="currentColor" stroke-width="1.5" stroke-linecap="round" stroke-linejoin="round"></path><path d="M14.5 21V3" stroke="currentColor" stroke-width="1.5" stroke-linecap="round" stroke-linejoin="round"></path></svg>',
)

/**
 * The "+" of every button that adds something. Its strokes span only half of the view box, so it is
 * drawn larger than the other icons to look their size, with the stroke thinned to match their 1px.
 */
export const PlusIcon = defineIcon(plusSvg, { size: 22, strokeWidth: 1.1 })
