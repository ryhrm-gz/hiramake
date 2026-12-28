import { Context, Effect, Queue, Schema, Stream } from "effect";
import { Command } from "effect/ui";

/**
 * What the user says about a passage they have selected. An empty `comment` only quotes it. Without a `passage` it is
 * only text for the draft, as that of a message that was taken back.
 */
export const PassageComment = Schema.Struct({
  passage: Schema.String,
  comment: Schema.String,
  /** At once, with what is in the composer. */
  send: Schema.Boolean,
});
export type PassageComment = typeof PassageComment.Type;

interface Mailbox {
  readonly comments: Queue.Queue<PassageComment>;
  /** How many composers take from it: two for a moment, while one takes the place of another. */
  listeners: number;
}

/**
 * The comments on their way to a composer, by its tab's id. One waits there for a tab that is only about to open, as
 * when a reply is forwarded to it. A Reference, so neither side needs a Layer for it.
 */
const PassageComments = Context.Reference<Map<string, Mailbox>>("hiramake/web/PassageComments", {
  defaultValue: () => new Map(),
});

const mailboxOf = Effect.fnUntraced(function* (tabId: string) {
  const mailboxes = yield* PassageComments;
  const known = mailboxes.get(tabId);
  if (known !== undefined) return known;
  const mailbox: Mailbox = { comments: yield* Queue.unbounded<PassageComment>(), listeners: 0 };
  mailboxes.set(tabId, mailbox);
  return mailbox;
});

/** A tab's mailbox while its composer listens. It goes with the last one that does, unless something is still in it. */
const listenTo = (tabId: string) =>
  Effect.acquireRelease(
    Effect.tap(mailboxOf(tabId), (mailbox) => Effect.sync(() => mailbox.listeners++)),
    Effect.fnUntraced(function* (mailbox) {
      mailbox.listeners--;
      if (mailbox.listeners === 0 && (yield* Queue.size(mailbox.comments)) === 0) {
        (yield* PassageComments).delete(tabId);
      }
    }),
  );

/** The comments for the composer of the tab `tabId` that are made outside of it, as on a diff in the side panel. */
export const commentsFor = (tabId: string): Stream.Stream<PassageComment> =>
  Stream.unwrap(Effect.map(listenTo(tabId), ({ comments }) => Stream.fromQueue(comments)));

/** Puts a comment into the draft of the tab `tabId`, whether or not its composer is on the screen. */
export class AddPassageComment extends Command.Service<AddPassageComment>()("hiramake/web/AddPassageComment", {
  args: { tabId: Schema.String, comment: PassageComment },
}) {
  static readonly layer = this.toLayer(({ tabId, comment }) =>
    Effect.flatMap(mailboxOf(tabId), ({ comments }) => Effect.asVoid(Queue.offer(comments, comment))),
  );
}
