import { type Language } from "@hiramake/i18n";
import {
  type AgentSettingsMap,
  type EffortLevel,
  isEffortLevel,
  type ModelChoice,
  type ProviderCatalogEntry,
  type ProviderKind,
  ProviderKinds,
} from "@hiramake/protocol";
import { t } from "../../../services/AppLanguage";
import {
  catalogForProvider,
  effortLabel,
  findModelMatch,
  modelDisplayName,
  providerLabel,
  supportedEffortsForModel,
  visibleModelsForProvider,
} from "../../../state/WorkspaceState";

export interface Models {
  readonly agentsSettings: typeof AgentSettingsMap.Type;
  readonly providerCatalog?: ReadonlyArray<ProviderCatalogEntry> | undefined;
}

interface Option {
  readonly value: string;
  readonly label: string;
}

/** What a new project's lead runs with, unless the user picks another. */
export const defaultChoice: ModelChoice = { provider: "claude", model: null, effort: null };

const modelValue = ({ provider, model }: Pick<ModelChoice, "provider" | "model">): string =>
  `${provider}/${model ?? ""}`;

interface ChoiceOptions {
  /** Without any, all of them. */
  readonly providers?: ReadonlyArray<ProviderKind> | undefined;
  /** Whether the defaults can be picked. A thread that has begun can't go back to them. */
  readonly withDefaults?: boolean | undefined;
  readonly language?: Language | undefined;
}

/**
 * The models to pick from, by their providers, each after its provider's default. The picked one is always there,
 * also by another of its ids, as a thread goes by the one that its agent tells.
 */
export const modelOptions = (
  { agentsSettings, providerCatalog }: Models,
  choice: ModelChoice,
  { providers = ProviderKinds, withDefaults = true, language }: ChoiceOptions = {},
): { readonly value: string; readonly groups: ReadonlyArray<ReadonlyArray<Option>> } => {
  const modelsOf = (provider: ProviderKind) =>
    visibleModelsForProvider(catalogForProvider(providerCatalog, provider), agentsSettings[provider])
      // Which is what the first one stands for.
      .filter(({ id }) => id !== "default");
  const known = choice.model === null ? undefined : findModelMatch(choice.model, modelsOf(choice.provider));
  const picked = known === undefined ? choice : { provider: choice.provider, model: known.id };
  const groups = providers.map((provider) => {
    const catalog = catalogForProvider(providerCatalog, provider);
    const named = (label: string) => `${providerLabel(provider)} · ${label}`;
    const isMissing = choice.provider === provider && choice.model !== null && known === undefined;
    return [
      ...(withDefaults || (choice.provider === provider && choice.model === null)
        ? [{ value: modelValue({ provider, model: null }), label: named(t(language)("common.default")) }]
        : []),
      ...(isMissing
        ? [{ value: modelValue(choice), label: named(modelDisplayName(choice.model, catalog) ?? choice.model) }]
        : []),
      ...modelsOf(provider).map(({ id, name }) => ({ value: modelValue({ provider, model: id }), label: named(name) })),
    ];
  });
  return { value: modelValue(picked), groups };
};

const effortsOf = ({ agentsSettings, providerCatalog }: Models, { provider, model }: ModelChoice) =>
  supportedEffortsForModel(
    model ?? agentsSettings[provider].defaultModel,
    catalogForProvider(providerCatalog, provider),
  );

/** The levels of the picked model, after its default. Null for a model without any. */
export const effortOptions = (
  models: Models,
  choice: ModelChoice,
  { withDefaults = true, language }: ChoiceOptions = {},
): { readonly value: string; readonly options: ReadonlyArray<Option> } | null => {
  const efforts = effortsOf(models, choice);
  if (efforts.length === 0) return null;
  const shown = (level: EffortLevel) => ({ value: level, label: effortLabel(level) });
  return {
    value: choice.effort ?? "",
    options: [
      ...(withDefaults || choice.effort === null ? [{ value: "", label: t(language)("common.default") }] : []),
      ...efforts.map(shown),
      ...(choice.effort !== null && !efforts.includes(choice.effort) ? [shown(choice.effort)] : []),
    ],
  };
};

/** `choice` with the model of `value` (`modelOptions`). */
export const withOption = (models: Models, choice: ModelChoice, value: string): ModelChoice => {
  const provider = ProviderKinds.find((kind) => value.startsWith(`${kind}/`)) ?? choice.provider;
  return withModel(models, choice, provider, value.slice(provider.length + 1));
};

/** `choice` with another model, an empty one for the default. Its level goes along if that model has it too. */
export const withModel = (models: Models, choice: ModelChoice, provider: ProviderKind, model: string): ModelChoice => {
  const picked = { ...choice, provider, model: model === "" ? null : model };
  const keeps = picked.effort !== null && effortsOf(models, picked).includes(picked.effort);
  return keeps ? picked : { ...picked, effort: null };
};

export const withEffort = (choice: ModelChoice, value: string): ModelChoice => ({
  ...choice,
  effort: isEffortLevel(value) ? value : null,
});
