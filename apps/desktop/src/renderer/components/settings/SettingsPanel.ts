import { Layer, Schema } from "effect"
import { Command, Component, UiSchema } from "effect/ui"
import { Html } from "effect/ui/html"
import { Button, Input } from "effect/ui/kit"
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
import { checkbox } from "../kit/Check"
import { selectMenu } from "../kit/SelectMenu"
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
        Button(h, { onPress: SettingsPanelMessage.ClickedClose() })
          .class("btn", "btn-secondary")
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
          Input(h, {
            props: { value: model.draft, disabled: saving },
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
        h.hr.class("settings-divider"),
        h.h3.class("settings-section-title").children("Deleting worktrees"),
        h.label.class("settings-checkbox-row").children(
          checkbox(h, {
            key: "delete-threads",
            checked: settings.deleteThreadsWithWorktree,
            disabled: !connected || saving,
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
            checked: settings.deleteBranchWithWorktree,
            disabled: !connected || saving,
            onToggle: (checked) => SettingsPanelMessage.ToggledDeleteBranch({ checked }),
          }),
          h.span("Also delete the worktree's local branch"),
        ),
        h.p.class("settings-hint").children(
          "The branch is force-deleted, including commits not merged or pushed elsewhere.",
        ),
        h.hr.class("settings-divider"),
        h.div.class("settings-section-header-row").children(
          h.h3.class("settings-section-title").children("Agents"),
          Button(h, {
            props: { disabled: !connected || refreshing || modelsLoading === true },
            onPress: SettingsPanelMessage.ClickedRefreshModels(),
          })
            .class("btn", "btn-secondary", "settings-small-btn")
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

            return h.section
              .key(provider)
              .attr("aria-label", label)
              .class("settings-agent-card")
              .children(
                h.h4.class("settings-agent-card-title").children(label),
                selectMenu(h, {
                  key: `${provider}:permission`,
                  label: "Permission mode",
                  fieldClass: "settings-field",
                  labelClass: "settings-field-label",
                  value: agentSettings.permissionMode,
                  options: permissionModeOptionsFor(provider),
                  disabled: !connected || saving,
                  onPick: (value) =>
                    SettingsPanelMessage.ChangedAgentPermissionMode({
                      provider,
                      permissionMode: parsePermissionMode(value),
                    }),
                }),
                selectMenu(h, {
                  key: `${provider}:default-model`,
                  label: "Default model",
                  fieldClass: "settings-field",
                  labelClass: "settings-field-label",
                  value: agentSettings.defaultModel ?? "",
                  options: [
                    { value: "", label: "Agent default" },
                    ...defaultModelOptions.map((opt) => ({ value: opt.id, label: opt.name })),
                  ],
                  disabled: !connected || saving || (modelsLoading === true && defaultModelOptions.length === 0),
                  onPick: (value) =>
                    SettingsPanelMessage.ChangedAgentDefaultModel({
                      provider,
                      model: value === "" ? null : value,
                    }),
                }),
                selectMenu(h, {
                  key: `${provider}:default-effort`,
                  label: "Default effort",
                  fieldClass: "settings-field",
                  labelClass: "settings-field-label",
                  value: agentSettings.defaultEffort ?? "",
                  options: [{ value: "", label: "Agent default" }, ...effortOptionsForProvider(provider)],
                  disabled: !connected || saving,
                  onPick: (value) =>
                    SettingsPanelMessage.ChangedAgentDefaultEffort({
                      provider,
                      effort: parseEffortLevel(value),
                    }),
                }),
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
                        Button(h, {
                          props: { disabled: !connected || saving || agentSettings.visibleModels === null },
                          onPress: SettingsPanelMessage.ClickedSelectAllAgentModels({ provider }),
                        })
                          .class("settings-text-link-btn")
                          .children("Select all"),
                        Button(h, {
                          props: {
                            disabled: !connected ||
                              saving ||
                              (agentSettings.visibleModels !== null && agentSettings.visibleModels.length === 0),
                          },
                          onPress: SettingsPanelMessage.ClickedClearAgentModels({ provider }),
                        })
                          .class("settings-text-link-btn")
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
                          checkbox(h, {
                            key: `${provider}:model:${opt.id}`,
                            checked,
                            disabled: !connected || saving,
                            onToggle: (nextChecked) =>
                              SettingsPanelMessage.ToggledAgentModel({
                                provider,
                                modelId: opt.id,
                                checked: nextChecked,
                              }),
                          }),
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
