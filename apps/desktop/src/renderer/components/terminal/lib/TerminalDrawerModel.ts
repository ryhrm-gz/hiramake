import { Schema } from "effect"
import { UiSchema } from "effect/ui"

export const MIN_TERMINAL_HEIGHT = 140
export const MAX_TERMINAL_HEIGHT = 720
export const DEFAULT_TERMINAL_HEIGHT = 280

export const TerminalDrawerMessage = UiSchema.TaggedEnum({
  StartedDrag: {},
  DraggedEdge: { height: Schema.Int },
  EndedDrag: {},
})
export type TerminalDrawerMessage = typeof TerminalDrawerMessage.Type

export const TerminalDrawerEvents = UiSchema.TaggedEnum({
  Resized: { height: Schema.Int },
})
export type TerminalDrawerEvents = typeof TerminalDrawerEvents.Type
