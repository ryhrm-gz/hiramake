import type { View } from "effect/ui";
import type { Html } from "effect/ui/html";
import { Button } from "effect/ui/kit";
import { LeftPanelIcon } from "../icon/glyphs";
import { iconButtonClass } from "../kit/lib/styles";
import { withTip } from "../kit/Tip";
import { AppMessage } from "./lib/AppModel";

type H = Html.H<AppMessage>;

/**
 * The sidebar's place at the window's left edge. Docked, it takes its width from the main pane; closed, it
 * waits outside the window, and floats over the main pane once the pointer is at the edge, until it is
 * elsewhere in the window. It floats as a card under the title bar, so it never covers the tabs there. The
 * sidebar stays mounted throughout, so it keeps its scroll position.
 *
 * ```
 * div sidebar-dock (the animated width)
 * ├─ SidebarBackdrop (while the pointer holds it out)
 * ├─ SidebarEdge (while it is not docked)
 * ├─ div frame (the full width, slid in and out)
 * │  ├─ div titlebar (while it is docked)
 * │  └─ options.sidebar
 * └─ SidebarToggle
 * ```
 */
export const SidebarDock = <R>(
  h: H,
  options: {
    readonly open: boolean;
    readonly peeking: boolean;
    readonly floating: boolean;
    readonly sidebar: View.Node<AppMessage, R>;
  },
) => {
  const { open, peeking, floating } = options;
  return h.div
    .class(
      "relative z-10 shrink-0 transition-[width] ease-smooth-out motion-reduce:transition-none",
      open ? "w-65 duration-400" : "w-0 duration-350",
    )
    .children(
      peeking && SidebarBackdrop(h),
      !open && SidebarEdge(h, floating),
      h.div
        .key("frame")
        .attr("data-testid", "sidebar-frame")
        // Hidden once it has slid out, so nothing in it can take the focus.
        .class(
          "absolute w-65 flex flex-col overflow-clip border-ui bg-side transition-[translate,left,bottom,border-radius,visibility,box-shadow] ease-smooth-out motion-reduce:transition-none",
          // The card starts lower by the strip it loses, so the rows in the sidebar stay at their height.
          open
            ? "top-0 bottom-0 left-0 border-r"
            : "top-[calc(var(--titlebar-height)-1px)] bottom-2 left-2 border rounded-xl",
          open
            ? "translate-x-0 duration-400"
            : floating
              ? "translate-x-0 shadow-menu duration-400"
              : "-translate-x-[calc(100%+8px)] invisible duration-350",
        )
        .children(open && h.div.key("titlebar").class("titlebar"), options.sidebar),
      SidebarToggle(h, open),
    );
};

/**
 * Covers the rest of the app, unseen, and sends the sidebar away once the pointer is on it. The sidebar's own
 * `pointerleave` would not do: it also fires when the pointer slips out of the window, where it should stay.
 */
const SidebarBackdrop = (h: H) =>
  h.div
    .key("backdrop")
    .attr("data-testid", "sidebar-backdrop")
    // The app's root is a size container, so `fixed` is as large as the app.
    .class("fixed inset-0")
    .on("pointerenter", AppMessage.LeftSidebar());

/**
 * The strip that brings the closed sidebar in, under the title bar. It grows over the sidebar's place at once, so
 * a pointer faster than the slide, or in the gap around the card, is still on it.
 */
const SidebarEdge = (h: H, floating: boolean) =>
  h.div
    .key("edge")
    .attr("data-testid", "sidebar-edge")
    .class("absolute top-(--titlebar-height) bottom-0 left-0", floating ? "w-67" : "w-2")
    .on("pointerenter", ({ pointerType }) => (pointerType === "touch" ? undefined : AppMessage.EnteredSidebarEdge()));

/** Opens and closes the sidebar. It stays at the window's top left corner, right of the window's buttons in the app. */
const SidebarToggle = (h: H, open: boolean) =>
  h.div
    .key("toggle")
    .class("titlebar absolute top-0 left-0 pl-[calc(8px+var(--titlebar-inset-start))] flex items-center")
    .children(
      withTip(h, {
        key: "sidebar",
        label: open ? "サイドバーを閉じる" : "サイドバーを開く",
        trigger: Button(h, { onPress: AppMessage.ToggledSidebar() })
          .attr("aria-label", "サイドバー")
          .attr("aria-expanded", open ? "true" : "false")
          .class(iconButtonClass())
          .children(LeftPanelIcon(h)),
      }),
    );
