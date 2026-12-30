import { Effect, FiberMap, FileSystem, Layer, Queue, Schedule, Stream } from "effect";
import { EventStore } from "../store/EventStore";
import { Git } from "./Git";

/** Git writes `HEAD` several times in a moment, as in a rebase. It is read once they are over. */
const SETTLE_TIME = "100 millis";
/** How long until a repository's folder is looked at again that can't be watched, as one on a disk that is not there. */
const RETRY_INTERVAL = "1 minute";

/**
 * Keeps the branch of each listed repository (`RepositoryState.branch`) the one that is checked out in its folder, whoever
 * switches it: a terminal, an agent or another app. It watches `HEAD` in the folder's git directory, and appends a
 * `RepositoryBranchChanged` when the branch is another one, also when that happened while the server was not running.
 */
export const MainBranchWatchLive = Layer.effectDiscard(
  Effect.gen(function* () {
    const store = yield* EventStore;
    const git = yield* Git;
    const fs = yield* FileSystem.FileSystem;
    const watches = yield* FiberMap.make<string>();

    const recordBranch = Effect.fn("MainBranchWatch.recordBranch")(function* (repositoryId: string, cwd: string) {
      const branch = (yield* git.currentBranch(cwd)) ?? null;
      yield* store.appendFrom(({ repositories }) => {
        const repository = repositories.get(repositoryId);
        if (repository === undefined || repository.removed || repository.branch === branch) return [];
        return [{ _tag: "RepositoryBranchChanged", repositoryId, branch }];
      });
    });

    /** Ends when the folder is no repository, or no longer. */
    const watch = Effect.fnUntraced(function* (repositoryId: string, cwd: string) {
      if (!(yield* git.isRepository(cwd))) return;
      const changes = yield* Queue.unbounded<void>();
      const changed = () => Queue.offerUnsafe(changes, undefined);
      // The folder and not the file, which git replaces by renaming `HEAD.lock`.
      const watching = fs
        .watch(yield* git.gitDir(cwd), { onReady: changed })
        .pipe(Stream.runForEach(({ path }) => Effect.sync(() => void (path.startsWith("HEAD") && changed()))));
      const recording = Stream.fromQueue(changes).pipe(
        Stream.debounce(SETTLE_TIME),
        Stream.mapEffect(() => git.isRepository(cwd)),
        Stream.takeWhile((isRepository) => isRepository),
        Stream.runForEach(() => recordBranch(repositoryId, cwd)),
      );
      yield* Effect.raceFirst(watching, recording);
    });

    const startWatch = (repositoryId: string, cwd: string) =>
      FiberMap.run(
        watches,
        repositoryId,
        watch(repositoryId, cwd).pipe(
          Effect.catch((err) => Effect.logWarning(`Branch of ${cwd} not watched: ${err.message}`)),
          Effect.repeat(Schedule.spaced(RETRY_INTERVAL)),
        ),
        { onlyIfMissing: true },
      );

    yield* store.live.pipe(
      Stream.runForEach(({ event }) => {
        if (event._tag === "RepositoryAdded") return startWatch(event.repositoryId, event.cwd);
        if (event._tag === "RepositoryRemoved") return FiberMap.remove(watches, event.repositoryId);
        return Effect.void;
      }),
      Effect.forkScoped({ startImmediately: true }),
    );
    for (const { repositoryId, cwd, removed } of (yield* store.workspace).repositories.values()) {
      if (!removed) yield* startWatch(repositoryId, cwd);
    }
  }),
);
