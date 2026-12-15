import { Schema } from "effect"
import { type FileEntry, formatFileMention, type ProviderSkill } from "@ade/protocol"

/** What is being typed at the caret that a menu can complete: a file after `@`, or a skill after `/`. */
export const PromptTrigger = Schema.Struct({
  kind: Schema.Literals(["file", "skill"]),
  /** Where its `@` or `/` is. */
  start: Schema.Int,
  /** The caret. */
  end: Schema.Int,
  query: Schema.String,
})
export type PromptTrigger = typeof PromptTrigger.Type

/** Where the caret is in the message. */
export const PromptCaret = Schema.Struct({
  at: Schema.Int,
  /** Where the text being typed starts: after the last mention before the caret. */
  typedFrom: Schema.Int,
})
export type PromptCaret = typeof PromptCaret.Type

// A Japanese input method types the full-width forms. A letter before the `@` makes it an address.
const FILE_TRIGGER = /(?<![\w.+-])[@＠]([^\s@＠"]*)$/
// Agents run a skill only at the start of the message. A second slash makes it a path.
const SKILL_TRIGGER = /^\s*[/／]([^\s/／]*)$/

/** The trigger that ends at the caret, if any. */
export const findTrigger = (value: string, { at, typedFrom }: PromptCaret): PromptTrigger | null => {
  const typed = value.slice(typedFrom, at)
  const skill = typedFrom === 0 ? SKILL_TRIGGER.exec(typed) : null
  if (skill !== null) {
    const query = skill[1]!
    return { kind: "skill", start: at - query.length - 1, end: at, query }
  }
  const file = FILE_TRIGGER.exec(typed)
  if (file !== null) {
    const query = file[1]!
    return { kind: "file", start: at - query.length - 1, end: at, query }
  }
  return null
}

/** One choice of the menu. */
export type PromptSuggestion =
  | { readonly _tag: "File"; readonly entry: FileEntry }
  | { readonly _tag: "Skill"; readonly skill: ProviderSkill }

/** What picking `suggestion` writes in the message. */
export const suggestionText = (suggestion: PromptSuggestion): string =>
  suggestion._tag === "Skill"
    ? `/${suggestion.skill.name}`
    : formatFileMention(suggestion.entry.kind === "directory" ? `${suggestion.entry.path}/` : suggestion.entry.path)

/**
 * Puts `text` in the trigger's place and the caret after it, with whitespace on both sides: an agent
 * doesn't see a mention that touches the text before it, as Japanese text would.
 */
export const completeTrigger = (
  value: string,
  trigger: PromptTrigger,
  text: string,
): { readonly value: string; readonly caret: number } => {
  const before = value.slice(0, trigger.start)
  const after = value.slice(trigger.end)
  const head = `${before}${before === "" || /\s$/.test(before) ? "" : " "}${text}`
  return { value: `${head}${/^\s/.test(after) ? "" : " "}${after}`, caret: head.length + 1 }
}

/** The skills that match `rawQuery`, best first: by how the name starts, then by name, then by description. */
export const matchSkills = (
  skills: ReadonlyArray<ProviderSkill>,
  rawQuery: string,
): ReadonlyArray<ProviderSkill> => {
  const query = rawQuery.toLowerCase()
  const rank = (skill: ProviderSkill): number => {
    const name = skill.name.toLowerCase()
    if (name.startsWith(query)) return 0
    if (name.includes(query)) return 1
    return skill.description.toLowerCase().includes(query) ? 2 : 3
  }
  return skills
    .map((skill) => ({ skill, rank: rank(skill) }))
    .filter((item) => item.rank < 3)
    .sort((a, b) => a.rank - b.rank)
    .map((item) => item.skill)
}

const MAX_TREE_ROWS = 6

/** `path` as one label per level of a tree; the outer folders of a deep path share the first. */
export const pathLevels = (path: string): ReadonlyArray<string> => {
  const parts = path.split("/")
  const joined = Math.max(1, parts.length - MAX_TREE_ROWS + 1)
  return [parts.slice(0, joined).join("/"), ...parts.slice(joined)]
}

/** A path's last part, and the folder it is in. */
export const splitPath = (path: string): { readonly name: string; readonly directory: string } => {
  const slash = path.lastIndexOf("/")
  return { name: path.slice(slash + 1), directory: slash < 0 ? "" : path.slice(0, slash) }
}
