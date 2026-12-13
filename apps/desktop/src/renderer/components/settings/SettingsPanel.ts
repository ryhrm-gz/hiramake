import { Layer, Schema } from "effect"
import { Command, Component, UiSchema } from "effect/ui"
import { Html } from "effect/ui/html"
import {
  EffortLevel,
  PermissionMode,
  ProviderCatalogEntry,
  ProviderKind,
  ProviderKinds,
  Settings,
} from "@ade/protocol"
import { AdeClient } from "../../services/AdeClient"
import { UpdateSettings } from "../../services/Commands"
import { RefreshProviderModels } from "../../services/ProviderQueries"
import "./SettingsPanel.css"
import {
  catalogForProvider,
  effortOptionsForProvider,
  parseEffortLevel,
  parsePermissionMode,
  permissionModeOptionsFor,
  providerLabel,
  visibleModelsForProvider,
} from "../../state/WorkspaceState"

/** Shown when no folder is set; the server owns the actual default. */
export const defaultWorktreeRootLabel = "~/ryhrm-gz-ade"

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

export const SettingsPanelNoDeps = Html.component({
  name: "SettingsPanel",
  props: Schema.Struct({
    settings: Settings,
    connected: Schema.Boolean,
    providerCatalog: Schema.optional(Schema.Array(ProviderCatalogEntry)),
    modelsLoading: Schema.optional(Schema.Boolean),
    modelsError: Schema.optional(Schema.NullOr(Schema.String)),
  }),
  model: Schema.Struct({
    draft: Schema.String,
    error: Schema.NullOr(Schema.String),
    saved: Schema.Boolean,
  }),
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
    const { settings, connected, providerCatalog, modelsLoading, modelsError } = h.props
    const worktreeRoot = settings.worktreeRoot
    const saving = h.isRunning(UpdateSettings)
    const refreshing = h.isRunning(RefreshProviderModels)
    const unchanged = model.draft.trim() === (worktreeRoot ?? "")

    return h.section.class("settings-panel").children(
      h.header.class("settings-header").children(
        h.h2.class("settings-title").children("Settings"),
        h.button
          .attr("type", "button")
          .class("btn", "btn-secondary")
          .on("click", SettingsPanelMessage.ClickedClose())
          .children("Close"),
      ),
      h.div.class("settings-body").children(
        h.h3.class("settings-section-title").children("Worktree folder"),
        h.p.class("settings-hint").children(
          "New worktrees are created as ",
          h.span.class("settings-code").children("<folder>/<project>/<branch>"),
          ". Projects with the same folder name get their own folder. Leave empty to use the default (",
          h.span.class("settings-code").children(defaultWorktreeRootLabel),
          "). Existing worktrees stay where they are.",
        ),
        h.form.class("settings-form").on("submit", SettingsPanelMessage.SubmittedSettings()).children(
          h.input
            .attrs({
              type: "text",
              "aria-label": "Worktree folder",
              placeholder: defaultWorktreeRootLabel,
              spellcheck: "false",
            })
            .class("input")
            .value(model.draft)
            .disabled(saving)
            .on("input", ({ value }) => SettingsPanelMessage.UpdatedDraft({ value })),
          h.div.class("settings-actions").children(
            h.button
              .attr("type", "submit")
              .class("btn", "btn-primary")
              .disabled(!connected || saving || unchanged)
              .children(saving ? "Saving…" : "Save"),
            h.button
              .attr("type", "button")
              .class("btn", "btn-secondary")
              .disabled(!connected || saving || worktreeRoot === null)
              .on("click", SettingsPanelMessage.ClickedUseDefault())
              .children("Use default"),
          ),
        ),
        h.hr.class("settings-divider"),
        h.h3.class("settings-section-title").children("Deleting worktrees"),
        h.label.class("settings-checkbox-row").children(
          h.input
            .attrs({ type: "checkbox" })
            .class("settings-checkbox")
            .checked(settings.deleteThreadsWithWorktree)
            .disabled(!connected || saving)
            .on("change", ({ checked }) => SettingsPanelMessage.ToggledDeleteThreads({ checked })),
          h.span("Also delete the worktree's threads"),
        ),
        h.p.class("settings-hint").children(
          "When off, a deleted worktree's threads stay in the project folder's history as read-only.",
        ),
        h.label.class("settings-checkbox-row").children(
          h.input
            .attrs({ type: "checkbox" })
            .class("settings-checkbox")
            .checked(settings.deleteBranchWithWorktree)
            .disabled(!connected || saving)
            .on("change", ({ checked }) => SettingsPanelMessage.ToggledDeleteBranch({ checked })),
          h.span("Also delete the worktree's local branch"),
        ),
        h.p.class("settings-hint").children(
          "The branch is force-deleted, including commits not merged or pushed elsewhere.",
        ),
        h.hr.class("settings-divider"),
        h.div.class("settings-section-header-row").children(
          h.h3.class("settings-section-title").children("Agents"),
          h.button
            .attr("type", "button")
            .class("btn", "btn-secondary", "settings-small-btn")
            .disabled(!connected || refreshing || modelsLoading === true)
            .on("click", SettingsPanelMessage.ClickedRefreshModels())
            .children(refreshing ? "Refreshing…" : "Refresh models"),
        ),
        h.p.class("settings-hint").children(
          "Configure each agent's permission mode, default model and effort, and which models appear in the prompt input.",
        ),
        modelsError != null &&
          h.div.attr("role", "alert").class("settings-alert").children(modelsError),
        h.div.class("settings-agent-list").children(
          ProviderKinds.map((provider) => {
            const label = providerLabel(provider)
            const agentSettings = settings.agents[provider]
            const entry = catalogForProvider(providerCatalog, provider)
            const catalogModels = entry?.models ?? []
            const visibleSet = agentSettings.visibleModels === null ? null : new Set(agentSettings.visibleModels)
            const visibleModels = visibleModelsForProvider(entry, agentSettings)
            const defaultModelOptions =
              agentSettings.defaultModel !== null && !visibleModels.some((m) => m.id === agentSettings.defaultModel)
                ? [{ id: agentSettings.defaultModel, name: agentSettings.defaultModel }, ...visibleModels]
                : visibleModels
            const selectedCount = visibleSet === null
              ? catalogModels.length
              : catalogModels.filter((m) => visibleSet.has(m.id)).length
            const permSelectId = `agent-permission-${provider}`
            const defaultModelSelectId = `agent-default-model-${provider}`
            const defaultEffortSelectId = `agent-default-effort-${provider}`

            return h.section
              .key(provider)
              .attr("aria-label", label)
              .class("settings-agent-card")
              .children(
                h.h4.class("settings-agent-card-title").children(label),
                h.div.class("settings-field").children(
                  h.label.attr("for", permSelectId).class("settings-field-label").children("Permission mode"),
                  h.select
                    .attr("id", permSelectId)
                    .class("select")
                    .value(agentSettings.permissionMode)
                    .disabled(!connected || saving)
                    .on("change", ({ value }) =>
                      SettingsPanelMessage.ChangedAgentPermissionMode({
                        provider,
                        permissionMode: parsePermissionMode(value),
                      })
                    )
                    .children(
                      permissionModeOptionsFor(provider).map((opt) =>
                        h.option.key(opt.value).attr("value", opt.value).children(opt.label)
                      ),
                    ),
                ),
                h.div.class("settings-field").children(
                  h.label.attr("for", defaultModelSelectId).class("settings-field-label").children(
                    "Default model",
                  ),
                  h.select
                    .attr("id", defaultModelSelectId)
                    .class("select")
                    .value(agentSettings.defaultModel ?? "")
                    .disabled(!connected || saving || (modelsLoading === true && defaultModelOptions.length === 0))
                    .on("change", ({ value }) =>
                      SettingsPanelMessage.ChangedAgentDefaultModel({
                        provider,
                        model: value === "" ? null : value,
                      })
                    )
                    .children(
                      h.option.key("__agent_default__").attr("value", "").children("Agent default"),
                      defaultModelOptions.map((opt) =>
                        h.option.key(opt.id).attr("value", opt.id).children(opt.name)
                      ),
                    ),
                ),
                h.div.class("settings-field").children(
                  h.label.attr("for", defaultEffortSelectId).class("settings-field-label").children(
                    "Default effort",
                  ),
                  h.select
                    .attr("id", defaultEffortSelectId)
                    .class("select")
                    .value(agentSettings.defaultEffort ?? "")
                    .disabled(!connected || saving)
                    .on("change", ({ value }) =>
                      SettingsPanelMessage.ChangedAgentDefaultEffort({
                        provider,
                        effort: parseEffortLevel(value),
                      })
                    )
                    .children(
                      h.option.key("__agent_default__").attr("value", "").children("Agent default"),
                      effortOptionsForProvider(provider).map((opt) =>
                        h.option.key(opt.value).attr("value", opt.value).children(opt.label)
                      ),
                    ),
                ),
                h.div.class("settings-field").children(
                  h.div.class("settings-models-header-row").children(
                    h.div.class("settings-models-title-group").children(
                      h.span.class("settings-field-label").children("Models in prompt input"),
                      catalogModels.length > 0 &&
                        h.span.class("settings-models-count").children(
                          `${selectedCount} / ${catalogModels.length} shown`,
                        ),
                    ),
                    catalogModels.length > 0 &&
                      h.div.class("settings-models-bulk-actions").children(
                        h.button
                          .attr("type", "button")
                          .class("settings-text-link-btn")
                          .disabled(!connected || saving || agentSettings.visibleModels === null)
                          .on("click", SettingsPanelMessage.ClickedSelectAllAgentModels({ provider }))
                          .children("Select all"),
                        h.button
                          .attr("type", "button")
                          .class("settings-text-link-btn")
                          .disabled(
                            !connected ||
                              saving ||
                              (agentSettings.visibleModels !== null && agentSettings.visibleModels.length === 0),
                          )
                          .on("click", SettingsPanelMessage.ClickedClearAgentModels({ provider }))
                          .children("Clear"),
                      ),
                  ),
                  entry?.error != null
                    ? h.div.attr("role", "alert").class("settings-alert").children(entry.error)
                    : catalogModels.length === 0
                    ? h.p.class("settings-hint").children(
                      modelsLoading === true ? "Loading available models…" : "No models reported.",
                    )
                    : h.div.class("settings-model-checklist").children(
                      catalogModels.map((opt) => {
                        const checked = visibleSet === null || visibleSet.has(opt.id)
                        return h.label.key(opt.id).class("settings-model-option-row").children(
                          h.input
                            .attrs({ type: "checkbox" })
                            .class("settings-checkbox")
                            .checked(checked)
                            .disabled(!connected || saving)
                            .on("change", ({ checked: nextChecked }) =>
                              SettingsPanelMessage.ToggledAgentModel({
                                provider,
                                modelId: opt.id,
                                checked: nextChecked,
                              })
                            ),
                          h.span.class("settings-model-option-text").children(
                            h.span.class("settings-model-option-title-row").children(
                              h.span(opt.name),
                              opt.name !== opt.id &&
                                h.span.class("settings-model-option-id").children(opt.id),
                            ),
                            opt.description !== undefined &&
                              opt.description !== "" &&
                              h.span.class("settings-model-option-desc").children(opt.description),
                          ),
                        )
                      }),
                    ),
                  catalogModels.length > 0 &&
                    selectedCount === 0 &&
                    h.p.class("settings-hint").children(
                      "No models selected — the prompt input will fall back to the agent default.",
                    ),
                ),
              )
          }),
        ),
        model.error !== null && h.div.attr("role", "alert").class("settings-alert").children(model.error),
        model.saved && model.error === null &&
          h.p.attr("role", "status").class("settings-status").children("Saved"),
      ),
    )
  },
})

export const SettingsPanel = SettingsPanelNoDeps.pipe(
  Component.provide(
    Layer.mergeAll(UpdateSettings.layer, RefreshProviderModels.layer).pipe(Layer.provide(AdeClient.layer)),
  ),
)
