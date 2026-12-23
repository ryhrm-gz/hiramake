import type { Html } from "effect/ui/html";
import { type GitAction, GitActions } from "@hiramake/protocol";
import { GitOperationIcons } from "../git/GitOperationIcon";
import { GIT_OPERATION_LABELS } from "../git/lib/gitOperations";
import { SettingsPanelMessage } from "./lib/SettingsPanelModel";
import { type AvailableModels, ModelSelects } from "./ModelSelects";
import { SettingsGroup, SettingsRow } from "./SettingsRow";
import type { SettingsSectionState } from "./WorktreeSections";

type H = Html.H<SettingsPanelMessage>;

const DESCRIPTIONS = {
  commit: "変更を意味のある単位に分けてコミットします。プッシュはしません。",
  commitAndPush: "変更を意味のある単位に分けてコミットし、リモートの同じ名前のブランチへプッシュします。",
  createPullRequest: "未コミットの変更をコミットしてプッシュし、PR（GitLab では MR）を作成します。",
  resolveConflicts: "分岐元を取り込み、両側の変更の意図を読み取って競合を解決し、プッシュします。",
} as const satisfies Record<GitAction, string>;

/** `section "操作ごとのモデル"`: the model that carries out each git action, a row for each. */
export const GitActionsSection = (h: H, state: SettingsSectionState, models: AvailableModels) =>
  SettingsGroup(
    h,
    { heading: "操作ごとのモデル" },
    ...GitActions.map((action) => GitActionRow(h, state, models, action)),
  );

/** The action and what it does, over the selects of its model. */
const GitActionRow = (h: H, state: SettingsSectionState, models: AvailableModels, action: GitAction) =>
  SettingsRow(
    h,
    {
      icon: GitOperationIcons[action](h),
      title: GIT_OPERATION_LABELS[action],
      description: DESCRIPTIONS[action],
      wideControl: true,
    },
    ModelSelects(h, state, models, {
      key: `git-action:${action}`,
      purpose: `「${GIT_OPERATION_LABELS[action]}」に使う`,
      value: state.settings.gitActions[action],
      noneLabel: null,
      onPick: (model) => SettingsPanelMessage.ChangedGitActionModel({ action, model }),
    }),
  ).key(action);

/** `p`: how the actions run. */
export const GitActionsIntro = (h: H) =>
  h.p
    .class("px-2 text-xs text-tx-2")
    .children(
      "ブランチのメニューから選んだ操作は、ここで選んだモデルが新しいスレッドで実行します。コマンドの実行に承認が要るかどうかは、エージェントの権限モードに従います。プッシュとマージはモデルを使わず、git をそのまま実行します。",
    );
