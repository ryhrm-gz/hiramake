import { Context, Effect, PubSub, Schema, Stream } from "effect";
import { Command } from "effect/ui";

/** What the user says about a passage they have selected. An empty `comment` only quotes it. */
export const PassageComment = Schema.Struct({
  passage: Schema.String,
  comment: Schema.String,
  /** At once, with what is in the composer. */
  send: Schema.Boolean,
});
export type PassageComment = typeof PassageComment.Type;

interface AddressedComment {
  readonly tabId: string;
  readonly comment: PassageComment;
}

/** The comments on their way to a composer. A Reference, so neither side needs a Layer for it. */
const PassageComments = Context.Reference<PubSub.PubSub<AddressedComment>>("hiramake/ui/PassageComments", {
  defaultValue: () => Effect.runSync(PubSub.unbounded<AddressedComment>()),
});

/** The comments for the composer of the tab `tabId` that are made outside of it, as on a diff in the side panel. */
export const commentsFor = (tabId: string): Stream.Stream<PassageComment> =>
  Stream.unwrap(Effect.map(PassageComments, Stream.fromPubSub)).pipe(
    Stream.filter((sent) => sent.tabId === tabId),
    Stream.map(({ comment }) => comment),
  );

/** Puts a comment into the draft of the tab `tabId`, whether or not its composer is on the screen. */
export class AddPassageComment extends Command.Service<AddPassageComment>()("hiramake/ui/AddPassageComment", {
  args: { tabId: Schema.String, comment: PassageComment },
}) {
  static readonly layer = this.toLayer((sent) =>
    Effect.flatMap(PassageComments, (comments) => Effect.asVoid(PubSub.publish(comments, sent))),
  );
}
