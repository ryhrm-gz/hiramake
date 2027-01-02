import { Effect, Schema, Stream } from "effect";
import { Query } from "effect/ui";
import type { StoredEvent } from "@hiramake/protocol";
import { HiramakeClient } from "../services/HiramakeClient";
import { reconnectSchedule } from "../services/HiramakeEvents";
import { EventFeed } from "../services/EventFeed";
import { applyToTimeline, TimelineItem } from "./Timeline";

/**
 * One thread's timeline: what the server has of it, then each event as it happens. It only runs while something
 * shows the thread (and a while after), so a thread nobody opens costs nothing.
 */
export class LiveThread extends Query.StreamService<LiveThread>()("hiramake/web/LiveThread", {
  args: { threadId: Schema.String },
  success: Schema.Array(TimelineItem),
  idleTimeToLive: "1 minute",
}) {
  static readonly layer = this.toLayer(
    Effect.gen(function* () {
      const client = yield* HiramakeClient;
      const feed = yield* EventFeed;
      return ({ threadId }) =>
        Stream.unwrap(
          Effect.gen(function* () {
            // Subscribe first, then load: an event that happens in between is in both, and its seq drops the second.
            const live = yield* feed.subscribe;
            let lastSeq = 0;
            let items: ReadonlyArray<TimelineItem> = [];
            const apply = (events: ReadonlyArray<StoredEvent>) => {
              const fresh = events.filter(({ seq }) => seq > lastSeq);
              lastSeq = fresh.at(-1)?.seq ?? lastSeq;
              items = applyToTimeline(items, fresh);
              return items;
            };
            const load = Effect.suspend(() =>
              client.getThreadEvents({ params: { threadId }, query: { after: lastSeq } }),
            ).pipe(
              Effect.retry(reconnectSchedule),
              Effect.orDie,
              Effect.map(({ events }) => apply(events)),
            );
            return Stream.concat(
              Stream.fromEffect(load),
              live.pipe(
                Stream.filter(
                  (item) =>
                    item._tag === "Snapshot" ||
                    ("threadId" in item.stored.event && item.stored.event.threadId === threadId),
                ),
                // A new connection: what happened in the thread without one is not in the snapshot it starts with.
                Stream.mapEffect((item) => (item._tag === "Snapshot" ? load : Effect.sync(() => apply([item.stored])))),
              ),
            );
          }),
        );
    }),
  );
}
