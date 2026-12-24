import plusSvg from "@tabler/icons/outline/plus.svg" with { type: "text" };
import xSvg from "@tabler/icons/outline/x.svg" with { type: "text" };
import { defineIcon } from "./Icon";

/** The "×" of every button that closes, dismisses or removes something. */
export const CloseIcon = defineIcon(xSvg, { size: 14 });

/**
 * The "+" of every button that adds something. Its strokes span little more than half of the view
 * box, so it is drawn larger than the other icons to look their size.
 */
export const PlusIcon = defineIcon(plusSvg, { size: 18 });
