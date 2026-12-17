import type { Html } from "effect/ui/html"
import { Button, Input } from "effect/ui/kit"
import type { Settings } from "@ade/protocol"
import { toggleSwitch } from "../kit/Toggle"
import { buttonClass, inputClass } from "../kit/lib/styles"
import { SettingsPanelMessage } from "./lib/SettingsPanelModel"
import { SettingsGroup, SettingsRow } from "./SettingsRow"
import { type TextModels, TextModelSelects } from "./TextModelSelects"

type H = Html.H<SettingsPanelMessage>

/** Shown when no folder is set; the server owns the actual default. */
export const defaultWorktreeRootLabel = "~/ryhrm-gz-ade"

/** What every section of the server's settings reads. */
export interface SettingsSectionState {
  readonly settings: Settings
  readonly connected: boolean
  /** A settings update is being saved. */
  readonly saving: boolean
}

/**
 * ```
 * section "Worktree フォルダ"
 * └─ form
 *    ├─ input  the folder
 *    ├─ p hint
 *    └─ div actions  Save, Use default
 * ```
 */
export const WorktreeFolderSection = (h: H, state: SettingsSectionState, draft: string) => {
  const { connected, saving } = state
  const worktreeRoot = state.settings.worktreeRoot
  const unchanged = draft.trim() === (worktreeRoot ?? "")
  return SettingsGroup(
    h,
    { heading: "Worktree フォルダ" },
    h.form.class("flex flex-col gap-2.5 py-4").on("submit", SettingsPanelMessage.SubmittedSettings()).children(
      Input(h, {
        props: { value: draft, disabled: saving },
        onUpdate: ({ value }) => SettingsPanelMessage.UpdatedDraft({ value }),
      })
        .attrs({
          type: "text",
          "aria-label": "Worktree フォルダ",
          placeholder: defaultWorktreeRootLabel,
          spellcheck: "false",
        })
        .class(inputClass()),
      h.p.class("text-xs text-tx-2").children(
        "新しい Worktree は ",
        h.span.class("font-mono text-xs").children("<folder>/<project>/<worktree>"),
        " として作成されます。同名のプロジェクトがある場合は別フォルダが割り当てられます。空欄にするとデフォルト（",
        h.span.class("font-mono text-xs").children(defaultWorktreeRootLabel),
        "）が使われます。既存の Worktree は移動されません。",
      ),
      h.div.class("flex gap-2").children(
        Button(h, { props: { type: "submit", disabled: !connected || saving || unchanged } })
          .class(buttonClass("primary"))
          .children(saving ? "保存中…" : "保存"),
        Button(h, {
          props: { disabled: !connected || saving || worktreeRoot === null },
          onPress: SettingsPanelMessage.ClickedUseDefault(),
        })
          .class(buttonClass("secondary"))
          .children("デフォルトに戻す"),
      ),
    ),
  )
}

/** `section "ブランチ名の自動生成"`: the model that names branches, as one setting. */
export const BranchNamingSection = (h: H, state: SettingsSectionState, models: TextModels) =>
  SettingsGroup(
    h,
    { heading: "ブランチ名の自動生成" },
    SettingsRow(
      h,
      {
        title: "命名に使うモデル",
        description: "最初に送ったプロンプトからブランチ名を付けます。",
        tallControl: true,
      },
      TextModelSelects(h, state, models, {
        key: "branch-naming",
        purpose: "命名に使う",
        value: state.settings.branchNaming,
        noneLabel: "スレッドと同じ",
        onPick: (branchNaming) => SettingsPanelMessage.ChangedBranchNaming({ branchNaming }),
      }),
    ),
  )

/** `section "コミットメッセージの自動生成"`: the model that writes commit messages, as one setting. */
export const CommitMessageSection = (h: H, state: SettingsSectionState, models: TextModels) =>
  SettingsGroup(
    h,
    { heading: "コミットメッセージの自動生成" },
    SettingsRow(
      h,
      {
        title: "メッセージを書くモデル",
        description: "ブランチのメニューからコミットするとき、変更内容からメッセージを書きます。",
        tallControl: true,
      },
      TextModelSelects(h, state, models, {
        key: "commit-message",
        purpose: "コミットメッセージに使う",
        value: state.settings.commitMessage,
        noneLabel: null,
        onPick: (commitMessage) => SettingsPanelMessage.ChangedCommitMessage({ commitMessage }),
      }),
    ),
  )

/** `section "Worktree の削除"`: whether it deletes the threads, and the branch. */
export const DeletingWorktreesSection = (h: H, state: SettingsSectionState) => {
  const disabled = !state.connected || state.saving
  return SettingsGroup(
    h,
    { heading: "Worktree の削除" },
    SettingsRow(
      h,
      {
        title: "Worktree のスレッドも削除する",
        description: "オフにすると、削除した Worktree のスレッドはプロジェクトフォルダの履歴に読み取り専用として残ります。",
        labelsControl: true,
      },
      toggleSwitch(h, {
        checked: state.settings.deleteThreadsWithWorktree,
        disabled,
        onToggle: (checked) => SettingsPanelMessage.ToggledDeleteThreads({ checked }),
      }),
    ),
    SettingsRow(
      h,
      {
        title: "Worktree のローカルブランチも削除する",
        description: "他のブランチにマージ・プッシュされていないコミットを含め、ブランチは強制削除されます。",
        labelsControl: true,
      },
      toggleSwitch(h, {
        checked: state.settings.deleteBranchWithWorktree,
        disabled,
        onToggle: (checked) => SettingsPanelMessage.ToggledDeleteBranch({ checked }),
      }),
    ),
  )
}
