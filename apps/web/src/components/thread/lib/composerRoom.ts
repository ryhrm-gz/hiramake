import { WindowBridge } from "@hiramake/protocol/window";

/**
 * What the app tells of the composer of the tab `id` goes by CSS variables on the page's root, one for each composer
 * that is shown, as several panes can have one (`PageBridge.swift`). A variable's name ends with the id's bytes in hex,
 * as an id can have anything in it.
 */
const suffix = (id: string): string =>
  Array.from(new TextEncoder().encode(id), (byte) => byte.toString(16).padStart(2, "0")).join("");

/** How high the composer of the tab `id` is. Until the app has said so, as high as an empty one. */
export const composerHeightCss = (id: string): string =>
  `var(${WindowBridge.cssVars.composerHeight}-${suffix(id)}, var(${WindowBridge.cssVars.composerHeight}))`;

/** How much the app takes at the end of the line below it, for what is used of the user's plan. */
export const usageWidthCss = (id: string): string => `var(${WindowBridge.cssVars.usageWidth}-${suffix(id)}, 0px)`;
