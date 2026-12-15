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
import { buttonClass } from "../kit/lib/styles"

const alertClass = "py-2 px-3 rounded-md bg-re-bg border border-re-ui text-re-tx text-xs"
const textLinkBtnClass = "py-0.5 px-1 text-xs text-bl cursor-pointer enabled:hover:text-tx disabled:cursor-not-allowed disabled:opacity-45"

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
 * div agents-section
 * ├─ div section-header-row  h3 "Agents", Refresh models
 * ├─ p hint
 * ├─ div alert (the catalog failed to load)
 * └─ div agent-list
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
    return h.div.class("flex flex-col gap-3").children(
      h.div.class("flex items-center justify-between gap-3 flex-wrap").children(
        h.h3.class("text-sm font-semibold").children("Agents"),
        Button(h, {
          props: { disabled: !state.connected || h.props.refreshing || state.modelsLoading },
          onPress: AgentsSectionMessage.ClickedRefreshModels(),
        })
          .class(buttonClass("secondary", "sm"))
          .children(h.props.refreshing ? "Refreshing…" : "Refresh models"),
      ),
      h.p.class("text-xs text-tx-2").children(
        "Configure each agent's permission mode, default model and effort, and which models appear in the prompt input.",
      ),
      h.props.modelsError != null &&
        h.div.attr("role", "alert").class(alertClass).children(h.props.modelsError),
      h.div.class("flex flex-col gap-3").children(
        ProviderKinds.map((provider) => AgentCard(h, state, provider)),
      ),
    )
  },
})

/**
 * ```
 * section agent-card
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
    .class("flex flex-col gap-2.5 p-3.5 rounded-lg border border-ui bg-bg-2")
    .children(
      h.h4.class("text-base font-semibold").children(ProviderName(h, provider)),
      selectMenu(h, {
        key: `${provider}:permission`,
        label: "Permission mode",
        fieldClass: "flex flex-col gap-1",
        labelClass: "text-xs text-tx-2",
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
        fieldClass: "flex flex-col gap-1",
        labelClass: "text-xs text-tx-2",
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
        fieldClass: "flex flex-col gap-1",
        labelClass: "text-xs text-tx-2",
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
 * div field
 * ├─ div models-header-row  "Models in prompt input", n / m shown, Select all, Clear
 * ├─ div model-checklist    ModelOption (one per model) | hint | error
 * └─ p hint                 (none selected)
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
  return h.div.class("flex flex-col gap-1").children(
    h.div.class("flex items-center justify-between gap-2 flex-wrap").children(
      h.div.class("flex items-center gap-2 flex-wrap").children(
        h.span.class("text-xs text-tx-2").children("Models in prompt input"),
        catalogModels.length > 0 &&
          h.span.class("text-2xs text-tx-2").children(
            `${selectedCount} / ${catalogModels.length} shown`,
          ),
      ),
      catalogModels.length > 0 &&
        h.div.class("flex items-center gap-1.5").children(
          Button(h, {
            props: { disabled: !connected || saving || agentSettings.visibleModels === null },
            onPress: AgentsSectionMessage.ClickedSelectAllAgentModels({ provider }),
          })
            .class(textLinkBtnClass)
            .children("Select all"),
          Button(h, {
            props: {
              disabled: !connected ||
                saving ||
                (agentSettings.visibleModels !== null && agentSettings.visibleModels.length === 0),
            },
            onPress: AgentsSectionMessage.ClickedClearAgentModels({ provider }),
          })
            .class(textLinkBtnClass)
            .children("Clear"),
        ),
    ),
    entry?.error != null
      ? h.div.attr("role", "alert").class(alertClass).children(entry.error)
      : catalogModels.length === 0
      ? h.p.class("text-xs text-tx-2").children(
        state.modelsLoading ? "Loading available models…" : "No models reported.",
      )
      : h.div.class("flex flex-col gap-1.5 max-h-60 overflow-y-auto py-2 px-2.5 rounded-md border border-ui bg-bg").children(
        catalogModels.map((model) =>
          ModelOption(h, state, provider, model, visibleSet === null || visibleSet.has(model.id))
        ),
      ),
    catalogModels.length > 0 &&
      selectedCount === 0 &&
      h.p.class("text-xs text-tx-2").children(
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
  h.label.key(model.id).class("flex items-start gap-2 text-sm cursor-pointer").children(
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
    h.span.class("flex flex-col gap-px min-w-0").children(
      h.span.class("flex items-baseline gap-1.5 flex-wrap").children(
        h.span(model.name),
        model.name !== model.id &&
          h.span.class("font-mono text-2xs text-tx-2").children(model.id),
      ),
      model.description !== undefined &&
        model.description !== "" &&
        h.span.class("text-2xs text-tx-2").children(model.description),
    ),
  )
