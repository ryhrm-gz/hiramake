import { EditPrompt, PromptEditorEvent } from "../src/renderer/components/thread/lib/PromptEditor";

/**
 * What the message's text box reports once the user has typed `value`, for a `mounted(EditPrompt, ...)`
 * step: `TestHost` never runs the editor.
 */
export const typedPrompt = (value: string) =>
  PromptEditorEvent.Edited({ value, caret: { at: value.length, typedFrom: 0 } });

/** The editor showing `value`, for an `expectMount` step. */
export const shownPrompt = (value: string) => EditPrompt({ value, pick: null, provider: "claude" });
