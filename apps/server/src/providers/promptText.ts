import { builtInPrompt } from "@hiramake/i18n";
import type { PromptId, PromptSetting, PromptVariable, Settings } from "@hiramake/protocol";
import { getServerLanguage } from "../host/ServerLanguage";

/** The text of a part before its variables are filled in: the user's own, or the built-in one. */
const partText = (id: PromptId, part: string, { choice, custom }: PromptSetting): string => {
  const key = `${id}.${part}`;
  if (choice === "custom") {
    return custom?.parts[part] ?? builtInPrompt(custom?.from ?? getServerLanguage(), key);
  }
  return builtInPrompt(choice ?? getServerLanguage(), key);
};

/**
 * A prompt as the settings have it: those of its `parts` that fit the situation, with the variables filled in. One
 * without a value stays as it is written, as does anything else in braces.
 */
export const promptText = (
  id: PromptId,
  { prompts }: Pick<Settings, "prompts">,
  variables: Partial<Record<PromptVariable, string>>,
  parts: ReadonlyArray<string> = ["text"],
): string =>
  parts
    .map((part) => partText(id, part, prompts[id]).trim())
    .filter((text) => text !== "")
    .join("\n\n")
    // All at once, so that nothing in a value is taken for a variable.
    .replace(/\{([a-z_]+)\}/g, (written, name: string) =>
      Object.hasOwn(variables, name) ? (variables[name as PromptVariable] ?? written) : written,
    );
