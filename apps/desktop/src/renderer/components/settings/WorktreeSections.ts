import type { Html } from "effect/ui/html"
import { Button, Input } from "effect/ui/kit"
import type { Settings } from "@ade/protocol"
import { checkbox } from "../kit/Check"
import { SettingsPanelMessage } from "./lib/SettingsPanelModel"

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
 * p.settings-hint
 * form.settings-form
 * ├─ input  the folder
 * └─ div.settings-actions  Save, Use default
 * ```
 */
export const WorktreeFolderSection = (h: H, state: SettingsSectionState, draft: string) => {
  const { connected, saving } = state
  const worktreeRoot = state.settings.worktreeRoot
  const unchanged = draft.trim() === (worktreeRoot ?? "")
  return [
    h.h3.class("settings-section-title").children("Worktree folder"),
    h.p.class("settings-hint").children(
      "New worktrees are created as ",
      h.span.class("settings-code").children("<folder>/<project>/<branch>"),
      ". Projects with the same folder name get their own folder. Leave empty to use the default (",
      h.span.class("settings-code").children(defaultWorktreeRootLabel),
      "). Existing worktrees stay where they are.",
    ),
    h.form.class("settings-form").on("submit", SettingsPanelMessage.SubmittedSettings()).children(
      Input(h, {
        props: { value: draft, disabled: saving },
        onUpdate: ({ value }) => SettingsPanelMessage.UpdatedDraft({ value }),
      })
        .attrs({
          type: "text",
          "aria-label": "Worktree folder",
          placeholder: defaultWorktreeRootLabel,
          spellcheck: "false",
        })
        .class("input"),
      h.div.class("settings-actions").children(
        Button(h, { props: { type: "submit", disabled: !connected || saving || unchanged } })
          .class("btn", "btn-primary")
          .children(saving ? "Saving…" : "Save"),
        Button(h, {
          props: { disabled: !connected || saving || worktreeRoot === null },
          onPress: SettingsPanelMessage.ClickedUseDefault(),
        })
          .class("btn", "btn-secondary")
          .children("Use default"),
      ),
    ),
  ]
}

/** `h3 "Deleting worktrees"` and its two checkboxes: delete threads, delete the branch. */
export const DeletingWorktreesSection = (h: H, state: SettingsSectionState) => {
  const disabled = !state.connected || state.saving
  return [
    h.h3.class("settings-section-title").children("Deleting worktrees"),
    h.label.class("settings-checkbox-row").children(
      checkbox(h, {
        key: "delete-threads",
        checked: state.settings.deleteThreadsWithWorktree,
        disabled,
        onToggle: (checked) => SettingsPanelMessage.ToggledDeleteThreads({ checked }),
      }),
      h.span("Also delete the worktree's threads"),
    ),
    h.p.class("settings-hint").children(
      "When off, a deleted worktree's threads stay in the project folder's history as read-only.",
    ),
    h.label.class("settings-checkbox-row").children(
      checkbox(h, {
        key: "delete-branch",
        checked: state.settings.deleteBranchWithWorktree,
        disabled,
        onToggle: (checked) => SettingsPanelMessage.ToggledDeleteBranch({ checked }),
      }),
      h.span("Also delete the worktree's local branch"),
    ),
    h.p.class("settings-hint").children(
      "The branch is force-deleted, including commits not merged or pushed elsewhere.",
    ),
  ]
}
