import type { Html } from "effect/ui/html"
import { Button } from "effect/ui/kit"
import gitBranchSvg from "iconoir/icons/regular/git-branch.svg" with { type: "text" }
import halfMoonSvg from "iconoir/icons/regular/half-moon.svg" with { type: "text" }
import settingsSvg from "iconoir/icons/regular/settings.svg" with { type: "text" }
import sparksSvg from "iconoir/icons/regular/sparks.svg" with { type: "text" }
import { defineIcon } from "../icon/Icon"
import { type SettingsCategory, SettingsPanelMessage } from "./lib/SettingsPanelModel"
import { settingsNavRowClass } from "./lib/styles"

type H = Html.H<SettingsPanelMessage>

const CATEGORIES = [
  { id: "general", label: "一般", icon: defineIcon(settingsSvg) },
  { id: "appearance", label: "外観", icon: defineIcon(halfMoonSvg) },
  { id: "agents", label: "エージェント", icon: defineIcon(sparksSvg) },
  { id: "worktree", label: "Worktree", icon: defineIcon(gitBranchSvg) },
] as const satisfies ReadonlyArray<{ readonly id: SettingsCategory; readonly label: string; readonly icon: unknown }>

export const categoryLabel = (id: SettingsCategory): string => CATEGORIES.find((category) => category.id === id)!.label

/** `nav`: a row per category, filled while it is the one shown. */
export const SettingsNav = (h: H, active: SettingsCategory) =>
  h.nav
    .attr("aria-label", "設定のカテゴリ")
    .class("w-56 shrink-0 flex flex-col gap-0.5 overflow-y-auto border-r border-ui bg-side p-2.5")
    .children(
      CATEGORIES.map(({ id, label, icon }) =>
        Button(h, { onPress: SettingsPanelMessage.SelectedCategory({ category: id }) })
          .key(id)
          .attr("aria-current", id === active ? "page" : undefined)
          .class(settingsNavRowClass(id === active))
          .children(icon(h), label)
      ),
    )
