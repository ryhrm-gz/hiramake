import { Clock, Context, Effect, Layer, PubSub, Schedule, Semaphore, Stream } from "effect";
import { GitRefsUpdated } from "@hiramake/protocol";
import { EventStore } from "../store/EventStore";
import { Git } from "./Git";

/** How often the server pulls the main worktrees by itself. */
const PULL_INTERVAL = "5 minutes";
/** A pull asked for this soon after the last one began is left out: the app's window gets the focus often. */
const MIN_PULL_GAP_MILLIS = 30_000;

/**
 * Keeps the branch that is checked out in each repository's main worktree, the repository's own folder, up to date with the
 * remote's, while the `pullMainWorktree` setting is on: fetches the remote, and fast-forwards the branch when only the
 * remote's has moved on. A branch with commits of its own, or a folder with uncommitted changes, is left as it is.
 */
export class MainWorktreeSync extends Context.Service<
  MainWorktreeSync,
  {
    /**
     * Pulls the main worktree of every listed repository, once a pull that is still running is over, unless the setting
     * is off or a pull began less than 30 seconds ago.
     */
    readonly pull: Effect.Effect<void>;
    /**
     * Begins a pull and does not wait for it, as a remote that never answers takes minutes. Begins none while another
     * is still running.
     */
    readonly startPull: Effect.Effect<void>;
    /** Begins a pull, once one that is still running is over, however short ago that was: the remote has just changed. */
    readonly startPullAnew: Effect.Effect<void>;
    /** A `GitRefsUpdated` after each pull that moved a remote-tracking branch or a main worktree. */
    readonly updates: Stream.Stream<GitRefsUpdated>;
  }
>()("hiramake/server/MainWorktreeSync") {
  static readonly layer = Layer.effect(
    MainWorktreeSync,
    Effect.gen(function* () {
      const store = yield* EventStore;
      const git = yield* Git;
      const pubsub = yield* Effect.acquireRelease(PubSub.unbounded<GitRefsUpdated>(), PubSub.shutdown);
      const scope = yield* Effect.scope;
      const lock = yield* Semaphore.make(1);
      let lastPullAt: number | undefined;

      /** Logs why a step failed, and goes on with `fallback`. */
      const warn =
        <A>(cwd: string, fallback: A) =>
        (err: { readonly message: string }) =>
          Effect.as(Effect.logWarning(`Main worktree ${cwd} not pulled: ${err.message}`), fallback);

      /** Whether what git knows of the repository's remote, or its main worktree, changed. */
      const pullRepository = Effect.fnUntraced(function* (cwd: string) {
        if (!(yield* git.isRepository(cwd))) return false;
        const source = yield* git.pullSource(cwd).pipe(Effect.catch(warn(cwd, undefined)));
        if (source === undefined) return false;
        // Offline, the branch may still be behind what an earlier fetch brought.
        const fetched = yield* git.fetch(cwd, source.remote).pipe(Effect.catch(warn(cwd, false)));
        const moved = yield* git.fastForward(cwd).pipe(Effect.catch(warn(cwd, false)));
        return fetched || moved;
      });

      const pullUnlocked = Effect.fn("MainWorktreeSync.pull")(function* ({ anew }: { readonly anew: boolean }) {
        const workspace = yield* store.workspace;
        if (!workspace.settings.pullMainWorktree) return;
        const now = yield* Clock.currentTimeMillis;
        if (!anew && lastPullAt !== undefined && now - lastPullAt < MIN_PULL_GAP_MILLIS) return;
        lastPullAt = now;
        const repositories = [...workspace.repositories.values()].filter((repository) => !repository.removed);
        const changed = yield* Effect.forEach(repositories, (repository) => pullRepository(repository.cwd), {
          concurrency: 4,
        });
        if (changed.includes(true)) yield* PubSub.publish(pubsub, GitRefsUpdated.make({}));
      });

      const pull = pullUnlocked({ anew: false }).pipe(Semaphore.withPermits(lock, 1));
      const startPullAnew = pullUnlocked({ anew: true }).pipe(
        Semaphore.withPermits(lock, 1),
        Effect.forkIn(scope),
        Effect.asVoid,
      );
      const startPull = pullUnlocked({ anew: false }).pipe(
        Semaphore.withPermitsIfAvailable(lock, 1),
        Effect.forkIn(scope),
        Effect.asVoid,
      );

      const updates = Stream.unwrap(Effect.map(PubSub.subscribe(pubsub), Stream.fromSubscription));

      return MainWorktreeSync.of({ pull, startPull, startPullAnew, updates });
    }),
  );

  /** Pulls when the server starts, and every five minutes after. */
  static readonly schedule = Layer.effectDiscard(
    Effect.gen(function* () {
      const sync = yield* MainWorktreeSync;
      yield* sync.pull.pipe(Effect.repeat(Schedule.spaced(PULL_INTERVAL)), Effect.forkScoped);
    }),
  );
}
