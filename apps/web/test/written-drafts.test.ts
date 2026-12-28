import { expect, test } from "bun:test";
import { Effect, Fiber, Stream } from "effect";
import { isWritten, tellWritten } from "../src/services/WrittenDrafts";

test("a composer is written in while anything says so, whatever is in the others", () =>
  Effect.gen(function* () {
    const seen: Array<boolean> = [];
    const written = (tabId: string) =>
      Effect.tap(Effect.forkChild(Stream.runDrain(tellWritten(tabId))), () => Effect.sleep("5 millis"));
    const stop = <A, E>(fiber: Fiber.Fiber<A, E>) => Effect.andThen(Fiber.interrupt(fiber), Effect.sleep("5 millis"));

    yield* Effect.forkChild(Stream.runForEach(isWritten("t1"), (is) => Effect.sync(() => seen.push(is))));
    const other = yield* written("t2");
    expect(seen).toEqual([false]);
    const first = yield* written("t1");
    // Another composer of the tab takes the place of the first.
    const second = yield* written("t1");
    yield* stop(first);
    yield* stop(other);
    expect(seen).toEqual([false, true]);
    yield* stop(second);
    expect(seen).toEqual([false, true, false]);
  }).pipe(Effect.scoped, Effect.runPromise));
