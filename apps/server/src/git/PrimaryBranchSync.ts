import { Clock, Context, Effect, FileSystem, Layer, Path, PubSub, Schedule, Semaphore, Stream } from "effect";
import { GitRefsUpdated } from "@hiramake/protocol";
import { EventStore } from "../store/EventStore";
import { Git } from "./Git";

/** How often the server pulls the primary branches by itself. */
const PULL_INTERVAL = "5 minutes";
/** A pull asked for this soon after the last one began is left out: the app's window gets the focus often. */
const MIN_PULL_GAP_MILLIS = 30_000;

/**
 * Keeps each project's primary branch (`main`) up to date with its remote's, while the `pullPrimaryBranch` setting is
 * on: fetches the remote, and fast-forwards the local branch when only the remote's has moved on. A branch with commits
 * of its own, or checked out in a folder with uncommitted changes, is left as it is.
 */
export class PrimaryBranchSync extends Context.Service<
  PrimaryBranchSync,
  {
    /**
     * Pulls the primary branch of every listed project, once a pull that is still running is over, unless the setting
     * is off or a pull began less than 30 seconds ago.
     */
    readonly pull: Effect.Effect<void>;
    /**
     * Begins a pull and does not wait for it, as a remote that never answers takes minutes. Begins none while another
     * is still running.
     */
    readonly startPull: Effect.Effect<void>;
    /** A `GitRefsUpdated` after each pull that moved a remote-tracking branch or a primary branch. */
    readonly updates: Stream.Stream<GitRefsUpdated>;
  }
>()("hiramake/server/PrimaryBranchSync") {
  static readonly layer = Layer.effect(
    PrimaryBranchSync,
    Effect.gen(function* () {
      const store = yield* EventStore;
      const git = yield* Git;
      const fs = yield* FileSystem.FileSystem;
      const path = yield* Path.Path;
      const pubsub = yield* Effect.acquireRelease(PubSub.unbounded<GitRefsUpdated>(), PubSub.shutdown);
      const scope = yield* Effect.scope;
      const lock = yield* Semaphore.make(1);
      let lastPullAt: number | undefined;

      /** Logs why a step failed, and goes on with `fallback`. */
      const warn =
        <A>(cwd: string, fallback: A) =>
        (err: { readonly message: string }) =>
          Effect.as(Effect.logWarning(`Primary branch of ${cwd} not pulled: ${err.message}`), fallback);

      /** Whether what git knows of the project's remote, or its primary branch, changed. */
      const pullProject = Effect.fnUntraced(function* (cwd: string) {
        const isRepository = yield* fs.exists(path.join(cwd, ".git")).pipe(Effect.orElseSucceed(() => false));
        if (!isRepository) return false;
        const target = yield* git.primaryBranch(cwd).pipe(Effect.catch(warn(cwd, undefined)));
        if (target === undefined) return false;
        // Offline, the branch may still be behind what an earlier fetch brought.
        const fetched = yield* git.fetch(cwd, target.remote).pipe(Effect.catch(warn(cwd, false)));
        const moved = yield* git.fastForward(cwd, target).pipe(Effect.catch(warn(cwd, false)));
        return fetched || moved;
      });

      const pullUnlocked = Effect.gen(function* () {
        const workspace = yield* store.workspace;
        if (!workspace.settings.pullPrimaryBranch) return;
        const now = yield* Clock.currentTimeMillis;
        if (lastPullAt !== undefined && now - lastPullAt < MIN_PULL_GAP_MILLIS) return;
        lastPullAt = now;
        const projects = [...workspace.projects.values()].filter((project) => !project.removed);
        const changed = yield* Effect.forEach(projects, (project) => pullProject(project.cwd), { concurrency: 4 });
        if (changed.includes(true)) yield* PubSub.publish(pubsub, GitRefsUpdated.make({}));
      }).pipe(Effect.withSpan("PrimaryBranchSync.pull"));

      const pull = pullUnlocked.pipe(Semaphore.withPermits(lock, 1));
      const startPull = pullUnlocked.pipe(
        Semaphore.withPermitsIfAvailable(lock, 1),
        Effect.forkIn(scope),
        Effect.asVoid,
      );

      const updates = Stream.unwrap(Effect.map(PubSub.subscribe(pubsub), Stream.fromSubscription));

      return PrimaryBranchSync.of({ pull, startPull, updates });
    }),
  );

  /** Pulls when the server starts, and every five minutes after. */
  static readonly schedule = Layer.effectDiscard(
    Effect.gen(function* () {
      const sync = yield* PrimaryBranchSync;
      yield* sync.pull.pipe(Effect.repeat(Schedule.spaced(PULL_INTERVAL)), Effect.forkScoped);
    }),
  );
}
