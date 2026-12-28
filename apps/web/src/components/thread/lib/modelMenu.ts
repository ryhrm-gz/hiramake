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
import type { ComposerAgent, ComposerEffort, ComposerModel } from "@hiramake/protocol/window";
import { currentLanguage, t } from "../../../services/AppLanguage";
import {
  catalogForProvider,
  effortLabel,
  providerLabel,
  resolvedModelName,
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
