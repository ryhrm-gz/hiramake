import { Schema } from "effect";
import { UiSchema } from "effect/ui";

export const MIN_TERMINAL_HEIGHT = 140;
export const MAX_TERMINAL_HEIGHT = 720;

export const TerminalDrawerMessage = UiSchema.TaggedEnum({
  StartedDrag: {},
  DraggedEdge: { height: Schema.Int },
  EndedDrag: {},
});
export type TerminalDrawerMessage = typeof TerminalDrawerMessage.Type;

export const TerminalDrawerEvents = UiSchema.TaggedEnum({
  Resized: { height: Schema.Int },
  /** The edge was let go, so the drawer keeps the height it was last given. */
  FinishedResizing: {},
});
export type TerminalDrawerEvents = typeof TerminalDrawerEvents.Type;
