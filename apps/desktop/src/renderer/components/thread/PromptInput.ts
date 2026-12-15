import { Layer, Schema } from "effect"
import { AsyncResult } from "effect/reactivity"
import { Command } from "effect/ui"
import { Html, HtmlCommand } from "effect/ui/html"
import { ListNavigation } from "effect/ui/kit"
import { type FileEntry, ProviderKind, type ProviderSkill } from "@ade/protocol"
import { type CommandError, failureMessage } from "../../services/Commands"
import { SendKey, sendsMessage } from "../../state/Preferences"
import { ProviderSkills, WorktreeFiles } from "../../services/PromptQueries"
import { menuId, optionId, PromptMenu, type PromptMenuState } from "./PromptMenu"
import { PromptInputEvents, PromptInputMessage, PromptInputModel } from "./lib/PromptInputModel"
import {
  completeTrigger,
  findTrigger,
  matchSkills,
  type PromptSuggestion,
  suggestionText,
} from "./lib/promptTrigger"
import { promptInputClass } from "./lib/styles"

type H = Html.H<PromptInputMessage>

const PromptInputProps = Schema.Struct({
  value: Schema.String,
  /** The folder whose files and skills are offered. */
  cwd: Schema.String,
  provider: ProviderKind,
  sendKey: SendKey,
  placeholder: Schema.String,
  disabled: Schema.Boolean,
  /** `reply` follows up in a thread, with its menu above; `start` starts one, with its menu below. */
  variant: Schema.Literals(["reply", "start"]),
  /** The id of the element the menu lines up with: the composer card. The text box when left out. */
  anchorId: Schema.optional(Schema.String),
})
type PromptInputProps = typeof PromptInputProps.Type

const PromptText = Html.ref("PromptText", "textarea")

/**
 * A message's text box. Typing `@` offers the folder's files and folders, and `/` at the start of the
 * message the agent's skills. The text stays the caller's: it passes `value` and stores what `Updated`
 * reports.
 *
 * ```
 * div prompt
 * ├─ textarea  PromptTextBox
 * └─ PromptMenu (while a trigger is typed)
 * ```
 */
export const PromptInput = Html.component({
  name: "PromptInput",
  props: PromptInputProps,
  model: PromptInputModel,
  message: PromptInputMessage,
  events: PromptInputEvents,
  queries: {
    files: {
      query: WorktreeFiles,
      args: ({ props, model }) =>
        model.trigger?.kind === "file" ? { path: props.cwd, query: model.trigger.query } : undefined,
    },
    skills: {
      query: ProviderSkills,
      args: ({ props, model }) =>
        model.trigger?.kind === "skill" ? { provider: props.provider, cwd: props.cwd } : undefined,
      // Another agent's skills would mislead while this one's load.
      dropPrevious: true,
    },
  },
}).make({
  init: () => ({ trigger: null, highlighted: 0, dismissedAt: null, detailHidden: false }),
  update: {
    UpdatedText: ($, { value, caret }) => {
      const trigger = findTrigger(value, caret ?? value.length)
      const dismissed = trigger !== null && trigger.start === $.model.dismissedAt
      return $.evolve({
        trigger: dismissed ? null : trigger,
        dismissedAt: dismissed ? $.model.dismissedAt : null,
        highlighted: 0,
        detailHidden: false,
      }).emit(PromptInputEvents.Updated({ value }))
    },
    // Moving the caret out of the trigger closes the menu; moving it into one doesn't open it.
    MovedCaret: ($, { caret }) => {
      const open = $.model.trigger
      if (open === null || caret === open.end) return $.model
      const trigger = caret === null ? null : findTrigger($.props.value, caret)
      return $.evolve({ trigger: trigger?.start === open.start ? trigger : null, highlighted: 0 })
    },
    HighlightedSuggestion: ($, { index }) =>
      index === $.model.highlighted ? $.model : $.evolve({ highlighted: index, detailHidden: false }),
    PickedSuggestion: ($, { text }) => {
      if ($.model.trigger === null) return $.model
      const completed = completeTrigger($.props.value, $.model.trigger, text)
      return $.evolve({ trigger: null })
        .emit(PromptInputEvents.Updated({ value: completed.value }))
        .run(Command.asNoop(HtmlCommand.Select.make({ ref: PromptText, options: { start: completed.caret } })))
    },
    DismissedMenu: ($) => $.evolve({ trigger: null, dismissedAt: $.model.trigger?.start ?? null }),
    BlurredInput: ($) => $.model.trigger === null ? $.model : $.evolve({ trigger: null }),
    PlacedDetail: ($, { hidden }) => $.evolve({ detailHidden: hidden }),
    PressedSendKey: ($) => $.evolve({ trigger: null }).emit(PromptInputEvents.Submitted()),
  },
  view: (h, model) => {
    const textBoxId = h.id("text-box")
    const menu = menuState(h.props, model, h.queries, h.props.anchorId ?? textBoxId)
    return h.div.id(textBoxId).class("flex flex-col").children(
      PromptTextBox(h, h.props, menu),
      menu !== null && PromptMenu(h, menu),
    )
  },
})

/** What the menu shows, or null while nothing is being completed. */
const menuState = (
  props: PromptInputProps,
  model: PromptInputModel,
  queries: {
    readonly files: AsyncResult.AsyncResult<ReadonlyArray<FileEntry>, CommandError>
    readonly skills: AsyncResult.AsyncResult<ReadonlyArray<ProviderSkill>, CommandError>
  },
  anchorId: string,
): PromptMenuState | null => {
  const { trigger } = model
  if (trigger === null) return null
  const found: AsyncResult.AsyncResult<ReadonlyArray<PromptSuggestion>, CommandError> = trigger.kind === "file"
    ? AsyncResult.map(queries.files, (entries) => entries.map((entry) => ({ _tag: "File", entry })))
    : AsyncResult.map(
      queries.skills,
      (skills) => matchSkills(skills, trigger.query).map((skill) => ({ _tag: "Skill", skill })),
    )
  const suggestions = AsyncResult.isSuccess(found) ? found.value : []
  return {
    kind: trigger.kind,
    suggestions,
    highlighted: Math.min(model.highlighted, suggestions.length - 1),
    notice: AsyncResult.match(found, {
      onInitial: () => "読み込み中…",
      onFailure: ({ cause }) => failureMessage(cause),
      onSuccess: ({ value }) =>
        value.length > 0
          ? null
          : trigger.kind === "file"
          ? "一致するファイルやフォルダはありません"
          : "一致するスキルはありません",
    }),
    detailHidden: model.detailHidden,
    side: props.variant === "reply" ? "top" : "bottom",
    anchorId,
  }
}

/** `textarea`: the message. While the menu is open, its keys move through it and pick from it first. */
const PromptTextBox = (h: H, props: PromptInputProps, menu: PromptMenuState | null) =>
  h.textarea
    .ref(PromptText)
    .attrs({
      "aria-label": "メッセージ",
      "aria-autocomplete": "list",
      "aria-haspopup": "listbox",
      "aria-controls": menu === null ? undefined : menuId(h),
      "aria-activedescendant": menu === null || menu.highlighted < 0 ? undefined : optionId(h, menu.highlighted),
      rows: props.variant === "reply" ? "1" : "2",
      placeholder: props.placeholder,
    })
    .class(promptInputClass(props.variant))
    .value(props.value)
    .disabled(props.disabled)
    .on("input", ({ value, selectionEnd }) => PromptInputMessage.UpdatedText({ value, caret: selectionEnd }))
    .on("selectionchange", ({ selectionStart, selectionEnd }) =>
      PromptInputMessage.MovedCaret({ caret: selectionStart === selectionEnd ? selectionEnd : null }))
    .on("blur", PromptInputMessage.BlurredInput())
    .on(
      "keydown",
      (press) =>
        (menu === null ? undefined : menuKey(menu, press)) ??
          (sendsMessage(props.sendKey, press) ? PromptInputMessage.PressedSendKey() : undefined),
      { preventDefault: true },
    )

/** What a key does in the open menu, or undefined for one that stays the text box's. */
const menuKey = (menu: PromptMenuState, press: Html.KeyPayload): PromptInputMessage | undefined => {
  if (press.composing || press.alt || press.ctrl || press.meta || press.shift) return undefined
  if (press.key === "Escape") return PromptInputMessage.DismissedMenu()
  const suggestion = menu.suggestions[menu.highlighted]
  if (suggestion === undefined) return undefined
  const last = menu.suggestions.length - 1
  switch (press.key) {
    case "ArrowDown":
      return PromptInputMessage.HighlightedSuggestion({ index: ListNavigation.step(menu.highlighted, last, 1) })
    case "ArrowUp":
      return PromptInputMessage.HighlightedSuggestion({ index: ListNavigation.step(menu.highlighted, last, -1) })
    case "Enter":
    case "Tab":
      return PromptInputMessage.PickedSuggestion({ text: suggestionText(suggestion) })
    default:
      return undefined
  }
}

export const promptQueriesLayer = Layer.mergeAll(WorktreeFiles.layer, ProviderSkills.layer)
