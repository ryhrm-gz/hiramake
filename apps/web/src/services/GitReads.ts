import { Context, Effect, Layer, Semaphore } from "effect";

/**
 * How many reads of git are under way at once, whatever they are for. The page has only five connections besides that
 * of `/events`, and what the user does meanwhile needs one that is free.
 */
export const GIT_READS = 4;

/** The most of them that are for the statuses of other worktrees, which are often all read again together. */
export const GIT_STATUS_READS = 3;

/** The most of them that are for comparisons: the user may open all turns together. */
export const GIT_COMPARISON_READS = 3;

type Waits = <A, E, R>(read: Effect.Effect<A, E, R>) => Effect.Effect<A, E, R>;

/** Has reads of git wait for each other, so that they never take all connections of the page. */
export class GitReads extends Context.Service<
  GitReads,
  {
    /** One of few: what the shown worktree is read for. */
    readonly single: Waits;
    /** The status of a worktree that is not shown. */
    readonly status: Waits;
    readonly comparison: Waits;
  }
>()("hiramake/web/GitReads") {
  static readonly layer = Layer.effect(
    GitReads,
    Effect.gen(function* () {
      const all = yield* Semaphore.make(GIT_READS);
      const statuses = yield* Semaphore.make(GIT_STATUS_READS);
      const comparisons = yield* Semaphore.make(GIT_COMPARISON_READS);
      return GitReads.of({
        single: (read) => all.withPermit(read),
        status: (read) => statuses.withPermit(all.withPermit(read)),
        comparison: (read) => comparisons.withPermit(all.withPermit(read)),
      });
    }),
  );
}
