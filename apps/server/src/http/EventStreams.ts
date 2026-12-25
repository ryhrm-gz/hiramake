import { Context, Deferred, Effect, Layer, Stream } from "effect";

/**
 * The streams of `/events` and `/notifications`, which never end by themselves. The server ends them as it stops, or it
 * would wait for them as for any open request.
 */
export class EventStreams extends Context.Service<
  EventStreams,
  {
    /** `stream`, until `closeAll`. */
    readonly untilClosed: <A, E, R>(stream: Stream.Stream<A, E, R>) => Stream.Stream<A, E, R>;
    readonly closeAll: Effect.Effect<void>;
  }
>()("hiramake/server/EventStreams") {
  static readonly layer = Layer.effect(
    EventStreams,
    Effect.gen(function* () {
      const closing = yield* Deferred.make<void>();
      return EventStreams.of({
        untilClosed: Stream.interruptWhen(Deferred.await(closing)),
        closeAll: Effect.asVoid(Deferred.succeed(closing, undefined)),
      });
    }),
  );
}
