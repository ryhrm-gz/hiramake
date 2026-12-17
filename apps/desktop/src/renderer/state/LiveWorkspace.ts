import { Effect, Stream } from "effect"
import { Query } from "effect/ui"
import type { StoredEvent } from "@ade/protocol"
import { AdeEvents, type EventStreamItem, reconnectSchedule } from "../services/AdeEvents"
import { EventFeed } from "../services/EventFeed"
import { WorktreeGitBranchChanges, WorktreeGitDiff, WorktreeGitStatus } from "../services/GitQueries"
import { ProviderModels } from "../services/ProviderQueries"
import { WorktreeTerminals } from "../services/TerminalQueries"
import { applyStoredEvent, emptyWorkspace, WorkspaceState } from "./WorkspaceState"

const invalidateAllGit = Effect.all(
  [WorktreeGitStatus.invalidate(), WorktreeGitBranchChanges.invalidate(), WorktreeGitDiff.invalidate()],
  { discard: true },
)

/** The git state an event may have changed. */
const invalidateGit = (workspace: WorkspaceState, { event }: StoredEvent): Effect.Effect<void, never, Query.Cache> => {
  switch (event._tag) {
    // What the agent did may have reached other worktrees, as a push does.
    case "TurnCompleted":
      return invalidateAllGit
    case "ToolCompleted": {
      const thread = workspace.threads.get(event.threadId)
      if (thread === undefined) return Effect.void
      return Effect.all(
        [
          WorktreeGitStatus.invalidate({ path: thread.cwd }),
          WorktreeGitBranchChanges.invalidate({ path: thread.cwd }),
          WorktreeGitDiff.invalidate(),
        ],
        { discard: true },
      )
    }
    case "WorktreeBranchRenamed":
      return WorktreeGitStatus.invalidate({ path: event.path })
    default:
      return Effect.void
  }
}

/** Everything that may have changed on the server while there was no connection to it. */
const invalidateAll = Effect.all(
  [
    WorktreeTerminals.invalidate(),
    ProviderModels.invalidate(),
    invalidateAllGit,
  ],
  { discard: true },
)

/**
 * The projects, worktrees, threads and settings, live over the server's `/events`. What was said and done in a
 * thread is in `LiveThread`, which gets the same events from here through `EventFeed`.
 */
export class LiveWorkspace extends Query.StreamService<LiveWorkspace>()("ade/desktop/LiveWorkspace", {
  success: WorkspaceState,
}) {
  static readonly layer = this.toLayer(
    Effect.gen(function*() {
      const events = yield* AdeEvents
      const feed = yield* EventFeed
      return () => {
        let lastSeq = 0
        let workspace = emptyWorkspace
        let hasConnected = false
        let hadErrorBeforeConnect = false

        const apply = (stored: StoredEvent) => {
          lastSeq = Math.max(lastSeq, stored.seq)
          workspace = applyStoredEvent(workspace, stored)
        }
        const receive = (item: EventStreamItem): Effect.Effect<void, never, Query.Cache> => {
          if (item._tag === "Event") {
            apply(item.stored)
            return invalidateGit(workspace, item.stored)
          }
          item.missed.forEach(apply)
          const stale = hasConnected ? invalidateAll : hadErrorBeforeConnect ? ProviderModels.invalidate() : Effect.void
          hasConnected = true
          return stale
        }

        return Stream.suspend(() => events.stream(lastSeq)).pipe(
          Stream.tapError(() =>
            Effect.sync(() => {
              hadErrorBeforeConnect = true
            }).pipe(Effect.andThen(Query.reconnecting))
          ),
          Stream.retry(reconnectSchedule),
          Stream.orDie,
          Stream.mapEffect((item) =>
            Effect.suspend(() => receive(item)).pipe(
              Effect.andThen(feed.publish(item)),
              Effect.andThen(Effect.sync(() => workspace)),
            )
          ),
        )
      }
    }),
  )
}
