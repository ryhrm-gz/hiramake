import type { Html } from "effect/ui/html";
import { Button } from "effect/ui/kit";
import foldersSvg from "@tabler/icons/outline/folders.svg" with { type: "text" };
import gitBranchSvg from "@tabler/icons/outline/git-branch.svg" with { type: "text" };
import gitCommitSvg from "@tabler/icons/outline/git-commit.svg" with { type: "text" };
import moonSvg from "@tabler/icons/outline/moon.svg" with { type: "text" };
import settingsSvg from "@tabler/icons/outline/settings.svg" with { type: "text" };
import sparklesSvg from "@tabler/icons/outline/sparkles.svg" with { type: "text" };
import { defineIcon } from "../icon/Icon";
import { type SettingsCategory, SettingsPanelMessage } from "./lib/SettingsPanelModel";
import { settingsNavRowClass } from "./lib/styles";

type H = Html.H<SettingsPanelMessage>;

const CATEGORIES = [
  { id: "general", label: "一般", icon: defineIcon(settingsSvg) },
  { id: "appearance", label: "外観", icon: defineIcon(moonSvg) },
  { id: "agents", label: "エージェント", icon: defineIcon(sparklesSvg) },
  { id: "git", label: "Git 操作", icon: defineIcon(gitCommitSvg) },
  { id: "worktree", label: "Worktree", icon: defineIcon(gitBranchSvg) },
  { id: "projects", label: "プロジェクト", icon: defineIcon(foldersSvg) },
] as const satisfies ReadonlyArray<{ readonly id: SettingsCategory; readonly label: string; readonly icon: unknown }>;

export const categoryLabel = (id: SettingsCategory): string => CATEGORIES.find((category) => category.id === id)!.label;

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
          .children(icon(h), label),
      ),
    );
