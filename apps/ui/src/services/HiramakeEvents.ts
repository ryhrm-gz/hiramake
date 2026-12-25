import { Context, Effect, Layer, Schedule, Schema, Stream } from "effect";
import { Sse } from "effect/encoding";
import { HttpClient, HttpClientRequest } from "effect/http";
import { EventMessage, fromSnapshot, type StoredEvent, type WorkspaceState } from "@hiramake/protocol";
import { ServerConnection } from "./ServerConnection";

export type EventStreamItem =
  /** Connected, with everything as it is now; what was said and done in a thread is not in it. */
  | { readonly _tag: "Snapshot"; readonly workspace: WorkspaceState }
  | { readonly _tag: "Event"; readonly stored: StoredEvent };

/** The server pulled a primary branch or fetched a remote, which may have changed any worktree's git status. */
export interface GitRefsUpdatedItem {
  readonly _tag: "GitRefsUpdated";
}

export class EventsDisconnected extends Schema.TaggedError<EventsDisconnected>()("EventsDisconnected", {
  message: Schema.String,
}) {}

const errorMessage = (err: unknown): string => {
  if (err instanceof Error && err.message) return err.message;
  if (typeof err === "object" && err !== null && "message" in err && typeof err.message === "string") {
    return err.message;
  }
  return String(err);
};

/** How long to wait between attempts to reach the server again; it never gives up. */
export const reconnectSchedule = Schedule.min([Schedule.exponential("500 millis"), Schedule.spaced("10 seconds")]);

/** Live client of the server's `/events`: one `Snapshot`, then each event and `GitRefsUpdated` as it happens. */
export class HiramakeEvents extends Context.Service<
  HiramakeEvents,
  {
    readonly stream: Stream.Stream<EventStreamItem | GitRefsUpdatedItem, EventsDisconnected>;
  }
>()("hiramake/ui/HiramakeEvents") {
  static readonly layer = Layer.effect(
    HiramakeEvents,
    Effect.gen(function* () {
      const { url, token, refused } = yield* ServerConnection;
      const httpClient = (yield* HttpClient.HttpClient).pipe(
        HttpClient.tap(({ status }) => (status === 401 ? refused : Effect.void)),
        HttpClient.filterStatusOk,
        HttpClient.withScope,
      );
      const request = HttpClientRequest.get(`${url}/events`).pipe(
        HttpClientRequest.accept("text/event-stream"),
        HttpClientRequest.bearerToken(token),
      );

      const stream = Stream.unwrap(
        httpClient.execute(request).pipe(
          Effect.map((response) =>
            response.stream.pipe(
              Stream.decodeText,
              // A `Snapshot` too large to take would be so on every try, and the page could never connect again.
              Stream.pipeThroughChannel(Sse.decodeDataSchema(EventMessage, { maxEventSize: Infinity })),
              Stream.map(({ data }): EventStreamItem | GitRefsUpdatedItem => {
                if (!("_tag" in data)) return { _tag: "Event", stored: data };
                return data._tag === "Snapshot" ? { _tag: "Snapshot", workspace: fromSnapshot(data) } : data;
              }),
            ),
          ),
        ),
      ).pipe(
        Stream.mapError((err) => new EventsDisconnected({ message: errorMessage(err) })),
        // The server ends it only as it stops.
        Stream.concat(Stream.fail(new EventsDisconnected({ message: "イベントストリームが切断されました" }))),
      );

      return HiramakeEvents.of({ stream });
    }),
  );
}
