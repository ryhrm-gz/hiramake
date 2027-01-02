import { Effect, Queue, Stream } from "effect";
import { Query } from "effect/ui";
import {
  applyStoredEvent,
  emptyWorkspace,
  type NamingUpdated,
  type StoredEvent,
  WorkspaceState,
} from "@hiramake/protocol";
import { HiramakeEvents, type EventsItem, type EventStreamItem, reconnectSchedule } from "../services/HiramakeEvents";
import { EventFeed } from "../services/EventFeed";
import {
  allWorktreeReads,
  WorktreeGitBranchChanges,
  WorktreeGitChanges,
  WorktreeGitCommits,
  WorktreeGitDiff,
  WorktreeGitStatus,
  WorktreeGitTurns,
} from "../services/GitQueries";
import { WorktreeFileContent, WorktreeFileList, WorktreeFolder } from "../services/FileQueries";
import { LivePullRequest } from "../services/PullRequestQueries";
import { ProviderModels } from "../services/ProviderQueries";
import { WorktreeTerminals } from "../services/TerminalQueries";
import { isReadOnlyTool } from "../parsers/ToolCallParser";

const invalidateAllGit = Effect.forEach(allWorktreeReads, (read) => read.invalidate(), { discard: true });

/** Where git may have changed: in one folder, or in any. */
type GitChange = { readonly path: string } | "anywhere";

/**
 * How long git changes are gathered before the worktrees are read again. An agent can finish several tools in a
 * moment, and each new read cancels the one still running.
 */
const GIT_REFRESH_WINDOW = "300 millis";

/** Waits until the page can be seen, which it can't while its window is closed, minimized or behind others. */
const untilVisible = Effect.gen(function* () {
  const visibility = yield* Query.Visibility;
  yield* Effect.callback<void>((resume) => {
    if (visibility.get()) return resume(Effect.void);
    const stop = visibility.subscribe((isVisible) => {
      if (!isVisible) return;
      stop();
      resume(Effect.void);
    });
    return Effect.sync(stop);
  });
});

/** The tools that run now, by thread and tool use id, with their names. */
export type RunningTools = Map<string, string>;

const clearThreadTools = (running: RunningTools, threadId: string): void => {
  const prefix = `${threadId}:`;
  for (const key of running.keys()) {
    if (key.startsWith(prefix)) running.delete(key);
  }
};

/**
 * Where an event may have changed git, if it may have. Keeps `running` up to date: a ToolCompleted has no name of its
 * own, and only one of a tool that does more than read changes anything.
 */
export const gitChangeOf = (
  workspace: WorkspaceState,
  { event }: StoredEvent,
  running: RunningTools,
): GitChange | null => {
  switch (event._tag) {
    // What the agent did may have reached other worktrees, as a push does.
    case "TurnCompleted":
      clearThreadTools(running, event.threadId);
      return "anywhere";
    case "ThreadStopped":
      clearThreadTools(running, event.threadId);
      return null;
    // Nothing has changed yet, but the thread's last turn is another one now. A rewound thread's folder was put back.
    case "TurnStarted":
    case "ThreadRewound": {
      const thread = workspace.threads.get(event.threadId);
      return thread === undefined ? null : { path: thread.cwd };
    }
    case "ToolStarted":
      running.set(`${event.threadId}:${event.toolUseId}`, event.name);
      return null;
    case "ToolCompleted": {
      const key = `${event.threadId}:${event.toolUseId}`;
      const name = running.get(key);
      running.delete(key);
      // One that started before this connection is not known, and may have changed something.
      if (name !== undefined && isReadOnlyTool(name)) return null;
      const thread = workspace.threads.get(event.threadId);
      return thread === undefined ? null : { path: thread.cwd };
    }
    case "RepositoryBranchChanged": {
      const repository = workspace.repositories.get(event.repositoryId);
      return repository === undefined ? null : { path: repository.cwd };
    }
    case "WorktreeBranchRenamed":
    case "WorktreeSetupCompleted": {
      const worktree = workspace.worktrees.get(event.worktreeId);
      return worktree === undefined ? null : { path: worktree.path };
    }
    default:
      return null;
  }
};

/** Reads again what `changes` may have changed, each worktree once. */
const invalidateGit = (changes: ReadonlyArray<GitChange>): Effect.Effect<void, never, Query.Cache> => {
  if (changes.includes("anywhere")) return invalidateAllGit;
  const paths = new Set(changes.flatMap((change) => (change === "anywhere" ? [] : [change.path])));
  return Effect.all(
    [
      ...[...paths].flatMap((path) => [
        WorktreeGitStatus.invalidate({ path }),
        WorktreeGitBranchChanges.invalidate({ path }),
        WorktreeGitChanges.invalidate({ path }),
        WorktreeGitTurns.invalidate({ path }),
        WorktreeGitCommits.invalidate({ path }),
        WorktreeFileList.invalidate({ path }),
      ]),
      WorktreeGitDiff.invalidate(),
      WorktreeFolder.invalidate(),
      WorktreeFileContent.invalidate(),
    ],
    { discard: true },
  );
};

/** Everything that may have changed on the server while there was no connection to it. */
const invalidateAll = Effect.all(
  [WorktreeTerminals.invalidate(), ProviderModels.invalidate(), LivePullRequest.invalidate(), invalidateAllGit],
  { discard: true },
);

const isWorkspaceItem = (item: EventsItem): item is EventStreamItem | NamingUpdated =>
  item._tag === "Snapshot" || item._tag === "Event" || item._tag === "NamingUpdated";

/**
 * The repositories, worktrees, threads and settings, live over the server's `/events`. What was said and done in a
 * thread is in `LiveThread`, which gets the same events from here through `EventFeed`.
 */
export class LiveWorkspace extends Query.StreamService<LiveWorkspace>()("hiramake/web/LiveWorkspace", {
  success: WorkspaceState,
}) {
  static readonly layer = this.toLayer(
    Effect.gen(function* () {
      const events = yield* HiramakeEvents;
      const feed = yield* EventFeed;
      return () =>
        Stream.unwrap(
          Effect.gen(function* () {
            let workspace = emptyWorkspace;
            let hasConnected = false;
            let hadErrorBeforeConnect = false;
            const running: RunningTools = new Map();
            const gitChanges = yield* Queue.sliding<GitChange>(128);

            const receive = (item: EventStreamItem): Effect.Effect<void, never, Query.Cache> => {
              if (item._tag === "Event") {
                workspace = applyStoredEvent(workspace, item.stored);
                const change = gitChangeOf(workspace, item.stored, running);
                return change === null ? Effect.void : Queue.offer(gitChanges, change);
              }
              // What is being named comes on its own, and may have been first.
              workspace = { ...item.workspace, naming: workspace.naming };
              // Their ToolCompleted, if it comes, reads git again anyway.
              running.clear();
              const stale = hasConnected
                ? invalidateAll
                : hadErrorBeforeConnect
                  ? ProviderModels.invalidate()
                  : Effect.void;
              hasConnected = true;
              return stale;
            };

            const workspaces = events.stream.pipe(
              Stream.tapError(() =>
                Effect.sync(() => {
                  hadErrorBeforeConnect = true;
                }).pipe(Effect.andThen(Query.reconnecting)),
              ),
              Stream.retry(reconnectSchedule),
              Stream.orDie,
              // Not an event of the workspace or a thread: only what it is about is read again.
              Stream.tap((item) => {
                switch (item._tag) {
                  case "GitRefsUpdated":
                    return Queue.offer(gitChanges, "anywhere");
                  case "PullRequestUpdated":
                    return LivePullRequest.invalidate({ path: item.path });
                  case "TerminalsUpdated":
                    return WorktreeTerminals.invalidate({ path: item.cwd });
                  default:
                    return Effect.void;
                }
              }),
              Stream.filter(isWorkspaceItem),
              Stream.mapEffect((item) => {
                if (item._tag === "NamingUpdated") {
                  const { threadIds, worktreeIds } = item;
                  return Effect.sync(() => (workspace = { ...workspace, naming: { threadIds, worktreeIds } }));
                }
                return Effect.suspend(() => receive(item)).pipe(
                  Effect.andThen(feed.publish(item)),
                  Effect.andThen(Effect.sync(() => workspace)),
                );
              }),
            );
            const gitRefreshes = Stream.fromQueue(gitChanges).pipe(
              // Agents work for hours without anyone looking, and all that was missed takes one read of each worktree.
              Stream.tap(() => untilVisible),
              Stream.groupedWithin(Number.POSITIVE_INFINITY, GIT_REFRESH_WINDOW),
              Stream.mapEffect(invalidateGit),
              Stream.drain,
            );
            return Stream.merge(workspaces, gitRefreshes, { haltStrategy: "left" });
          }),
        );
    }),
  );
}
