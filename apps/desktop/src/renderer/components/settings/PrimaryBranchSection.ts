import type { Html } from "effect/ui/html";
import { toggleSwitch } from "../kit/Toggle";
import { SettingsPanelMessage } from "./lib/SettingsPanelModel";
import { SettingsGroup, SettingsRow } from "./SettingsRow";
import type { SettingsSectionState } from "./WorktreeSections";

type H = Html.H<SettingsPanelMessage>;

/** `section "プライマリブランチ"`: whether the server pulls each project's primary branch by itself. */
export const PrimaryBranchSection = (h: H, state: SettingsSectionState) =>
  SettingsGroup(
    h,
    { heading: "プライマリブランチ" },
    SettingsRow(
      h,
      {
        title: "リモートの変更を自動で取り込む",
        description:
          "起動時と 5 分ごと、ウィンドウに戻ったときに、各プロジェクトのデフォルトブランチ（main など）をリモートに合わせて fast-forward します。ローカルだけのコミットや未コミットの変更がある間は取り込みません。",
        labelsControl: true,
      },
      toggleSwitch(h, {
        checked: state.settings.pullPrimaryBranch,
        disabled: !state.connected || state.saving,
        onToggle: (checked) => SettingsPanelMessage.ToggledPullPrimaryBranch({ checked }),
      }),
    ),
  );
