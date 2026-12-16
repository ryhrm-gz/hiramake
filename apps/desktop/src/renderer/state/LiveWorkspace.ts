import { Effect, Schedule, Stream } from "effect"
import { Query } from "effect/ui"
import { AdeEvents, type EventStreamItem } from "../services/AdeEvents"
import { WorktreeGitBranchChanges, WorktreeGitDiff, WorktreeGitStatus } from "../services/GitQueries"
import { ProviderModels } from "../services/ProviderQueries"
import { WorktreeTerminals } from "../services/TerminalQueries"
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
        let hasConnected = false
        let hadErrorBeforeConnect = false
        return Stream.suspend(() => events.stream(lastSeq)).pipe(
          Stream.tap((item) =>
            Effect.sync(() => {
              if (item._tag === "Event" && item.stored.seq > lastSeq) {
                lastSeq = item.stored.seq
              }
            })
          ),
          Stream.tapError(() =>
            Effect.sync(() => {
              hadErrorBeforeConnect = true
            }).pipe(Effect.andThen(Query.reconnecting))
          ),
          Stream.retry(Schedule.min([Schedule.exponential("500 millis"), Schedule.spaced("10 seconds")])),
          Stream.orDie,
          Stream.mapAccum(
            (): { readonly state: WorkspaceState; readonly item: EventStreamItem | null } => ({
              state: emptyWorkspace,
              item: null,
            }),
            ({ state }, item) => {
              const next = item._tag === "Connected" ? state : applyStoredEvent(state, item.stored)
              const acc = { state: next, item }
              return [acc, [acc]] as const
            },
          ),
          Stream.tap(({ state, item }) => {
            if (item !== null && item._tag === "Connected") {
              if (hasConnected) {
                return Effect.all([WorktreeTerminals.invalidate(), ProviderModels.invalidate()], { discard: true })
              }
              hasConnected = true
              if (hadErrorBeforeConnect) {
                hadErrorBeforeConnect = false
                return ProviderModels.invalidate()
              }
              return Effect.void
            }
            if (
              item !== null &&
              item._tag === "Event" &&
              (item.stored.event._tag === "ToolCompleted" || item.stored.event._tag === "TurnCompleted")
            ) {
              const thread = state.threads.get(item.stored.event.threadId)
              if (thread !== undefined) {
                return Effect.all(
                  [
                    WorktreeGitStatus.invalidate({ path: thread.cwd }),
                    WorktreeGitBranchChanges.invalidate({ path: thread.cwd }),
                    WorktreeGitDiff.invalidate(),
                  ],
                  { discard: true },
                )
              }
            }
            if (item !== null && item._tag === "Event" && item.stored.event._tag === "WorktreeBranchRenamed") {
              return WorktreeGitStatus.invalidate({ path: item.stored.event.path })
            }
            return Effect.void
          }),
          Stream.map(({ state }) => state),
        )
      }
    }),
  )
}
