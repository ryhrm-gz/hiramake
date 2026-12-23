import { Schema } from "effect";
import { UiSchema } from "effect/ui";
import type { Html as HtmlNS } from "effect/ui/html";
import { Html } from "effect/ui/html";
import { Button } from "effect/ui/kit";
import {
  AgentSettingsMap,
  EffortLevel,
  PermissionMode,
  ProviderCatalogEntry,
  ProviderKind,
  ProviderKinds,
} from "@hiramake/protocol";
import {
  catalogForProvider,
  effortOptionsForProvider,
  parseEffortLevel,
  parsePermissionMode,
  permissionModeOptionsFor,
  providerLabel,
  visibleModelsForProvider,
} from "../../state/WorkspaceState";
import { ProviderName } from "../icon/ProviderLogo";
import { checkbox } from "../kit/Check";
import { selectMenu } from "../kit/SelectMenu";
import { buttonClass } from "../kit/lib/styles";
import { SettingsGroup, SettingsRow } from "./SettingsRow";

const alertClass = "py-2 px-3 rounded-lg bg-re-bg border border-re-ui text-re-tx text-xs";
const textLinkBtnClass =
  "py-0.5 px-1 text-xs text-bl cursor-pointer enabled:hover:text-tx disabled:cursor-not-allowed disabled:opacity-45";

export const AgentsSectionMessage = UiSchema.TaggedEnum({
  ClickedRefreshModels: {},
  ChangedAgentPermissionMode: { provider: ProviderKind, permissionMode: PermissionMode },
  ChangedAgentDefaultModel: { provider: ProviderKind, model: Schema.NullOr(Schema.String) },
  ChangedAgentDefaultEffort: { provider: ProviderKind, effort: Schema.NullOr(EffortLevel) },
  ToggledAgentModel: { provider: ProviderKind, modelId: Schema.String, checked: Schema.Boolean },
  ClickedSelectAllAgentModels: { provider: ProviderKind },
  ClickedClearAgentModels: { provider: ProviderKind },
});
export type AgentsSectionMessage = typeof AgentsSectionMessage.Type;

export const AgentsSectionEvents = UiSchema.TaggedEnum({
  ClickedRefreshModels: {},
  ChangedAgentPermissionMode: { provider: ProviderKind, permissionMode: PermissionMode },
  ChangedAgentDefaultModel: { provider: ProviderKind, model: Schema.NullOr(Schema.String) },
  ChangedAgentDefaultEffort: { provider: ProviderKind, effort: Schema.NullOr(EffortLevel) },
  ToggledAgentModel: { provider: ProviderKind, modelId: Schema.String, checked: Schema.Boolean },
  ClickedSelectAllAgentModels: { provider: ProviderKind },
  ClickedClearAgentModels: { provider: ProviderKind },
});
export type AgentsSectionEvents = typeof AgentsSectionEvents.Type;

type H = HtmlNS.H<AgentsSectionMessage>;

interface AgentsViewState {
  readonly agents: AgentSettingsMap;
  readonly connected: boolean;
  readonly saving: boolean;
  readonly providerCatalog: ReadonlyArray<ProviderCatalogEntry> | undefined;
  readonly modelsLoading: boolean;
}

type CatalogModel = ProviderCatalogEntry["models"][number];

/**
 * Isolated agents configuration section, so what else the settings panel shows does not re-render
 * every provider card and model checklist.
 *
 * ```
 * div agents-section
 * ├─ div section-header-row  hint, Refresh models
 * ├─ div alert (the catalog failed to load)
 * └─ AgentCard (one per provider)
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
    };
    return h.div.class("flex flex-col gap-7").children(
      h.div.class("flex items-start justify-between gap-6 px-2").children(
        h.p
          .class("text-xs text-tx-2")
          .children("各エージェントの権限モード、デフォルトの Model / Effort、入力欄に表示するモデルを設定します。"),
        Button(h, {
          props: { disabled: !state.connected || h.props.refreshing || state.modelsLoading },
          onPress: AgentsSectionMessage.ClickedRefreshModels(),
        })
          .class(buttonClass("secondary", "sm"), "shrink-0")
          .children(h.props.refreshing ? "更新中…" : "モデル一覧を更新"),
      ),
      h.props.modelsError != null && h.div.attr("role", "alert").class(alertClass).children(h.props.modelsError),
      ProviderKinds.map((provider) => AgentCard(h, state, provider)),
    );
  },
});

/**
 * ```
 * section agent
 * ├─ h3  the agent
 * └─ div card
 *    ├─ AgentSelectRow "Permission mode"
 *    ├─ AgentSelectRow "Default model"
 *    ├─ AgentSelectRow "Default effort"
 *    └─ ModelsField
 * ```
 */
const AgentCard = (h: H, state: AgentsViewState, provider: ProviderKind) => {
  const { connected, saving } = state;
  const agentSettings = state.agents[provider];
  const visibleModels = visibleModelsForProvider(catalogForProvider(state.providerCatalog, provider), agentSettings);
  const defaultModelOptions =
    agentSettings.defaultModel !== null && !visibleModels.some((m) => m.id === agentSettings.defaultModel)
      ? [{ id: agentSettings.defaultModel, name: agentSettings.defaultModel }, ...visibleModels]
      : visibleModels;
  return SettingsGroup(
    h,
    { label: providerLabel(provider), heading: ProviderName(h, provider) },
    AgentSelectRow(h, {
      key: `${provider}:permission`,
      label: "権限モード",
      value: agentSettings.permissionMode,
      options: permissionModeOptionsFor(provider),
      disabled: !connected || saving,
      onPick: (value) =>
        AgentsSectionMessage.ChangedAgentPermissionMode({
          provider,
          permissionMode: parsePermissionMode(value),
        }),
    }),
    AgentSelectRow(h, {
      key: `${provider}:default-model`,
      label: "デフォルト Model",
      value: agentSettings.defaultModel ?? "",
      options: [
        { value: "", label: "エージェントのデフォルト" },
        ...defaultModelOptions.map((opt) => ({ value: opt.id, label: opt.name })),
      ],
      disabled: !connected || saving || (state.modelsLoading && defaultModelOptions.length === 0),
      onPick: (value) =>
        AgentsSectionMessage.ChangedAgentDefaultModel({
          provider,
          model: value === "" ? null : value,
        }),
    }),
    AgentSelectRow(h, {
      key: `${provider}:default-effort`,
      label: "デフォルト Effort",
      value: agentSettings.defaultEffort ?? "",
      options: [{ value: "", label: "エージェントのデフォルト" }, ...effortOptionsForProvider(provider)],
      disabled: !connected || saving,
      onPick: (value) =>
        AgentsSectionMessage.ChangedAgentDefaultEffort({
          provider,
          effort: parseEffortLevel(value),
        }),
    }),
    ModelsField(h, state, provider),
  ).key(provider);
};

/** A setting row ending in a select, which carries the row's title as its own name. */
const AgentSelectRow = (
  h: H,
  options: Pick<
    Parameters<typeof selectMenu<AgentsSectionMessage>>[1],
    "key" | "label" | "value" | "options" | "disabled" | "onPick"
  >,
) =>
  SettingsRow(
    h,
    { title: options.label },
    selectMenu(h, { ...options, labelClass: "sr-only", fieldClass: "min-w-0", variant: "inline" }),
  );

/**
 * ```
 * div field
 * ├─ div models-header-row  "Models in prompt input", n / m shown, Select all, Clear
 * ├─ div model-checklist    ModelOption (one per model) | hint | error
 * └─ p hint                 (none selected)
 * ```
 */
const ModelsField = (h: H, state: AgentsViewState, provider: ProviderKind) => {
  const { connected, saving } = state;
  const agentSettings = state.agents[provider];
  const entry = catalogForProvider(state.providerCatalog, provider);
  const catalogModels = entry?.models ?? [];
  const visibleSet = agentSettings.visibleModels === null ? null : new Set(agentSettings.visibleModels);
  const selectedCount =
    visibleSet === null ? catalogModels.length : catalogModels.filter((m) => visibleSet.has(m.id)).length;
  return h.div.class("flex flex-col gap-2 py-3.5").children(
    h.div.class("flex items-center justify-between gap-2 flex-wrap").children(
      h.div
        .class("flex items-center gap-2 flex-wrap")
        .children(
          h.span.class("text-sm").children("入力欄に表示するモデル"),
          catalogModels.length > 0 &&
            h.span.class("text-2xs text-tx-2").children(`${selectedCount} / ${catalogModels.length} 件を表示`),
        ),
      catalogModels.length > 0 &&
        h.div.class("flex items-center gap-1.5").children(
          Button(h, {
            props: { disabled: !connected || saving || agentSettings.visibleModels === null },
            onPress: AgentsSectionMessage.ClickedSelectAllAgentModels({ provider }),
          })
            .class(textLinkBtnClass)
            .children("すべて選択"),
          Button(h, {
            props: {
              disabled:
                !connected ||
                saving ||
                (agentSettings.visibleModels !== null && agentSettings.visibleModels.length === 0),
            },
            onPress: AgentsSectionMessage.ClickedClearAgentModels({ provider }),
          })
            .class(textLinkBtnClass)
            .children("クリア"),
        ),
    ),
    entry?.error != null
      ? h.div.attr("role", "alert").class(alertClass).children(entry.error)
      : catalogModels.length === 0
        ? h.p
            .class("text-xs text-tx-2")
            .children(state.modelsLoading ? "利用可能なモデルを読み込み中…" : "利用可能なモデルがありません。")
        : h.div
            .class("flex flex-col gap-1.5 max-h-60 overflow-y-auto py-2 px-2.5 rounded-lg border border-ui bg-bg")
            .children(
              catalogModels.map((model) =>
                ModelOption(h, state, provider, model, visibleSet === null || visibleSet.has(model.id)),
              ),
            ),
    catalogModels.length > 0 &&
      selectedCount === 0 &&
      h.p
        .class("text-xs text-tx-2")
        .children("モデルが選択されていません — 入力欄ではエージェントのデフォルトが使用されます。"),
  );
};

/** A model's checkbox, name, id (when it differs) and description. */
const ModelOption = (h: H, state: AgentsViewState, provider: ProviderKind, model: CatalogModel, checked: boolean) =>
  h.label
    .key(model.id)
    .class("flex items-start gap-2 text-sm cursor-pointer")
    .children(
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
      h.span
        .class("flex flex-col gap-px min-w-0")
        .children(
          h.span
            .class("flex items-baseline gap-1.5 flex-wrap")
            .children(
              h.span(model.name),
              model.name !== model.id && h.span.class("font-mono text-2xs text-tx-2").children(model.id),
            ),
          model.description !== undefined &&
            model.description !== "" &&
            h.span.class("text-2xs text-tx-2").children(model.description),
        ),
    );
