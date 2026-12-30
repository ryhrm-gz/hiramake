import { type Language } from "@hiramake/i18n";
import {
  type AgentSettingsMap,
  type EffortLevel,
  isMentionable,
  type ProviderCatalogEntry,
  type ProviderKind,
  ProviderKinds,
  type ProviderModel,
} from "@hiramake/protocol";
import type { ComposerAgent, ComposerEffort, ComposerModel, ComposerState } from "@hiramake/protocol/window";
import { currentLanguage, t } from "../../../services/AppLanguage";
import {
  catalogForProvider,
  effortLabel,
  providerLabel,
  resolvedModelName,
  resolveNewThreadEffort,
  resolveNewThreadModel,
  visibleModelsForProvider,
} from "../../../state/WorkspaceState";

/** The models as the composer offers them. */
export const composerModels = (
  models: ReadonlyArray<ProviderModel>,
  catalog: ProviderCatalogEntry | null | undefined,
): ReadonlyArray<ComposerModel> =>
  models.map((model) => ({ value: model.id, label: model.name, resolved: resolvedModelName(model, catalog) }));

/**
 * The models that a message can name, of every provider that has some. The agent's default is none of them: it is no
 * name to call a model by.
 */
export const mentionableModels = (
  settings: typeof AgentSettingsMap.Type,
  catalog: ReadonlyArray<ProviderCatalogEntry> | undefined,
): ReadonlyArray<ComposerAgent> =>
  ProviderKinds.flatMap((provider) => {
    const entry = catalogForProvider(catalog, provider);
    const models = visibleModelsForProvider(entry, settings[provider]).filter(
      ({ id }) => id !== "default" && isMentionable({ provider, model: id }),
    );
    return models.length === 0 ? [] : [{ provider, models: composerModels(models, entry) }];
  });

/** The name of a model that was mentioned: its id if it is not to be had any more, and the provider's without one. */
export const mentionedName = (
  mentionable: ReadonlyArray<ComposerAgent>,
  { provider, model }: { readonly provider: ProviderKind; readonly model: string | null },
): string =>
  mentionable.find((agent) => agent.provider === provider)?.models.find(({ value }) => value === model)?.label ??
  model ??
  providerLabel(provider);

/** The levels as the composer offers them, with the agent's default while `hasDefault`. Null without any. */
export const composerEffort = (
  { value, options }: { readonly value: string; readonly options: ReadonlyArray<EffortLevel> },
  hasDefault: boolean,
  language: Language = currentLanguage(),
): ComposerEffort | null =>
  options.length === 0
    ? null
    : {
        value,
        options: [
          ...(hasDefault ? [{ value: "", label: t(language)("common.default") }] : []),
          ...options.map((level) => ({ value: level, label: effortLabel(level) })),
        ],
      };

/** What tells which models there are to start a thread with. */
interface Offer {
  readonly agentsSettings: typeof AgentSettingsMap.Type;
  readonly providerCatalog?: ReadonlyArray<ProviderCatalogEntry> | undefined;
  /** The agents whose models are being read. */
  readonly modelsLoading?: ReadonlyArray<ProviderKind> | undefined;
}

/** What is picked to start a thread with. The model and the effort are empty until the user has picked them. */
interface Picked {
  readonly provider: ProviderKind;
  readonly model: string;
  readonly effort: string;
}

/** What the thread will run with: what is picked, or else the defaults of the settings and of the provider. */
export const resolvePicked = (offer: Offer, { provider, model: picked, effort }: Picked) => {
  const agentSettings = offer.agentsSettings[provider];
  const catalog = catalogForProvider(offer.providerCatalog, provider);
  const model = resolveNewThreadModel(
    picked,
    visibleModelsForProvider(catalog, agentSettings),
    catalog,
    agentSettings.defaultModel,
  );
  return {
    agentSettings,
    catalog,
    model,
    effort: resolveNewThreadEffort(effort, model, catalog, agentSettings.defaultEffort),
  };
};

/** Every provider's models to start a thread with and, when the one picked has levels, the efforts. */
export const modelsToStart = (
  offer: Offer,
  picked: Picked,
  language?: Language,
): Pick<ComposerState, "provider" | "model" | "agents" | "effort"> => {
  const { agentSettings, catalog, model, effort } = resolvePicked(offer, picked);
  return {
    provider: picked.provider,
    model,
    agents: ProviderKinds.map((provider) => ({ provider, models: modelsOf(offer, provider, language) })),
    effort: composerEffort(effort, agentSettings.defaultEffort === null && catalog?.defaultEffort == null, language),
  };
};

/** The models of `provider`, or else what stands in for them. */
const modelsOf = (offer: Offer, provider: ProviderKind, language?: Language): ReadonlyArray<ComposerModel> => {
  const catalog = catalogForProvider(offer.providerCatalog, provider);
  const visible = visibleModelsForProvider(catalog, offer.agentsSettings[provider]);
  if (visible.length > 0) return composerModels(visible, catalog);
  const tr = t(language);
  return [
    {
      value: "",
      label: offer.modelsLoading?.includes(provider) === true ? tr("common.loading") : tr("common.default"),
      resolved: null,
    },
  ];
};
