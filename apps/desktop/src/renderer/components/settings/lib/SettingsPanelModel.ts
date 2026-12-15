import { Schema } from "effect"
import { UiSchema } from "effect/ui"
import { EffortLevel, PermissionMode, ProviderKind } from "@ade/protocol"

export const SettingsPanelModel = Schema.Struct({
  draft: Schema.String,
  error: Schema.NullOr(Schema.String),
  saved: Schema.Boolean,
})
export type SettingsPanelModel = typeof SettingsPanelModel.Type

export const SettingsPanelMessage = UiSchema.TaggedEnum({
  UpdatedDraft: { value: Schema.String },
  SubmittedSettings: {},
  ClickedUseDefault: {},
  SucceededUpdateSettings: {},
  FailedUpdateSettings: { message: Schema.String },
  ChangedWorktreeRoot: { worktreeRoot: Schema.NullOr(Schema.String) },
  ToggledDeleteThreads: { checked: Schema.Boolean },
  ToggledDeleteBranch: { checked: Schema.Boolean },
  ChangedAgentPermissionMode: { provider: ProviderKind, permissionMode: PermissionMode },
  ChangedAgentDefaultModel: { provider: ProviderKind, model: Schema.NullOr(Schema.String) },
  ChangedAgentDefaultEffort: { provider: ProviderKind, effort: Schema.NullOr(EffortLevel) },
  ToggledAgentModel: { provider: ProviderKind, modelId: Schema.String, checked: Schema.Boolean },
  ClickedSelectAllAgentModels: { provider: ProviderKind },
  ClickedClearAgentModels: { provider: ProviderKind },
  ClickedRefreshModels: {},
  SucceededRefreshModels: {},
  FailedRefreshModels: { message: Schema.String },
  ClickedClose: {},
})

export const SettingsPanelEvents = UiSchema.TaggedEnum({
  Closed: {},
})
export type SettingsPanelMessage = typeof SettingsPanelMessage.Type
