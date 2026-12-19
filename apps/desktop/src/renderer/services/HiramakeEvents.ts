import { Context, Effect, Layer, Schedule, Schema, Stream } from "effect"
import { Sse } from "effect/encoding"
import { HttpClient, HttpClientRequest } from "effect/http"
import { EventMessage, fromSnapshot, type StoredEvent, type WorkspaceState } from "@hiramake/protocol"
import { DesktopBridge } from "./DesktopBridge"

export type EventStreamItem =
  /** Connected, with everything as it is now; what was said and done in a thread is not in it. */
  | { readonly _tag: "Snapshot"; readonly workspace: WorkspaceState }
  | { readonly _tag: "Event"; readonly stored: StoredEvent }

/** The server pulled a primary branch or fetched a remote, which may have changed any worktree's git status. */
export interface GitRefsUpdatedItem {
  readonly _tag: "GitRefsUpdated"
}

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

/** Live SSE client for GET /events: one `Snapshot`, then each event and `GitRefsUpdated` as it happens. */
export class HiramakeEvents extends Context.Service<HiramakeEvents, {
  readonly stream: Stream.Stream<EventStreamItem | GitRefsUpdatedItem, EventsDisconnected>
}>()("hiramake/desktop/HiramakeEvents") {
  static readonly layer = Layer.effect(
    HiramakeEvents,
    Effect.gen(function*() {
      const { config } = yield* DesktopBridge
      const httpClient = (yield* HttpClient.HttpClient).pipe(
        HttpClient.filterStatusOk,
        HttpClient.withScope,
      )

      const stream: Stream.Stream<EventStreamItem | GitRefsUpdatedItem, EventsDisconnected> = Stream.unwrap(
        Effect.gen(function*() {
          const req = HttpClientRequest.get(`${config.serverUrl}/events`).pipe(
            HttpClientRequest.setHeader("accept", "text/event-stream"),
            HttpClientRequest.bearerToken(config.serverToken),
          )
          const res = yield* httpClient.execute(req)
          const events = res.stream.pipe(
            Stream.decodeText,
            Stream.pipeThroughChannel(Sse.decodeDataSchema(EventMessage)),
            Stream.map(({ data }): EventStreamItem | GitRefsUpdatedItem => {
              if (!("_tag" in data)) return { _tag: "Event", stored: data }
              return data._tag === "Snapshot" ? { _tag: "Snapshot", workspace: fromSnapshot(data) } : data
            }),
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

      return HiramakeEvents.of({ stream })
    }),
  )
}
