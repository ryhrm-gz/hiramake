import { Schema } from "effect";

/** A reply that the user forwards to another thread. */
export const ForwardedReply = Schema.Struct({
  /** The thread it is from. */
  from: Schema.String,
  /** Null for a thread that is yet to be started. */
  to: Schema.NullOr(Schema.String),
  /** The reply as it was written, in Markdown. */
  text: Schema.String,
});
export type ForwardedReply = typeof ForwardedReply.Type;
