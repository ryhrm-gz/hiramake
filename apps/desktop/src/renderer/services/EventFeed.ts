import { Context, Effect, Layer, PubSub, type Scope, Stream } from "effect";
import type { EventStreamItem } from "./HiramakeEvents";

/**
 * Passes on what `LiveWorkspace` gets over the app's one `/events` connection. A connection per open thread
 * would run into the browser's limit of six to a host.
 */
export class EventFeed extends Context.Service<
  EventFeed,
  {
    readonly publish: (item: EventStreamItem) => Effect.Effect<void>;
    /** The stream has everything published from the moment this Effect is done. */
    readonly subscribe: Effect.Effect<Stream.Stream<EventStreamItem>, never, Scope.Scope>;
  }
>()("hiramake/desktop/EventFeed") {
  static readonly layer = Layer.effect(
    EventFeed,
    Effect.gen(function* () {
      const pubsub = yield* Effect.acquireRelease(PubSub.unbounded<EventStreamItem>(), PubSub.shutdown);
      return EventFeed.of({
        publish: (item) => Effect.asVoid(PubSub.publish(pubsub, item)),
        subscribe: Effect.map(PubSub.subscribe(pubsub), Stream.fromSubscription),
      });
    }),
  );
}
