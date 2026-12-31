import { Context, Effect, Layer, Schedule, Schema, Stream } from "effect";
import { Sse } from "effect/encoding";
import { HttpClient, HttpClientRequest } from "effect/http";
import {
  EventMessage,
  fromSnapshot,
  type GitRefsUpdated,
  type NamingUpdated,
  type PullRequestUpdated,
  type StoredEvent,
  type TerminalsUpdated,
  type WorkspaceState,
} from "@hiramake/protocol";
import { ServerConnection } from "./ServerConnection";
import { ClientId } from "./ShownWorktree";

export type EventStreamItem =
  /** Connected, with everything as it is now; what was said and done in a thread is not in it. */
  | { readonly _tag: "Snapshot"; readonly workspace: WorkspaceState }
  | { readonly _tag: "Event"; readonly stored: StoredEvent };

export class EventsDisconnected extends Schema.TaggedError<EventsDisconnected>()("EventsDisconnected", {}) {}

/** How long to wait between attempts to reach the server again; it never gives up. */
export const reconnectSchedule = Schedule.min([Schedule.exponential("500 millis"), Schedule.spaced("10 seconds")]);

/** What is told of a folder, as its repository and its terminals, rather than of the workspace or a thread. */
export type FolderUpdate = GitRefsUpdated | PullRequestUpdated | TerminalsUpdated;

/** What a connection brings. */
export type EventsItem = EventStreamItem | FolderUpdate | NamingUpdated;

/**
 * Live client of the server's `/events`: one `Snapshot`, then each event and `FolderUpdate` as it happens, and what is
 * being named, now and after each change.
 */
export class HiramakeEvents extends Context.Service<
  HiramakeEvents,
  {
    readonly stream: Stream.Stream<EventsItem, EventsDisconnected>;
  }
>()("hiramake/web/HiramakeEvents") {
  static readonly layer = Layer.effect(
    HiramakeEvents,
    Effect.gen(function* () {
      const { url, token, refused } = yield* ServerConnection;
      const clientId = yield* ClientId;
      const httpClient = (yield* HttpClient.HttpClient).pipe(
        HttpClient.tap(({ status }) => (status === 401 ? refused : Effect.void)),
        HttpClient.filterStatusOk,
        HttpClient.withScope,
      );
      const request = HttpClientRequest.get(`${url}/events?clientId=${encodeURIComponent(clientId)}`).pipe(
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
              Stream.map(({ data }): EventsItem => {
                if (!("_tag" in data)) return { _tag: "Event", stored: data };
                return data._tag === "Snapshot" ? { _tag: "Snapshot", workspace: fromSnapshot(data) } : data;
              }),
            ),
          ),
        ),
      ).pipe(
        Stream.mapError(() => new EventsDisconnected()),
        // The server ends it only as it stops.
        Stream.concat(Stream.fail(new EventsDisconnected())),
      );

      return HiramakeEvents.of({ stream });
    }),
  );
}
