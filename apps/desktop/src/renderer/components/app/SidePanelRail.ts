import type { Component } from "effect/ui";
import type { Html } from "effect/ui/html";
import { Button, Toolbar } from "effect/ui/kit";
import terminal2Svg from "@tabler/icons/outline/terminal-2.svg" with { type: "text" };
import { defineIcon } from "../icon/Icon";
import { iconButtonClass } from "../kit/lib/styles";
import { withTip } from "../kit/Tip";
import { RunningTerminalBadgeNoDeps } from "../terminal/RunningTerminalBadge";
import { AppMessage } from "./lib/AppModel";
import { sidePanelTabs } from "./lib/SidePanelModel";

const TerminalIcon = defineIcon(terminal2Svg);

type H = Html.H<AppMessage>;
type ToolbarParts = Component.Headless.Parts<typeof Toolbar>;

interface RailOptions {
  /** The side panel is docked beside the rail. */
  readonly open: boolean;
  readonly terminalOpen: boolean;
  /** The shown worktree's folder. */
  readonly path: string;
  readonly connected: boolean;
}

/**
 * The column of tools right of the chat, under the side panel's toggle. While the panel is open its own tabs take
 * the place of the buttons that open it, and only the terminal's is left.
 *
 * ```
 * div side-panel-rail (Toolbar)
 * ├─ div separator (under the toggle, while the panel is closed)
 * ├─ PanelTabButton (one per tab, while the panel is closed)
 * └─ TerminalButton (at the bottom, where the drawer opens)
 * ```
 */
export const SidePanelRail = (h: H, options: RailOptions) => {
  const tabs = options.open ? [] : sidePanelTabs;
  return Toolbar(h, {
    key: "side-panel-rail",
    props: { items: [...tabs.map(({ value }) => ({ value })), { value: "terminal" }], orientation: "vertical" },
    view: (toolbar) =>
      toolbar
        .root(
          h.div.attr("aria-label", "Worktree のツール").class("shrink-0 w-11 pb-2 flex flex-col items-center gap-1"),
        )
        .children(
          !options.open && toolbar.separator(h.div.class("w-5 h-px mb-1 bg-ui")),
          tabs.map((tab) => PanelTabButton(h, toolbar, tab)),
          TerminalButton(h, toolbar, options),
        ),
  });
};

/** `button`: opens the side panel on a tab. */
const PanelTabButton = (h: H, toolbar: ToolbarParts, { value, label, icon }: (typeof sidePanelTabs)[number]) =>
  withTip(h, {
    key: value,
    label,
    side: "left",
    trigger: Button(h, {
      element: toolbar.button({ element: h.button, value }),
      onPress: AppMessage.SelectedSidePanelTab({ tab: value }),
    })
      .attr("aria-label", label)
      .class(iconButtonClass())
      .children(icon(h)),
  });

/** `div`: the button that opens and closes the terminal drawer, with a RunningTerminalBadge on its corner. */
const TerminalButton = (h: H, toolbar: ToolbarParts, { terminalOpen, path, connected }: RailOptions) =>
  h.div
    .key("terminal")
    .class("relative flex mt-auto")
    .children(
      withTip(h, {
        key: "terminal",
        label: "ターミナル (Ctrl+` / Cmd+J)",
        side: "left",
        describesTrigger: true,
        trigger: Button(h, {
          element: toolbar.button({ element: h.button, value: "terminal" }),
          onPress: AppMessage.ToggledTerminal(),
        })
          .attr("aria-label", "ターミナル")
          .attr("aria-expanded", terminalOpen ? "true" : "false")
          .class(iconButtonClass({ active: terminalOpen }))
          .children(TerminalIcon(h)),
      }),
      RunningTerminalBadgeNoDeps(h, { key: path, props: { path, connected } }),
    );
