import { Effect, Stream } from "effect"
import { Query } from "effect/ui"
import { applyStoredEvent, emptyWorkspace, type StoredEvent, WorkspaceState } from "@hiramake/protocol"
import { HiramakeEvents, type EventStreamItem, reconnectSchedule } from "../services/HiramakeEvents"
import { EventFeed } from "../services/EventFeed"
import { WorktreeGitBranchChanges, WorktreeGitDiff, WorktreeGitStatus } from "../services/GitQueries"
import { ProviderModels } from "../services/ProviderQueries"
import { WorktreeTerminals } from "../services/TerminalQueries"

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
    case "WorktreeBranchRenamed": {
      const worktree = workspace.worktrees.get(event.worktreeId)
      return worktree === undefined ? Effect.void : WorktreeGitStatus.invalidate({ path: worktree.path })
    }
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
export class LiveWorkspace extends Query.StreamService<LiveWorkspace>()("hiramake/desktop/LiveWorkspace", {
  success: WorkspaceState,
}) {
  static readonly layer = this.toLayer(
    Effect.gen(function*() {
      const events = yield* HiramakeEvents
      const feed = yield* EventFeed
      return () => {
        let workspace = emptyWorkspace
        let hasConnected = false
        let hadErrorBeforeConnect = false

        const receive = (item: EventStreamItem): Effect.Effect<void, never, Query.Cache> => {
          if (item._tag === "Event") {
            workspace = applyStoredEvent(workspace, item.stored)
            return invalidateGit(workspace, item.stored)
          }
          workspace = item.workspace
          const stale = hasConnected ? invalidateAll : hadErrorBeforeConnect ? ProviderModels.invalidate() : Effect.void
          hasConnected = true
          return stale
        }

        return events.stream.pipe(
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
