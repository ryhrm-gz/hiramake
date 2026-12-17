import { Context, Effect, Layer, Schedule, Schema, Stream } from "effect"
import { Sse } from "effect/encoding"
import { HttpClient, HttpClientRequest } from "effect/http"
import { EventMessage, type StoredEvent } from "@ade/protocol"
import { DesktopBridge } from "./DesktopBridge"

export type EventStreamItem =
  /** Connected, with the outline of everything `missed`; what was said and done in a thread is not in it. */
  | { readonly _tag: "CaughtUp"; readonly missed: ReadonlyArray<StoredEvent> }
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

/** How long to wait between attempts to reach the server again; it never gives up. */
export const reconnectSchedule = Schedule.min([Schedule.exponential("500 millis"), Schedule.spaced("10 seconds")])

/** Live SSE client for GET /events, resuming from `afterSeq`: one `CaughtUp`, then each event as it happens. */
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
              Stream.pipeThroughChannel(Sse.decodeDataSchema(EventMessage)),
              Stream.mapAccum(
                (): Array<StoredEvent> | null => [],
                (missed, { data }): readonly [Array<StoredEvent> | null, ReadonlyArray<EventStreamItem>] => {
                  if ("_tag" in data) return [null, [{ _tag: "CaughtUp", missed: missed ?? [] }]]
                  if (missed === null) return [null, [{ _tag: "Event", stored: data }]]
                  missed.push(data)
                  return [missed, []]
                },
              ),
            )
            return Stream.concat(
              events,
              Stream.fail(new EventsDisconnected({ message: "イベントストリームが切断されました" })),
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
