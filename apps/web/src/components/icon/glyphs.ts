import xSvg from "@hiramake/design/icons/close.svg" with { type: "text" };
import { defineIcon } from "./Icon";

/** The "×" of every button that closes, dismisses or removes something. */
export const CloseIcon = defineIcon(xSvg, { size: 14 });
