import { defaultSettings, type Settings } from "@ade/protocol"
import { Layer } from "effect"
import { Case } from "effect/ui/testing"
import {
  refreshProviderModelsLayer,
  updateSettingsFailingLayer,
  updateSettingsLayer,
  updateSettingsPendingLayer,
} from "../../fixtures/commands"
import { sampleProviderCatalog } from "../../fixtures/workspace"
import { SettingsPanelNoDeps } from "./SettingsPanel"
import { SettingsPanelMessage } from "./lib/SettingsPanelModel"

const custom: Settings = {
  worktreeRoot: "/Volumes/Work/worktrees",
  deleteThreadsWithWorktree: false,
  deleteBranchWithWorktree: false,
  agents: {
    claude: {
      permissionMode: "acceptEdits",
      defaultModel: "sonnet",
      defaultEffort: "high",
      visibleModels: ["default", "sonnet"],
    },
    antigravity: {
      permissionMode: "auto",
      defaultModel: "gemini-4-neon",
      defaultEffort: "xhigh",
      visibleModels: ["gemini-4-neon", "gemini-pro-orchestrator-neon"],
    },
  },
}

const okLayer = Layer.mergeAll(updateSettingsLayer, refreshProviderModelsLayer(sampleProviderCatalog))
const pendingLayer = Layer.mergeAll(updateSettingsPendingLayer, refreshProviderModelsLayer(sampleProviderCatalog))
const failingLayer = (message: string) =>
  Layer.mergeAll(updateSettingsFailingLayer(message), refreshProviderModelsLayer(sampleProviderCatalog))

export const SettingsPanelCases = Case.make(SettingsPanelNoDeps, {
  defaults: {
    props: { settings: defaultSettings, connected: true, providerCatalog: sampleProviderCatalog },
    layer: okLayer,
  },
  custom: {
    props: { settings: custom, connected: true, providerCatalog: sampleProviderCatalog },
    layer: okLayer,
  },
  longPath: {
    props: {
      settings: {
        ...custom,
        worktreeRoot: "/Users/me/Library/Mobile Documents/com~apple~CloudDocs/Development/very/deep/worktrees",
      },
      connected: true,
      providerCatalog: sampleProviderCatalog,
    },
    layer: okLayer,
  },
  loadingModels: {
    props: { settings: defaultSettings, connected: true, modelsLoading: true },
    layer: okLayer,
  },
  modelsError: {
    props: {
      settings: defaultSettings,
      connected: true,
      providerCatalog: [
        sampleProviderCatalog[0]!,
        {
          provider: "antigravity",
          models: [],
          defaultModelId: null,
          defaultEffort: null,
          error: "agy: command not found",
        },
      ],
    },
    layer: okLayer,
  },
  saving: {
    props: { settings: defaultSettings, connected: true, providerCatalog: sampleProviderCatalog },
    messages: [
      SettingsPanelMessage.UpdatedDraft({ value: "/tmp/worktrees" }),
      SettingsPanelMessage.SubmittedSettings(),
    ],
    layer: pendingLayer,
  },
  saved: {
    props: { settings: custom, connected: true, providerCatalog: sampleProviderCatalog },
    model: { draft: custom.worktreeRoot ?? "", error: null, saved: true },
    layer: okLayer,
  },
  failed: {
    props: { settings: defaultSettings, connected: true, providerCatalog: sampleProviderCatalog },
    messages: [
      SettingsPanelMessage.UpdatedDraft({ value: "relative/path" }),
      SettingsPanelMessage.SubmittedSettings(),
    ],
    layer: failingLayer("Worktree フォルダは絶対パスで指定してください: relative/path"),
  },
  disconnected: {
    props: { settings: custom, connected: false, providerCatalog: sampleProviderCatalog },
    layer: okLayer,
  },
})
