import type { Html } from "effect/ui/html";
import {
  type EffortLevel,
  type ModelChoice,
  type ProviderCatalogEntry,
  ProviderKinds,
  type ProviderModel,
} from "@hiramake/protocol";
import {
  catalogForProvider,
  clampEffortToSupported,
  effortLabel,
  parseEffortLevel,
  providerOptions,
  supportedEffortsForModel,
} from "../../state/WorkspaceState";
import { ProviderLogo } from "../icon/ProviderLogo";
import { selectMenu } from "../kit/SelectMenu";
import type { SettingsPanelMessage } from "./lib/SettingsPanelModel";
import type { SettingsSectionState } from "./WorktreeSections";

type H = Html.H<SettingsPanelMessage>;

/** The models on offer, which the settings themselves don't hold. */
export interface AvailableModels {
  readonly catalog: ReadonlyArray<ProviderCatalogEntry> | undefined;
  readonly loading: boolean;
}

interface ModelSelectsOptions<V extends ModelChoice | null> {
  /** Starts the selects' keys. */
  readonly key: string;
  /** What the model is for; it starts the selects' labels, such as 「命名に使う」. */
  readonly purpose: string;
  readonly value: V;
  /** Names the provider's option that chooses none, where the setting may be null. */
  readonly noneLabel: null extends V ? string : null;
  readonly onPick: (value: V) => SettingsPanelMessage;
}

const providerOf = (value: string) => ProviderKinds.find((kind) => kind === value);

/**
 * `div`: the provider, then its model and (when the model has levels) the effort, unless none is chosen.
 * Side by side in a row with `wideControl`, and equally wide, so none moves with what the others show.
 */
export const ModelSelects = <V extends ModelChoice | null>(
  h: H,
  state: SettingsSectionState,
  models: AvailableModels,
  { key, purpose, value, noneLabel, onPick }: ModelSelectsOptions<V>,
) => {
  const disabled = !state.connected || state.saving;
  // Without a name for it, "none" is no option, so nothing picks null for a setting that can't be.
  const pick = (next: ModelChoice | null) => onPick(next as V);
  return h.div.class("grid grid-cols-3 gap-1.5").children(
    selectMenu(h, {
      key: `${key}:provider`,
      label: `${purpose} Provider`,
      value: value?.provider ?? "",
      options: [...(noneLabel === null ? [] : [{ value: "", label: noneLabel }]), ...providerOptions],
      disabled,
      labelClass: "sr-only",
      optionIcon: (option) => {
        const provider = providerOf(option);
        return provider !== undefined && ProviderLogo(h, provider, { size: "14px" });
      },
      onPick: (option) => {
        const provider = providerOf(option);
        return pick(provider === undefined ? null : { provider, model: null, effort: null });
      },
    }),
    value !== null && ModelAndEffort(h, state, models, { key, purpose, value, disabled, onPick: pick }),
  );
};

interface PartOptions {
  readonly key: string;
  readonly purpose: string;
  readonly value: ModelChoice;
  readonly disabled: boolean;
  readonly onPick: (value: ModelChoice) => SettingsPanelMessage;
}

const ModelAndEffort = (h: H, { settings }: SettingsSectionState, models: AvailableModels, options: PartOptions) => {
  const { provider, model } = options.value;
  const catalog = catalogForProvider(models.catalog, provider);
  const effortsOf = (id: string | null) =>
    supportedEffortsForModel(id ?? settings.agents[provider].defaultModel, catalog);
  return [
    ModelSelect(h, { ...options, available: catalog?.models ?? [], loading: models.loading, effortsOf }),
    EffortSelect(h, { ...options, supported: effortsOf(model) }),
  ];
};

/** The provider's models. A picked model keeps the effort as far as it has that level. */
const ModelSelect = (
  h: H,
  {
    key,
    purpose,
    value,
    available,
    disabled,
    loading,
    effortsOf,
    onPick,
  }: PartOptions & {
    readonly available: ReadonlyArray<ProviderModel>;
    readonly loading: boolean;
    readonly effortsOf: (model: string | null) => ReadonlyArray<EffortLevel>;
  },
) => {
  const chosen = value.model;
  const options =
    chosen === null || available.some((model) => model.id === chosen)
      ? available
      : [{ id: chosen, name: chosen }, ...available];
  return selectMenu(h, {
    key: `${key}:model`,
    label: `${purpose} Model`,
    value: chosen ?? "",
    options: [
      { value: "", label: "デフォルトのモデル" },
      ...options.map(({ id, name }) => ({ value: id, label: name })),
    ],
    disabled: disabled || (loading && options.length === 0),
    labelClass: "sr-only",
    onPick: (option) => {
      const model = option === "" ? null : option;
      const effort = value.effort === null ? null : clampEffortToSupported(value.effort, effortsOf(model));
      return onPick({ ...value, model, effort });
    },
  });
};

/** The model's effort levels, or nothing when it has none. */
const EffortSelect = (
  h: H,
  {
    key,
    purpose,
    value,
    supported,
    disabled,
    onPick,
  }: PartOptions & {
    readonly supported: ReadonlyArray<EffortLevel>;
  },
) => {
  const chosen = value.effort;
  const levels = chosen === null || supported.includes(chosen) ? supported : [chosen, ...supported];
  return (
    levels.length > 0 &&
    selectMenu(h, {
      key: `${key}:effort`,
      label: `${purpose} Effort`,
      value: chosen ?? "",
      options: [
        { value: "", label: "デフォルトの Effort" },
        ...levels.map((level) => ({ value: level, label: effortLabel(level) })),
      ],
      disabled,
      labelClass: "sr-only",
      onPick: (option) => onPick({ ...value, effort: parseEffortLevel(option) }),
    })
  );
};
