import { Layer, Schema } from "effect"
import { Command, Component } from "effect/ui"
import { Html } from "effect/ui/html"
import { Button } from "effect/ui/kit"
import { ProviderCatalogEntry, Settings } from "@ade/protocol"
import { AdeClient } from "../../services/AdeClient"
import { UpdateSettings } from "../../services/Commands"
import { RefreshProviderModels } from "../../services/ProviderQueries"
import { catalogForProvider } from "../../state/WorkspaceState"
import { AgentsSection } from "./AgentsSection"
import { SettingsPanelEvents, SettingsPanelMessage, SettingsPanelModel } from "./lib/SettingsPanelModel"
import { DeletingWorktreesSection, type SettingsSectionState, WorktreeFolderSection } from "./WorktreeSections"
import { buttonClass } from "../kit/lib/styles"
import { settingsCardClass, settingsColumnClass } from "./lib/styles"

/**
 * ```
 * section panel
 * ├─ header header  "Settings", Close
 * └─ div body
 *    ├─ WorktreeFolderSection
 *    ├─ DeletingWorktreesSection
 *    ├─ AgentsSection
 *    └─ the last save's error, or "Saved"
 * ```
 */
export const SettingsPanelNoDeps = Html.component({
  name: "SettingsPanel",
  props: Schema.Struct({
    settings: Settings,
    connected: Schema.Boolean,
    providerCatalog: Schema.optional(Schema.Array(ProviderCatalogEntry)),
    modelsLoading: Schema.optional(Schema.Boolean),
    modelsError: Schema.optional(Schema.NullOr(Schema.String)),
  }),
  model: SettingsPanelModel,
  message: SettingsPanelMessage,
  events: SettingsPanelEvents,
}).make({
  init: ($) => ({ draft: $.props.settings.worktreeRoot ?? "", error: null, saved: false }),
  onPropsChange: (props, previous) =>
    props.settings.worktreeRoot === previous.settings.worktreeRoot
      ? undefined
      : SettingsPanelMessage.ChangedWorktreeRoot({ worktreeRoot: props.settings.worktreeRoot }),
  update: {
    UpdatedDraft: ($, { value }) => $.evolve({ draft: value, saved: false }),
    SubmittedSettings: ($) => {
      if (!$.props.connected) return $.model
      const value = $.model.draft.trim()
      return $.evolve({ error: null, saved: false }).run(
        UpdateSettings.make({ worktreeRoot: value === "" ? null : value }).pipe(
          Command.match({
            onSuccess: () => SettingsPanelMessage.SucceededUpdateSettings(),
            onFailure: (err) => SettingsPanelMessage.FailedUpdateSettings({ message: err.message }),
          }),
        ),
      )
    },
    ClickedUseDefault: ($) => {
      if (!$.props.connected) return $.model
      return $.evolve({ draft: "", error: null, saved: false }).run(
        UpdateSettings.make({ worktreeRoot: null }).pipe(
          Command.match({
            onSuccess: () => SettingsPanelMessage.SucceededUpdateSettings(),
            onFailure: (err) => SettingsPanelMessage.FailedUpdateSettings({ message: err.message }),
          }),
        ),
      )
    },
    SucceededUpdateSettings: ($) => $.evolve({ saved: true }),
    FailedUpdateSettings: ($, { message }) => $.evolve({ error: message }),
    ChangedWorktreeRoot: ($, { worktreeRoot }) => $.evolve({ draft: worktreeRoot ?? "" }),
    // Applied right away; the checkbox shows the server's value once the update arrives.
    ToggledDeleteBranch: ($, { checked }) => {
      if (!$.props.connected) return $.model
      return $.evolve({ error: null, saved: false }).run(
        UpdateSettings.make({ deleteBranchWithWorktree: checked }).pipe(
          Command.match({
            onSuccess: () => SettingsPanelMessage.SucceededUpdateSettings(),
            onFailure: (err) => SettingsPanelMessage.FailedUpdateSettings({ message: err.message }),
          }),
        ),
      )
    },
    ToggledDeleteThreads: ($, { checked }) => {
      if (!$.props.connected) return $.model
      return $.evolve({ error: null, saved: false }).run(
        UpdateSettings.make({ deleteThreadsWithWorktree: checked }).pipe(
          Command.match({
            onSuccess: () => SettingsPanelMessage.SucceededUpdateSettings(),
            onFailure: (err) => SettingsPanelMessage.FailedUpdateSettings({ message: err.message }),
          }),
        ),
      )
    },
    ChangedAgentPermissionMode: ($, { provider, permissionMode }) => {
      if (!$.props.connected) return $.model
      return $.evolve({ error: null, saved: false }).run(
        UpdateSettings.make({ agents: { [provider]: { permissionMode } } }).pipe(
          Command.match({
            onSuccess: () => SettingsPanelMessage.SucceededUpdateSettings(),
            onFailure: (err) => SettingsPanelMessage.FailedUpdateSettings({ message: err.message }),
          }),
        ),
      )
    },
    ChangedAgentDefaultModel: ($, { provider, model }) => {
      if (!$.props.connected) return $.model
      return $.evolve({ error: null, saved: false }).run(
        UpdateSettings.make({ agents: { [provider]: { defaultModel: model } } }).pipe(
          Command.match({
            onSuccess: () => SettingsPanelMessage.SucceededUpdateSettings(),
            onFailure: (err) => SettingsPanelMessage.FailedUpdateSettings({ message: err.message }),
          }),
        ),
      )
    },
    ChangedAgentDefaultEffort: ($, { provider, effort }) => {
      if (!$.props.connected) return $.model
      return $.evolve({ error: null, saved: false }).run(
        UpdateSettings.make({ agents: { [provider]: { defaultEffort: effort } } }).pipe(
          Command.match({
            onSuccess: () => SettingsPanelMessage.SucceededUpdateSettings(),
            onFailure: (err) => SettingsPanelMessage.FailedUpdateSettings({ message: err.message }),
          }),
        ),
      )
    },
    ToggledAgentModel: ($, { provider, modelId, checked }) => {
      if (!$.props.connected) return $.model
      const catalogModels = catalogForProvider($.props.providerCatalog, provider)?.models ?? []
      const catalogIds = catalogModels.map((m) => m.id)
      const agentSettings = $.props.settings.agents[provider]
      const currentVisible = agentSettings.visibleModels
      const currentSet = new Set(currentVisible ?? catalogIds)
      if (checked) {
        currentSet.add(modelId)
      } else {
        currentSet.delete(modelId)
      }
      const nextList = catalogIds.length > 0
        ? catalogIds.filter((id) => currentSet.has(id))
        : Array.from(currentSet)
      const allSelected = catalogIds.length > 0 && catalogIds.every((id) => currentSet.has(id))
      const visibleModels = allSelected ? null : nextList
      const clearsDefaultModel = agentSettings.defaultModel !== null && !currentSet.has(agentSettings.defaultModel)
      return $.evolve({ error: null, saved: false }).run(
        UpdateSettings.make({
          agents: {
            [provider]: {
              visibleModels,
              ...(clearsDefaultModel ? { defaultModel: null } : {}),
            },
          },
        }).pipe(
          Command.match({
            onSuccess: () => SettingsPanelMessage.SucceededUpdateSettings(),
            onFailure: (err) => SettingsPanelMessage.FailedUpdateSettings({ message: err.message }),
          }),
        ),
      )
    },
    ClickedSelectAllAgentModels: ($, { provider }) => {
      if (!$.props.connected) return $.model
      return $.evolve({ error: null, saved: false }).run(
        UpdateSettings.make({ agents: { [provider]: { visibleModels: null } } }).pipe(
          Command.match({
            onSuccess: () => SettingsPanelMessage.SucceededUpdateSettings(),
            onFailure: (err) => SettingsPanelMessage.FailedUpdateSettings({ message: err.message }),
          }),
        ),
      )
    },
    ClickedClearAgentModels: ($, { provider }) => {
      if (!$.props.connected) return $.model
      const clearsDefaultModel = $.props.settings.agents[provider].defaultModel !== null
      return $.evolve({ error: null, saved: false }).run(
        UpdateSettings.make({
          agents: {
            [provider]: {
              visibleModels: [],
              ...(clearsDefaultModel ? { defaultModel: null } : {}),
            },
          },
        }).pipe(
          Command.match({
            onSuccess: () => SettingsPanelMessage.SucceededUpdateSettings(),
            onFailure: (err) => SettingsPanelMessage.FailedUpdateSettings({ message: err.message }),
          }),
        ),
      )
    },
    ClickedRefreshModels: ($) => {
      if (!$.props.connected) return $.model
      return $.evolve({ error: null }).run(
        RefreshProviderModels.make().pipe(
          Command.match({
            onSuccess: () => SettingsPanelMessage.SucceededRefreshModels(),
            onFailure: (err) => SettingsPanelMessage.FailedRefreshModels({ message: err.message }),
          }),
        ),
      )
    },
    SucceededRefreshModels: ($) => $.model,
    FailedRefreshModels: ($, { message }) => $.evolve({ error: message }),
    ClickedClose: ($) => $.emit(SettingsPanelEvents.Closed()),
  },
  view: (h, model) => {
    const state: SettingsSectionState = {
      settings: h.props.settings,
      connected: h.props.connected,
      saving: h.isRunning(UpdateSettings),
    }
    return h.section.class("flex-1 min-h-0 overflow-y-auto flex flex-col").children(
      h.header.class("flex items-center justify-between gap-4 pt-4", settingsColumnClass).children(
        h.h2.class("text-xl font-semibold").children("設定"),
        Button(h, { onPress: SettingsPanelMessage.ClickedClose() })
          .class(buttonClass("secondary"))
          .children("閉じる"),
      ),
      h.div.class("flex flex-col gap-4 pt-5 pb-8", settingsColumnClass).children(
        h.section.class(settingsCardClass).children(WorktreeFolderSection(h, state, model.draft)),
        h.section.class(settingsCardClass).children(DeletingWorktreesSection(h, state)),
        AgentsSection(h, {
          props: {
            agents: h.props.settings.agents,
            connected: h.props.connected,
            saving: state.saving,
            refreshing: h.isRunning(RefreshProviderModels),
            ...(h.props.providerCatalog !== undefined ? { providerCatalog: h.props.providerCatalog } : {}),
            modelsLoading: h.props.modelsLoading === true,
            ...(h.props.modelsError !== undefined ? { modelsError: h.props.modelsError } : {}),
          },
          onEmit: {
            ClickedRefreshModels: () => SettingsPanelMessage.ClickedRefreshModels(),
            ChangedAgentPermissionMode: (payload) => SettingsPanelMessage.ChangedAgentPermissionMode(payload),
            ChangedAgentDefaultModel: (payload) => SettingsPanelMessage.ChangedAgentDefaultModel(payload),
            ChangedAgentDefaultEffort: (payload) => SettingsPanelMessage.ChangedAgentDefaultEffort(payload),
            ToggledAgentModel: (payload) => SettingsPanelMessage.ToggledAgentModel(payload),
            ClickedSelectAllAgentModels: (payload) => SettingsPanelMessage.ClickedSelectAllAgentModels(payload),
            ClickedClearAgentModels: (payload) => SettingsPanelMessage.ClickedClearAgentModels(payload),
          },
        }),
        model.error !== null && h.div.attr("role", "alert").class("py-2 px-3 rounded-lg bg-re-bg border border-re-ui text-re-tx text-xs").children(model.error),
        model.saved && model.error === null &&
          h.p.attr("role", "status").class("text-xs text-gr").children("保存しました"),
      ),
    )
  },
})

export const SettingsPanel = SettingsPanelNoDeps.pipe(
  Component.provide(
    Layer.mergeAll(UpdateSettings.layer, RefreshProviderModels.layer).pipe(Layer.provide(AdeClient.layer)),
  ),
)
