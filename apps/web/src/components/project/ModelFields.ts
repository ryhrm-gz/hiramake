import type { Html } from "effect/ui/html";
import { type Language } from "@hiramake/i18n";
import type { ModelChoice, ProviderKind } from "@hiramake/protocol";
import { t } from "../../services/AppLanguage";
import { selectMenu } from "../kit/SelectMenu";
import { effortOptions, modelOptions, type Models, withEffort, withOption } from "./lib/modelChoice";

/**
 * Picks a model and, if it has levels, how hard it thinks.
 *
 * ```
 * div
 * ├─ selectMenu  the model
 * └─ selectMenu  its level
 * ```
 */
export const ModelFields = <M>(
  h: Html.H<M>,
  {
    id,
    label,
    choice,
    models,
    providers,
    withDefaults,
    disabled = false,
    onPick,
    language,
  }: {
    readonly id: string;
    /** Whose model it is, for screen readers. */
    readonly label: string;
    readonly choice: ModelChoice;
    readonly models: Models;
    /** Without any, all of them. */
    readonly providers?: ReadonlyArray<ProviderKind> | undefined;
    /** Whether the defaults can be picked. */
    readonly withDefaults?: boolean | undefined;
    readonly disabled?: boolean | undefined;
    readonly onPick: (choice: ModelChoice) => M;
    readonly language?: Language | undefined;
  },
) => {
  const effort = effortOptions(models, choice, { withDefaults, language });
  return h.div.class("flex flex-wrap items-center gap-1 -mx-2").children(
    selectMenu(h, {
      key: `${id}:model`,
      label,
      ...modelOptions(models, choice, { providers, withDefaults, language }),
      disabled,
      onPick: (value) => onPick(withOption(models, choice, value)),
    }),
    effort !== null &&
      selectMenu(h, {
        key: `${id}:effort`,
        label: t(language)("project.effort"),
        ...effort,
        disabled,
        onPick: (value) => onPick(withEffort(choice, value)),
      }),
  );
};
