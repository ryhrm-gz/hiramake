import type { Language } from "@hiramake/i18n";
import type { View } from "effect/ui";
import type { Html } from "effect/ui/html";
import { t } from "../../services/AppLanguage";
import chevronDownSvg from "@hiramake/design/icons/chevron-down.svg" with { type: "text" };
import chevronLeftSvg from "@hiramake/design/icons/chevron-left.svg" with { type: "text" };
import chevronRightSvg from "@hiramake/design/icons/chevron-right.svg" with { type: "text" };
import chevronUpSvg from "@hiramake/design/icons/chevron-up.svg" with { type: "text" };
import keyboardSvg from "@hiramake/design/icons/keyboard.svg" with { type: "text" };
import { Icon } from "../icon/Icon";
import { PressTerminalKeys, type TerminalKey } from "./lib/terminalKeys";

/**
 * The keys that a phone's keyboard lacks, above it.
 *
 * ```
 * div toolbar  PressTerminalKeys
 * └─ button (one for each key)
 * ```
 */
export const TerminalKeys = <M>(
  h: Html.H<M>,
  { terminalId, language }: { readonly terminalId: string; readonly language: Language | undefined },
) => {
  const tr = t(language);
  const icon = (svg: string) => Icon(h, svg, { size: 16 });
  return h.div
    .key("keys")
    .attrs({ role: "toolbar", "aria-label": tr("terminal.keys") })
    .class(
      "shrink-0 flex items-stretch h-11 px-1 border-t border-ui bg-bg-2 text-sm text-tx select-none touch-manipulation",
    )
    .onMount(PressTerminalKeys({ terminalId }))
    .children(
      TerminalKeyButton(h, "escape", "esc", "esc"),
      TerminalKeyButton(h, "tab", "tab", "tab"),
      TerminalKeyButton(h, "control", "ctrl", "ctrl"),
      TerminalKeyButton(h, "left", tr("terminal.keyLeft"), icon(chevronLeftSvg)),
      TerminalKeyButton(h, "up", tr("terminal.keyUp"), icon(chevronUpSvg)),
      TerminalKeyButton(h, "down", tr("terminal.keyDown"), icon(chevronDownSvg)),
      TerminalKeyButton(h, "right", tr("terminal.keyRight"), icon(chevronRightSvg)),
      TerminalKeyButton(h, "hide", tr("terminal.hideKeyboard"), icon(keyboardSvg)),
    );
};

/** `button`: its mount has the control key say whether it is held. */
const TerminalKeyButton = <M>(h: Html.H<M>, key: TerminalKey, label: string, content: View.Input<M>) =>
  h.button
    .key(key)
    .attrs({ type: "button", "data-key": key, "aria-label": label })
    .class("flex-1 min-w-0 flex items-center justify-center rounded-lg active:bg-ui aria-pressed:bg-ui-2")
    .children(content);
