import { LanguageCodes } from "@hiramake/i18n";
import { Schema } from "effect";

// The prompts the app sends agents, which the user can write anew in the settings. Their built-in texts are in
// `packages/i18n/locales/<lang>/prompts`, a file for each part.

export const PromptVariables = ["branch", "base", "remote", "pr_url", "request"] as const;
export type PromptVariable = (typeof PromptVariables)[number];

interface PromptLayout {
  /** In the order they are sent. Of a section with several parts only the one that fits the situation is. */
  readonly sections: ReadonlyArray<ReadonlyArray<string>>;
  /** What stands in the text as `{branch}`, and is filled in when it is sent. */
  readonly variables: ReadonlyArray<PromptVariable>;
}

/** Those named like a `GitAction` are what an agent is asked to do for it. */
export const PromptLayouts = {
  commit: { sections: [["text"]], variables: [] },
  commitAndPush: { sections: [["text"]], variables: ["branch", "remote"] },
  createPullRequest: { sections: [["text"]], variables: ["branch", "base", "remote"] },
  resolveConflicts: {
    sections: [
      ["rules"],
      ["prepareConflicted", "prepareMerge", "prepareLocalMerge"],
      ["resolve"],
      ["finishPush", "finishNoPush"],
      ["report"],
    ],
    variables: ["branch", "base", "remote"],
  },
  fixChecks: { sections: [["text"]], variables: ["pr_url", "branch", "remote"] },
  addressReview: { sections: [["text"]], variables: ["pr_url", "branch", "remote"] },
  /** The title of a thread, which its tab, the history and the sidebar show. */
  threadTitle: { sections: [["text"]], variables: ["request"] },
  branchName: { sections: [["text"]], variables: ["request"] },
} as const satisfies Record<string, PromptLayout>;

export type PromptId = keyof typeof PromptLayouts;
export const PromptIds = Object.keys(PromptLayouts) as ReadonlyArray<PromptId>;

/** The built-in text in a language, or the user's own. */
export const PromptChoice = Schema.Literals([...LanguageCodes, "custom"]);
export type PromptChoice = typeof PromptChoice.Type;

export const PromptSetting = Schema.Struct({
  /** Null until the user picks one: the built-in text in the app's language. */
  choice: Schema.NullOr(PromptChoice),
  /** What the user has written. It is kept while a built-in text is picked, until the prompt is reset. */
  custom: Schema.NullOr(
    Schema.Struct({
      /** The language of the built-in text it was made from. */
      from: Schema.Literals(LanguageCodes),
      /** The text of every part. An empty one is not sent. */
      parts: Schema.Record(Schema.String, Schema.String),
    }),
  ),
});
export type PromptSetting = typeof PromptSetting.Type;

const ofEach = <A>(make: (id: PromptId) => A): Record<PromptId, A> =>
  Object.fromEntries(PromptIds.map((id) => [id, make(id)])) as Record<PromptId, A>;

export const PromptSettings = Schema.Struct(ofEach(() => PromptSetting));
export type PromptSettings = typeof PromptSettings.Type;

/** Each prompt that is there is replaced as a whole. */
export const PromptSettingsPatch = Schema.Struct(ofEach(() => Schema.optional(PromptSetting)));

export const defaultPromptSettings: PromptSettings = ofEach(() => ({ choice: null, custom: null }));

export const applyPromptSettingsUpdate = (
  settings: PromptSettings,
  update: typeof PromptSettingsPatch.Type | undefined,
): PromptSettings => (update === undefined ? settings : ofEach((id) => update[id] ?? settings[id]));
