import { Effect, Fiber } from "effect";
import { type Caller, CommandFailed } from "@hiramake/protocol/cli";

/** How many of the last starts are remembered. */
const REMEMBERED = 500;

/**
 * Starts what a caller names with a `key` only once, for as long as the server runs. An app gives up on a call that
 * takes long, as one does that sets up a worktree, and can't tell whether it came to anything. Called again with the key
 * it gets what the first call made, or waits for it.
 */
export const makeStartOnce = <A>() =>
  Effect.gen(function* () {
    const scope = yield* Effect.scope;
    const starts = new Map<string, { readonly input: string; readonly fiber: Fiber.Fiber<A, CommandFailed> }>();

    return Effect.fnUntraced(function* (
      caller: Caller,
      { key, ...input }: { readonly key?: string | undefined },
      start: Effect.Effect<A, CommandFailed>,
    ) {
      if (key === undefined) return yield* start;
      const id = JSON.stringify([caller, key]);
      const asked = JSON.stringify(input);
      const known = starts.get(id);
      if (known !== undefined) {
        if (known.input === asked) return yield* Fiber.join(known.fiber);
        return yield* new CommandFailed({
          message: `This key was already used to start something else: ${key}. Use a new one`,
        });
      }
      // On its own, as the caller that gives up would otherwise take it down half done.
      const fiber = yield* start.pipe(
        // One that failed made nothing, so it can be tried again.
        Effect.onError(() => Effect.sync(() => starts.delete(id))),
        Effect.forkIn(scope),
      );
      starts.set(id, { input: asked, fiber });
      const [oldest] = starts.keys();
      if (starts.size > REMEMBERED && oldest !== undefined) starts.delete(oldest);
      return yield* Fiber.join(fiber);
    });
  });
