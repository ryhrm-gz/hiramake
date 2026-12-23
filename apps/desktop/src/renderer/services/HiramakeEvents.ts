import { Context, Effect, Layer, Schedule, Schema, Stream } from "effect";
import { Socket } from "effect/socket";
import { EventMessage, fromSnapshot, type StoredEvent, type WorkspaceState } from "@hiramake/protocol";
import { HiramakeClient } from "./HiramakeClient";
import { ServerConnection, signedSocketUrl } from "./ServerConnection";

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

const decodeMessage = Schema.decodeUnknownEffect(Schema.fromJsonString(EventMessage));

/** Live client of the server's `/events`: one `Snapshot`, then each event and `GitRefsUpdated` as it happens. */
export class HiramakeEvents extends Context.Service<
  HiramakeEvents,
  {
    readonly stream: Stream.Stream<EventStreamItem | GitRefsUpdatedItem, EventsDisconnected>;
  }
>()("hiramake/desktop/HiramakeEvents") {
  static readonly layer = Layer.effect(
    HiramakeEvents,
    Effect.gen(function* () {
      const connection = yield* ServerConnection;
      const client = yield* HiramakeClient;
      const socket = yield* Socket.makeWebSocket(signedSocketUrl(connection, "/events"));

      const stream: Stream.Stream<EventStreamItem | GitRefsUpdatedItem, EventsDisconnected> = Stream.unwrap(
        Effect.gen(function* () {
          // A browser does not tell why a WebSocket did not open; this does, and finds out about a refused token.
          yield* client.health();
          const { pull } = yield* socket.reader;
          return Stream.fromPull(Effect.succeed(pull)).pipe(
            Stream.mapEffect((frame) => decodeMessage(frame)),
            Stream.map((message): EventStreamItem | GitRefsUpdatedItem => {
              if (!("_tag" in message)) return { _tag: "Event", stored: message };
              return message._tag === "Snapshot" ? { _tag: "Snapshot", workspace: fromSnapshot(message) } : message;
            }),
          );
        }),
      ).pipe(Stream.mapError((err) => new EventsDisconnected({ message: errorMessage(err) })));

      return HiramakeEvents.of({ stream });
    }),
  ).pipe(Layer.provide(Socket.layerWebSocketConstructorGlobal));
}
