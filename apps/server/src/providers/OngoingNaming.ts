import { Context, Effect, Layer, Stream, SubscriptionRef } from "effect";
import { NamingUpdated } from "@hiramake/protocol";

/** Which threads get a title and which worktrees a name for their branch right now, for the page to show. */
export class OngoingNaming extends Context.Service<
  OngoingNaming,
  {
    /** Has the thread among those that get a title for as long as `naming` runs. */
    readonly ofThread: (threadId: string) => <A, E, R>(naming: Effect.Effect<A, E, R>) => Effect.Effect<A, E, R>;
    /** The same for the branch of a worktree. */
    readonly ofBranch: (worktreeId: string) => <A, E, R>(naming: Effect.Effect<A, E, R>) => Effect.Effect<A, E, R>;
    /** All that is being named, now and after each change. */
    readonly updates: Stream.Stream<NamingUpdated>;
  }
>()("hiramake/server/OngoingNaming") {
  static readonly layer = Layer.effect(
    OngoingNaming,
    Effect.gen(function* () {
      const ongoing = yield* SubscriptionRef.make(NamingUpdated.make({ threadIds: [], worktreeIds: [] }));

      const during =
        (kind: "threadIds" | "worktreeIds") =>
        (id: string) =>
        <A, E, R>(naming: Effect.Effect<A, E, R>): Effect.Effect<A, E, R> =>
          Effect.acquireUseRelease(
            SubscriptionRef.update(ongoing, (now) => ({ ...now, [kind]: [...now[kind], id] })),
            () => naming,
            () =>
              SubscriptionRef.update(ongoing, (now) => ({ ...now, [kind]: now[kind].filter((other) => other !== id) })),
          );

      return OngoingNaming.of({
        ofThread: during("threadIds"),
        ofBranch: during("worktreeIds"),
        updates: SubscriptionRef.changes(ongoing),
      });
    }),
  );
}
