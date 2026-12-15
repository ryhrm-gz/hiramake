import type { Html } from "effect/ui/html"
import { Button, Input } from "effect/ui/kit"
import type { Settings } from "@ade/protocol"
import { checkbox } from "../kit/Check"
import { SettingsPanelMessage } from "./lib/SettingsPanelModel"
import { buttonClass, inputClass } from "../kit/lib/styles"

const checkboxRowClass = "flex items-start gap-2 text-sm cursor-pointer"

type H = Html.H<SettingsPanelMessage>

/** Shown when no folder is set; the server owns the actual default. */
export const defaultWorktreeRootLabel = "~/ryhrm-gz-ade"

/** What every settings section reads. */
export interface SettingsSectionState {
  readonly settings: Settings
  readonly connected: boolean
  /** A settings update is being saved. */
  readonly saving: boolean
}

/**
 * ```
 * h3 "Worktree folder"
 * p hint
 * form
 * ├─ input  the folder
 * └─ div actions  Save, Use default
 * ```
 */
export const WorktreeFolderSection = (h: H, state: SettingsSectionState, draft: string) => {
  const { connected, saving } = state
  const worktreeRoot = state.settings.worktreeRoot
  const unchanged = draft.trim() === (worktreeRoot ?? "")
  return [
    h.h3.class("text-sm font-semibold").children("Worktree フォルダ"),
    h.p.class("text-xs text-tx-2").children(
      "新しい Worktree は ",
      h.span.class("font-mono text-xs").children("<folder>/<project>/<branch>"),
      " として作成されます。同名のプロジェクトがある場合は別フォルダが割り当てられます。空欄にするとデフォルト（",
      h.span.class("font-mono text-xs").children(defaultWorktreeRootLabel),
      "）が使われます。既存の Worktree は移動されません。",
    ),
    h.form.class("flex flex-col gap-2").on("submit", SettingsPanelMessage.SubmittedSettings()).children(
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
  ]
}

/** `h3 "Deleting worktrees"` and its two checkboxes: delete threads, delete the branch. */
export const DeletingWorktreesSection = (h: H, state: SettingsSectionState) => {
  const disabled = !state.connected || state.saving
  return [
    h.h3.class("text-sm font-semibold").children("Worktree の削除"),
    h.label.class(checkboxRowClass).children(
      checkbox(h, {
        key: "delete-threads",
        checked: state.settings.deleteThreadsWithWorktree,
        disabled,
        onToggle: (checked) => SettingsPanelMessage.ToggledDeleteThreads({ checked }),
      }),
      h.span("Worktree のスレッドも削除する"),
    ),
    h.p.class("text-xs text-tx-2").children(
      "オフにすると、削除した Worktree のスレッドはプロジェクトフォルダの履歴に読み取り専用として残ります。",
    ),
    h.label.class(checkboxRowClass).children(
      checkbox(h, {
        key: "delete-branch",
        checked: state.settings.deleteBranchWithWorktree,
        disabled,
        onToggle: (checked) => SettingsPanelMessage.ToggledDeleteBranch({ checked }),
      }),
      h.span("Worktree のローカルブランチも削除する"),
    ),
    h.p.class("text-xs text-tx-2").children(
      "他のブランチにマージ・プッシュされていないコミットを含め、ブランチは強制削除されます。",
    ),
  ]
}
