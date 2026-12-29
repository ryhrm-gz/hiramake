import { Schema } from "effect";
import { UiSchema } from "effect/ui";
import { PassageComment } from "../../../services/PassageComments";
import { TerminalMountEvent } from "./TerminalMounts";

export const TerminalPanelModel = Schema.Struct({
  /** How often the terminal was opened, each time with a new connection. Before the first there is nothing to show. */
  opened: Schema.Int,
  /** Whether it was last opened for the user to type in it. */
  takesKeyboard: Schema.Boolean,
  connection: Schema.Literals(["connecting", "connected", "disconnected"]),
  /** Why it could not be opened. */
  error: Schema.NullOr(Schema.String),
});

export const TerminalPanelMessage = UiSchema.TaggedEnum({
  FoundServer: {},
  SucceededOpenTerminal: { takesKeyboard: Schema.Boolean },
  FailedOpenTerminal: { message: Schema.String },
  ClickedRetry: {},
  TerminalMounted: { event: TerminalMountEvent },
  Commented: PassageComment.fields,
});
export type TerminalPanelMessage = typeof TerminalPanelMessage.Type;

export const TerminalPanelEvents = UiSchema.TaggedEnum({
  /** Its shell has ended, as with `exit`. */
  Exited: {},
  /** On what is selected in it. */
  Commented: PassageComment.fields,
});
