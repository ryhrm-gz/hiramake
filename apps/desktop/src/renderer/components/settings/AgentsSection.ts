import { Schema } from "effect"
import { UiSchema } from "effect/ui"
import type { Html as HtmlNS } from "effect/ui/html"
import { Html } from "effect/ui/html"
import { Button } from "effect/ui/kit"
import {
  AgentSettingsMap,
  EffortLevel,
  PermissionMode,
  ProviderCatalogEntry,
  ProviderKind,
  ProviderKinds,
} from "@ade/protocol"
import {
  catalogForProvider,
  effortOptionsForProvider,
  parseEffortLevel,
  parsePermissionMode,
  permissionModeOptionsFor,
  providerLabel,
  visibleModelsForProvider,
} from "../../state/WorkspaceState"
import { ProviderName } from "../icon/ProviderLogo"
import { checkbox } from "../kit/Check"
import { selectMenu } from "../kit/SelectMenu"

export const AgentsSectionMessage = UiSchema.TaggedEnum({
  ClickedRefreshModels: {},
  ChangedAgentPermissionMode: { provider: ProviderKind, permissionMode: PermissionMode },
  ChangedAgentDefaultModel: { provider: ProviderKind, model: Schema.NullOr(Schema.String) },
  ChangedAgentDefaultEffort: { provider: ProviderKind, effort: Schema.NullOr(EffortLevel) },
  ToggledAgentModel: { provider: ProviderKind, modelId: Schema.String, checked: Schema.Boolean },
  ClickedSelectAllAgentModels: { provider: ProviderKind },
  ClickedClearAgentModels: { provider: ProviderKind },
})
export type AgentsSectionMessage = typeof AgentsSectionMessage.Type

export const AgentsSectionEvents = UiSchema.TaggedEnum({
  ClickedRefreshModels: {},
  ChangedAgentPermissionMode: { provider: ProviderKind, permissionMode: PermissionMode },
  ChangedAgentDefaultModel: { provider: ProviderKind, model: Schema.NullOr(Schema.String) },
  ChangedAgentDefaultEffort: { provider: ProviderKind, effort: Schema.NullOr(EffortLevel) },
  ToggledAgentModel: { provider: ProviderKind, modelId: Schema.String, checked: Schema.Boolean },
  ClickedSelectAllAgentModels: { provider: ProviderKind },
  ClickedClearAgentModels: { provider: ProviderKind },
})
export type AgentsSectionEvents = typeof AgentsSectionEvents.Type

type H = HtmlNS.H<AgentsSectionMessage>

interface AgentsViewState {
  readonly agents: AgentSettingsMap
  readonly connected: boolean
  readonly saving: boolean
  readonly providerCatalog: ReadonlyArray<ProviderCatalogEntry> | undefined
  readonly modelsLoading: boolean
}

type CatalogModel = ProviderCatalogEntry["models"][number]

/**
 * Isolated agents configuration section so typing in the worktree folder field
 * does not re-render every provider card and model checklist.
 *
 * ```
 * div.settings-agents-section
 * ├─ div.settings-section-header-row  h3 "Agents", Refresh models
 * ├─ p.settings-hint
 * ├─ div.settings-alert (the catalog failed to load)
 * └─ div.settings-agent-list
 *    └─ AgentCard (one per provider)
 * ```
 */
export const AgentsSection = Html.component({
  name: "AgentsSection",
  props: Schema.Struct({
    agents: AgentSettingsMap,
    connected: Schema.Boolean,
    saving: Schema.Boolean,
    refreshing: Schema.Boolean,
    providerCatalog: Schema.optional(Schema.Array(ProviderCatalogEntry)),
    modelsLoading: Schema.Boolean,
    modelsError: Schema.optional(Schema.NullOr(Schema.String)),
  }),
  model: Schema.Null,
  message: AgentsSectionMessage,
  events: AgentsSectionEvents,
}).make({
  init: () => null,
  update: {
    ClickedRefreshModels: ($) => $.emit(AgentsSectionEvents.ClickedRefreshModels()),
    ChangedAgentPermissionMode: ($, payload) => $.emit(AgentsSectionEvents.ChangedAgentPermissionMode(payload)),
    ChangedAgentDefaultModel: ($, payload) => $.emit(AgentsSectionEvents.ChangedAgentDefaultModel(payload)),
    ChangedAgentDefaultEffort: ($, payload) => $.emit(AgentsSectionEvents.ChangedAgentDefaultEffort(payload)),
    ToggledAgentModel: ($, payload) => $.emit(AgentsSectionEvents.ToggledAgentModel(payload)),
    ClickedSelectAllAgentModels: ($, payload) => $.emit(AgentsSectionEvents.ClickedSelectAllAgentModels(payload)),
    ClickedClearAgentModels: ($, payload) => $.emit(AgentsSectionEvents.ClickedClearAgentModels(payload)),
  },
  view: (h) => {
    const state: AgentsViewState = {
      agents: h.props.agents,
      connected: h.props.connected,
      saving: h.props.saving,
      providerCatalog: h.props.providerCatalog,
      modelsLoading: h.props.modelsLoading,
    }
    return h.div.class("settings-agents-section").children(
      h.div.class("settings-section-header-row").children(
        h.h3.class("settings-section-title").children("Agents"),
        Button(h, {
          props: { disabled: !state.connected || h.props.refreshing || state.modelsLoading },
          onPress: AgentsSectionMessage.ClickedRefreshModels(),
        })
          .class("btn", "btn-secondary", "settings-small-btn")
          .children(h.props.refreshing ? "Refreshing…" : "Refresh models"),
      ),
      h.p.class("settings-hint").children(
        "Configure each agent's permission mode, default model and effort, and which models appear in the prompt input.",
      ),
      h.props.modelsError != null &&
        h.div.attr("role", "alert").class("settings-alert").children(h.props.modelsError),
      h.div.class("settings-agent-list").children(
        ProviderKinds.map((provider) => AgentCard(h, state, provider)),
      ),
    )
  },
})

/**
 * ```
 * section.settings-agent-card
 * ├─ h4  the agent
 * ├─ select "Permission mode"
 * ├─ select "Default model"
 * ├─ select "Default effort"
 * └─ ModelsField
 * ```
 */
const AgentCard = (h: H, state: AgentsViewState, provider: ProviderKind) => {
  const { connected, saving } = state
  const label = providerLabel(provider)
  const agentSettings = state.agents[provider]
  const visibleModels = visibleModelsForProvider(catalogForProvider(state.providerCatalog, provider), agentSettings)
  const defaultModelOptions =
    agentSettings.defaultModel !== null && !visibleModels.some((m) => m.id === agentSettings.defaultModel)
      ? [{ id: agentSettings.defaultModel, name: agentSettings.defaultModel }, ...visibleModels]
      : visibleModels
  return h.section
    .key(provider)
    .attr("aria-label", label)
    .class("settings-agent-card")
    .children(
      h.h4.class("settings-agent-card-title").children(ProviderName(h, provider)),
      selectMenu(h, {
        key: `${provider}:permission`,
        label: "Permission mode",
        fieldClass: "settings-field",
        labelClass: "settings-field-label",
        value: agentSettings.permissionMode,
        options: permissionModeOptionsFor(provider),
        disabled: !connected || saving,
        onPick: (value) =>
          AgentsSectionMessage.ChangedAgentPermissionMode({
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
        disabled: !connected || saving || (state.modelsLoading && defaultModelOptions.length === 0),
        onPick: (value) =>
          AgentsSectionMessage.ChangedAgentDefaultModel({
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
          AgentsSectionMessage.ChangedAgentDefaultEffort({
            provider,
            effort: parseEffortLevel(value),
          }),
      }),
      ModelsField(h, state, provider),
    )
}

/**
 * ```
 * div.settings-field
 * ├─ div.settings-models-header-row  "Models in prompt input", n / m shown, Select all, Clear
 * ├─ div.settings-model-checklist    ModelOption (one per model) | hint | error
 * └─ p.settings-hint                 (none selected)
 * ```
 */
const ModelsField = (h: H, state: AgentsViewState, provider: ProviderKind) => {
  const { connected, saving } = state
  const agentSettings = state.agents[provider]
  const entry = catalogForProvider(state.providerCatalog, provider)
  const catalogModels = entry?.models ?? []
  const visibleSet = agentSettings.visibleModels === null ? null : new Set(agentSettings.visibleModels)
  const selectedCount = visibleSet === null
    ? catalogModels.length
    : catalogModels.filter((m) => visibleSet.has(m.id)).length
  return h.div.class("settings-field").children(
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
            onPress: AgentsSectionMessage.ClickedSelectAllAgentModels({ provider }),
          })
            .class("settings-text-link-btn")
            .children("Select all"),
          Button(h, {
            props: {
              disabled: !connected ||
                saving ||
                (agentSettings.visibleModels !== null && agentSettings.visibleModels.length === 0),
            },
            onPress: AgentsSectionMessage.ClickedClearAgentModels({ provider }),
          })
            .class("settings-text-link-btn")
            .children("Clear"),
        ),
    ),
    entry?.error != null
      ? h.div.attr("role", "alert").class("settings-alert").children(entry.error)
      : catalogModels.length === 0
      ? h.p.class("settings-hint").children(
        state.modelsLoading ? "Loading available models…" : "No models reported.",
      )
      : h.div.class("settings-model-checklist").children(
        catalogModels.map((model) =>
          ModelOption(h, state, provider, model, visibleSet === null || visibleSet.has(model.id))
        ),
      ),
    catalogModels.length > 0 &&
      selectedCount === 0 &&
      h.p.class("settings-hint").children(
        "No models selected — the prompt input will fall back to the agent default.",
      ),
  )
}

/** A model's checkbox, name, id (when it differs) and description. */
const ModelOption = (
  h: H,
  state: AgentsViewState,
  provider: ProviderKind,
  model: CatalogModel,
  checked: boolean,
) =>
  h.label.key(model.id).class("settings-model-option-row").children(
    checkbox(h, {
      key: `${provider}:model:${model.id}`,
      checked,
      disabled: !state.connected || state.saving,
      onToggle: (nextChecked) =>
        AgentsSectionMessage.ToggledAgentModel({
          provider,
          modelId: model.id,
          checked: nextChecked,
        }),
    }),
    h.span.class("settings-model-option-text").children(
      h.span.class("settings-model-option-title-row").children(
        h.span(model.name),
        model.name !== model.id &&
          h.span.class("settings-model-option-id").children(model.id),
      ),
      model.description !== undefined &&
        model.description !== "" &&
        h.span.class("settings-model-option-desc").children(model.description),
    ),
  )
