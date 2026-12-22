import { Schema } from "effect";
import { UiSchema } from "effect/ui";
import { Preferences, SendKey, Theme } from "../../../state/Preferences";
import { EffortLevel, GitAction, ModelChoice, PermissionMode, ProviderKind } from "@hiramake/protocol";

/** The pages of the settings. */
export const SettingsCategory = Schema.Literals(["general", "appearance", "agents", "git", "worktree", "projects"]);
export type SettingsCategory = typeof SettingsCategory.Type;

export const SettingsPanelModel = Schema.Struct({
  category: SettingsCategory,
  draft: Schema.String,
  error: Schema.NullOr(Schema.String),
  saved: Schema.Boolean,
});
export type SettingsPanelModel = typeof SettingsPanelModel.Type;

export const SettingsPanelMessage = UiSchema.TaggedEnum({
  SelectedCategory: { category: SettingsCategory },
  ChangedTheme: { theme: Theme },
  ChangedSendKey: { sendKey: SendKey },
  UpdatedDraft: { value: Schema.String },
  SubmittedSettings: {},
  ClickedUseDefault: {},
  SucceededUpdateSettings: {},
  FailedUpdateSettings: { message: Schema.String },
  ChangedWorktreeRoot: { worktreeRoot: Schema.NullOr(Schema.String) },
  ToggledDeleteThreads: { checked: Schema.Boolean },
  ToggledDeleteBranch: { checked: Schema.Boolean },
  ToggledPullPrimaryBranch: { checked: Schema.Boolean },
  ChangedBranchNaming: { branchNaming: Schema.NullOr(ModelChoice) },
  ChangedGitActionModel: { action: GitAction, model: ModelChoice },
  ChangedAgentPermissionMode: { provider: ProviderKind, permissionMode: PermissionMode },
  ChangedAgentDefaultModel: { provider: ProviderKind, model: Schema.NullOr(Schema.String) },
  ChangedAgentDefaultEffort: { provider: ProviderKind, effort: Schema.NullOr(EffortLevel) },
  ToggledAgentModel: { provider: ProviderKind, modelId: Schema.String, checked: Schema.Boolean },
  ClickedSelectAllAgentModels: { provider: ProviderKind },
  ClickedClearAgentModels: { provider: ProviderKind },
  ClickedRefreshModels: {},
  SucceededRefreshModels: {},
  FailedRefreshModels: { message: Schema.String },
});

export const SettingsPanelEvents = UiSchema.TaggedEnum({
  /** The app keeps the preferences; the panel only says what they should be. */
  ChangedPreferences: { preferences: Preferences },
});
export type SettingsPanelMessage = typeof SettingsPanelMessage.Type;
