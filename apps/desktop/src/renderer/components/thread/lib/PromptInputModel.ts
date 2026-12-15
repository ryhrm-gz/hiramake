import { Schema } from "effect"
import { UiSchema } from "effect/ui"
import { PromptTrigger } from "./promptTrigger"

export const PromptInputModel = Schema.Struct({
  /** What the open menu completes, or null while it is closed. */
  trigger: Schema.NullOr(PromptTrigger),
  highlighted: Schema.Int,
  /** Where the trigger the user closed the menu on starts: typing on doesn't reopen it. */
  dismissedAt: Schema.NullOr(Schema.Int),
  /** The highlighted row is scrolled out of the menu, so its details have nothing to sit beside. */
  detailHidden: Schema.Boolean,
})
export type PromptInputModel = typeof PromptInputModel.Type

export const PromptInputMessage = UiSchema.TaggedEnum({
  UpdatedText: { value: Schema.String, caret: Schema.NullOr(Schema.Int) },
  /** `caret` is null while text is selected. */
  MovedCaret: { caret: Schema.NullOr(Schema.Int) },
  HighlightedSuggestion: { index: Schema.Int },
  PickedSuggestion: { text: Schema.String },
  DismissedMenu: {},
  BlurredInput: {},
  PlacedDetail: { hidden: Schema.Boolean },
  PressedSendKey: {},
})
export type PromptInputMessage = typeof PromptInputMessage.Type

export const PromptInputEvents = UiSchema.TaggedEnum({
  Updated: { value: Schema.String },
  Submitted: {},
})
export type PromptInputEvents = typeof PromptInputEvents.Type
