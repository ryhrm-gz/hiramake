import { Effect, Schedule, Stream } from "effect"
import { Query } from "effect/ui"
import { AdeEvents } from "./AdeEvents"
import { applyStoredEvent, emptyWorkspace, WorkspaceState } from "./WorkspaceState"

/** Live projected workspace state backed by the server's /events SSE stream. */
export class LiveWorkspace extends Query.StreamService<LiveWorkspace>()("ade/desktop/LiveWorkspace", {
  success: WorkspaceState,
}) {
  static readonly layer = this.toLayer(
    Effect.gen(function*() {
      const events = yield* AdeEvents
      return () => {
        let lastSeq = 0
        return Stream.suspend(() => events.stream(lastSeq)).pipe(
          Stream.tap((item) =>
            Effect.sync(() => {
              if (item._tag === "Event" && item.stored.seq > lastSeq) {
                lastSeq = item.stored.seq
              }
            })
          ),
          Stream.tapError(() => Query.reconnecting),
          Stream.retry(Schedule.min([Schedule.exponential("500 millis"), Schedule.spaced("10 seconds")])),
          Stream.orDie,
          Stream.mapAccum(
            (): WorkspaceState => emptyWorkspace,
            (state, item) => {
              const next = item._tag === "Connected" ? state : applyStoredEvent(state, item.stored)
              return [next, [next]] as const
            },
          ),
        )
      }
    }),
  )
}
