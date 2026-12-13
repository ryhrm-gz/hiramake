import { defaultSettings } from "@ade/protocol"
import { Case } from "effect/ui/testing"
import { updateSettingsFailingLayer, updateSettingsLayer, updateSettingsPendingLayer } from "./fixtures/commands"
import { SettingsPanelMessage, SettingsPanelNoDeps } from "./SettingsPanel"

const custom = {
  worktreeRoot: "/Volumes/Work/worktrees",
  deleteThreadsWithWorktree: false,
  deleteBranchWithWorktree: false,
}

export const SettingsPanelCases = Case.make(SettingsPanelNoDeps, {
  defaults: { props: { settings: defaultSettings, connected: true }, layer: updateSettingsLayer },
  custom: { props: { settings: custom, connected: true }, layer: updateSettingsLayer },
  longPath: {
    props: {
      settings: {
        ...custom,
        worktreeRoot: "/Users/me/Library/Mobile Documents/com~apple~CloudDocs/Development/very/deep/worktrees",
      },
      connected: true,
    },
    layer: updateSettingsLayer,
  },
  saving: {
    props: { settings: defaultSettings, connected: true },
    messages: [
      SettingsPanelMessage.UpdatedDraft({ value: "/tmp/worktrees" }),
      SettingsPanelMessage.SubmittedSettings(),
    ],
    layer: updateSettingsPendingLayer,
  },
  saved: {
    props: { settings: custom, connected: true },
    model: { draft: custom.worktreeRoot, error: null, saved: true },
    layer: updateSettingsLayer,
  },
  failed: {
    props: { settings: defaultSettings, connected: true },
    messages: [
      SettingsPanelMessage.UpdatedDraft({ value: "relative/path" }),
      SettingsPanelMessage.SubmittedSettings(),
    ],
    layer: updateSettingsFailingLayer("worktreeRoot must be an absolute path"),
  },
  disconnected: { props: { settings: custom, connected: false }, layer: updateSettingsLayer },
})
