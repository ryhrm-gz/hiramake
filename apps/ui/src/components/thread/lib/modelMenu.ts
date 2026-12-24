import type { EffortLevel, ProviderCatalogEntry, ProviderModel } from "@hiramake/protocol";
import type { ComposerEffort, ComposerModel } from "@hiramake/protocol/window";
import { effortLabel, resolvedModelName } from "../../../state/WorkspaceState";

/** The models as the composer offers them. */
export const composerModels = (
  models: ReadonlyArray<ProviderModel>,
  catalog: ProviderCatalogEntry | null | undefined,
): ReadonlyArray<ComposerModel> =>
  models.map((model) => ({ value: model.id, label: model.name, resolved: resolvedModelName(model, catalog) }));

/** The levels as the composer offers them, with the agent's default while `hasDefault`. Null without any. */
export const composerEffort = (
  { value, options }: { readonly value: string; readonly options: ReadonlyArray<EffortLevel> },
  hasDefault: boolean,
): ComposerEffort | null =>
  options.length === 0
    ? null
    : {
        value,
        options: [
          ...(hasDefault ? [{ value: "", label: "Default" }] : []),
          ...options.map((level) => ({ value: level, label: effortLabel(level) })),
        ],
      };
