import { WindowBridge } from "@hiramake/protocol/window";

/**
 * Whether the page is shown by the app on a phone, which says so on the page's root before it loads
 * (`Page.swift` in `apps/ios`). It has room for one pane, and no keyboard of its own.
 */
export const onPhone = (): boolean =>
  typeof document !== "undefined" &&
  document.documentElement?.dataset?.[WindowBridge.dataset.device] === WindowBridge.phoneDevice;
