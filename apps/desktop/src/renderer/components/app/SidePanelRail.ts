import type { Html } from "effect/ui/html"
import { Button, Toolbar } from "effect/ui/kit"
import terminal2Svg from "@tabler/icons/outline/terminal-2.svg" with { type: "text" }
import { defineIcon } from "../icon/Icon"
import { iconButtonClass } from "../kit/lib/styles"
import { withTip } from "../kit/Tip"
import { AppMessage } from "./lib/AppModel"
import { sidePanelTabs } from "./lib/SidePanelModel"

const TerminalIcon = defineIcon(terminal2Svg)

type H = Html.H<AppMessage>

/**
 * `div`: the column of tools right of the chat, under the side panel's toggle. Its width goes to the panel while
 * that is open, and the panel's own tabs take the place of its RailTools.
 */
export const SidePanelRail = (h: H, options: { readonly open: boolean; readonly terminalOpen: boolean }) =>
  h.div
    .key("side-panel-rail")
    .class(
      "shrink-0 overflow-hidden transition-[width] duration-220 ease-panel motion-reduce:transition-none",
      options.open ? "w-0" : "w-11",
    )
    .children(!options.open && RailTools(h, options.terminalOpen))

/**
 * ```
 * div tools (Toolbar)
 * ├─ div separator (under the toggle)
 * ├─ button  terminal drawer
 * └─ button  opens the panel on a tab (one per tab)
 * ```
 */
const RailTools = (h: H, terminalOpen: boolean) =>
  Toolbar(h, {
    key: "tools",
    props: { items: ["terminal", ...sidePanelTabs.map(({ value }) => value)].map((value) => ({ value })), orientation: "vertical" },
    view: (toolbar) =>
      toolbar.root(h.div.attr("aria-label", "Worktree のツール").class("w-11 flex flex-col items-center gap-1")).children(
        toolbar.separator(h.div.class("w-5 h-px mb-1 bg-ui")),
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
        sidePanelTabs.map(({ value, label, icon }) =>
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
          })
        ),
      ),
  })
