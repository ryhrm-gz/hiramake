import { Context, Effect, Layer, Schema, Stream } from "effect"
import { Sse } from "effect/encoding"
import { HttpClient, HttpClientRequest } from "effect/http"
import { StoredEvent } from "@ade/protocol"
import { DesktopBridge } from "./DesktopBridge"

export type EventStreamItem =
  | { readonly _tag: "Connected" }
  | { readonly _tag: "Event"; readonly stored: StoredEvent }

export class EventsDisconnected extends Schema.TaggedError<EventsDisconnected>()("EventsDisconnected", {
  message: Schema.String,
}) {}

const errorMessage = (err: unknown): string => {
  if (err instanceof Error && err.message) return err.message
  if (typeof err === "object" && err !== null && "message" in err && typeof err.message === "string") {
    return err.message
  }
  return String(err)
}

/** Live SSE client for GET /events, resuming from `afterSeq`. */
export class AdeEvents extends Context.Service<AdeEvents, {
  readonly stream: (afterSeq: number) => Stream.Stream<EventStreamItem, EventsDisconnected>
}>()("ade/desktop/AdeEvents") {
  static readonly layer = Layer.effect(
    AdeEvents,
    Effect.gen(function*() {
      const { config } = yield* DesktopBridge
      const httpClient = (yield* HttpClient.HttpClient).pipe(
        HttpClient.filterStatusOk,
        HttpClient.withScope,
      )

      const stream = (afterSeq: number): Stream.Stream<EventStreamItem, EventsDisconnected> =>
        Stream.unwrap(
          Effect.gen(function*() {
            const req = HttpClientRequest.get(`${config.serverUrl}/events`).pipe(
              HttpClientRequest.setUrlParam("after", String(afterSeq)),
              HttpClientRequest.setHeader("accept", "text/event-stream"),
            )
            const res = yield* httpClient.execute(req)
            const events = res.stream.pipe(
              Stream.decodeText,
              Stream.pipeThroughChannel(Sse.decodeDataSchema(StoredEvent)),
              Stream.map((msg): EventStreamItem => ({ _tag: "Event", stored: msg.data })),
            )
            return Stream.concat(
              Stream.succeed<EventStreamItem>({ _tag: "Connected" }),
              Stream.concat(
                events,
                Stream.fail(new EventsDisconnected({ message: "Event stream closed" })),
              ),
            )
          }).pipe(Effect.mapError((err) => new EventsDisconnected({ message: errorMessage(err) }))),
        ).pipe(
          Stream.mapError((err) =>
            err instanceof EventsDisconnected
              ? err
              : new EventsDisconnected({ message: errorMessage(err) })
          ),
        )

      return AdeEvents.of({ stream })
    }),
  )
}
