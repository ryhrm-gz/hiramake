import { defaultSettings, type Settings } from "@hiramake/protocol";
import { Layer } from "effect";
import { Case } from "effect/ui/testing";
import {
  refreshProviderModelsLayer,
  updateProjectWorktreeSetupFailingLayer,
  updateProjectWorktreeSetupLayer,
  updateProjectWorktreeSetupPendingLayer,
  updateSettingsFailingLayer,
  updateSettingsLayer,
  updateSettingsPendingLayer,
} from "../../fixtures/commands";
import { FIXTURE_CWD, FIXTURE_HOME, LONG_PROJECT, makeProject, sampleProviderCatalog } from "../../fixtures/workspace";
import { defaultPreferences } from "../../state/Preferences";
import { SettingsPanelNoDeps } from "./SettingsPanel";
import { SettingsPanelMessage } from "./lib/SettingsPanelModel";

const custom: Settings = {
  worktreeRoot: "/Volumes/Work/worktrees",
  deleteThreadsWithWorktree: false,
  deleteBranchWithWorktree: false,
  pullPrimaryBranch: false,
  branchNaming: { provider: "claude", model: "sonnet", effort: "low" },
  gitActions: {
    ...defaultSettings.gitActions,
    commit: { provider: "claude", model: "haiku", effort: null },
    commitAndPush: { provider: "antigravity", model: null, effort: null },
    createPullRequest: { provider: "claude", model: "sonnet", effort: "high" },
    resolveConflicts: { provider: "antigravity", model: "gemini-pro-orchestrator-neon", effort: "xhigh" },
  },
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
};

const okLayer = Layer.mergeAll(
  updateSettingsLayer,
  updateProjectWorktreeSetupLayer,
  refreshProviderModelsLayer(sampleProviderCatalog),
);
const pendingLayer = Layer.mergeAll(
  updateSettingsPendingLayer,
  updateProjectWorktreeSetupPendingLayer,
  refreshProviderModelsLayer(sampleProviderCatalog),
);
const failingLayer = (message: string) =>
  Layer.mergeAll(
    updateSettingsFailingLayer(message),
    updateProjectWorktreeSetupFailingLayer(message),
    refreshProviderModelsLayer(sampleProviderCatalog),
  );

const agents = SettingsPanelMessage.SelectedCategory({ category: "agents" });
const git = SettingsPanelMessage.SelectedCategory({ category: "git" });
const worktree = SettingsPanelMessage.SelectedCategory({ category: "worktree" });
const projects = SettingsPanelMessage.SelectedCategory({ category: "projects" });

const sampleProjects = [
  makeProject(FIXTURE_CWD, {
    addedSeq: 1,
    worktreeSetup: {
      copyFiles: [".env", ".env.local"],
      setupCommand: "bun install",
    },
  }),
  makeProject(LONG_PROJECT, { addedSeq: 2, branch: "develop" }),
];

export const SettingsPanelCases = Case.make(SettingsPanelNoDeps, {
  general: {
    props: { preferences: defaultPreferences, settings: defaultSettings, connected: true },
    layer: okLayer,
  },
  appearance: {
    props: { preferences: { theme: "dark", sendKey: "enter" }, settings: defaultSettings, connected: true },
    messages: [SettingsPanelMessage.SelectedCategory({ category: "appearance" })],
    layer: okLayer,
  },
  defaults: {
    props: {
      preferences: defaultPreferences,
      settings: defaultSettings,
      connected: true,
      providerCatalog: sampleProviderCatalog,
    },
    messages: [agents],
    layer: okLayer,
  },
  custom: {
    props: {
      preferences: defaultPreferences,
      settings: custom,
      connected: true,
      providerCatalog: sampleProviderCatalog,
    },
    messages: [agents],
    layer: okLayer,
  },
  longPath: {
    props: {
      preferences: defaultPreferences,
      settings: {
        ...custom,
        worktreeRoot: "/Users/me/Library/Mobile Documents/com~apple~CloudDocs/Development/very/deep/worktrees",
      },
      connected: true,
      providerCatalog: sampleProviderCatalog,
    },
    messages: [worktree],
    layer: okLayer,
  },
  gitActions: {
    props: {
      preferences: defaultPreferences,
      settings: custom,
      connected: true,
      providerCatalog: sampleProviderCatalog,
    },
    messages: [git],
    layer: okLayer,
  },
  gitActionsDisconnected: {
    props: { preferences: defaultPreferences, settings: defaultSettings, connected: false },
    messages: [git],
    layer: okLayer,
  },
  /** A model of another provider names the branches. */
  branchNaming: {
    props: {
      preferences: defaultPreferences,
      settings: custom,
      connected: true,
      providerCatalog: sampleProviderCatalog,
    },
    messages: [worktree],
    layer: okLayer,
  },
  /** The thread's own model names the branches: the provider's select stays where it is. */
  branchNamingByThread: {
    props: {
      preferences: defaultPreferences,
      settings: defaultSettings,
      connected: true,
      providerCatalog: sampleProviderCatalog,
    },
    messages: [worktree],
    layer: okLayer,
  },
  branchNamingLong: {
    props: {
      preferences: defaultPreferences,
      settings: {
        ...custom,
        branchNaming: { provider: "antigravity", model: "gemini-pro-orchestrator-neon-experimental", effort: "xhigh" },
      },
      connected: true,
      providerCatalog: sampleProviderCatalog,
    },
    messages: [worktree],
    layer: okLayer,
  },
  loadingModels: {
    props: { preferences: defaultPreferences, settings: defaultSettings, connected: true, modelsLoading: true },
    messages: [agents],
    layer: okLayer,
  },
  modelsError: {
    props: {
      preferences: defaultPreferences,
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
    messages: [agents],
    layer: okLayer,
  },
  saving: {
    props: {
      preferences: defaultPreferences,
      settings: defaultSettings,
      connected: true,
      providerCatalog: sampleProviderCatalog,
    },
    messages: [
      worktree,
      SettingsPanelMessage.UpdatedDraft({ value: "/tmp/worktrees" }),
      SettingsPanelMessage.SubmittedSettings(),
    ],
    layer: pendingLayer,
  },
  saved: {
    props: {
      preferences: defaultPreferences,
      settings: custom,
      connected: true,
      providerCatalog: sampleProviderCatalog,
    },
    model: { category: "worktree", draft: custom.worktreeRoot ?? "", error: null, saved: true },
    layer: okLayer,
  },
  failed: {
    props: {
      preferences: defaultPreferences,
      settings: defaultSettings,
      connected: true,
      providerCatalog: sampleProviderCatalog,
    },
    messages: [
      worktree,
      SettingsPanelMessage.UpdatedDraft({ value: "relative/path" }),
      SettingsPanelMessage.SubmittedSettings(),
    ],
    layer: failingLayer("Worktree フォルダは絶対パスで指定してください: relative/path"),
  },
  disconnected: {
    props: {
      preferences: defaultPreferences,
      settings: custom,
      connected: false,
      providerCatalog: sampleProviderCatalog,
    },
    messages: [worktree],
    layer: okLayer,
  },
  projects: {
    props: {
      preferences: defaultPreferences,
      settings: custom,
      projects: sampleProjects,
      homeDir: FIXTURE_HOME,
      connected: true,
      providerCatalog: sampleProviderCatalog,
    },
    messages: [projects],
    layer: okLayer,
  },
  projectsEmpty: {
    props: {
      preferences: defaultPreferences,
      settings: defaultSettings,
      projects: [],
      homeDir: FIXTURE_HOME,
      connected: true,
      providerCatalog: sampleProviderCatalog,
    },
    messages: [projects],
    layer: okLayer,
  },
});
