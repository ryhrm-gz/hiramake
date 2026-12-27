import { expect, test } from "bun:test";
import { Effect, Fiber, Stream } from "effect";
import { AddPassageComment, commentsFor } from "../src/services/PassageComments";

const add = (tabId: string, passage: string) =>
  AddPassageComment.make({ tabId, comment: { passage, comment: "", send: false } });

const take = (tabId: string, count: number) =>
  commentsFor(tabId).pipe(
    Stream.take(count),
    Stream.runCollect,
    Effect.map((comments) => Array.from(comments, ({ passage }) => passage)),
  );

test("a comment waits for the composer of a tab that is yet to open, and is taken in once", () =>
  Effect.gen(function* () {
    yield* add("new-1", "first").effect;
    yield* add("t-other", "elsewhere").effect;
    const composer = yield* Effect.forkChild(take("new-1", 2));
    yield* Effect.sleep("5 millis");
    yield* add("new-1", "second").effect;
    expect(yield* Fiber.join(composer)).toEqual(["first", "second"]);

    const reopened = yield* Effect.forkChild(take("new-1", 1));
    yield* Effect.sleep("5 millis");
    yield* add("new-1", "third").effect;
    expect(yield* Fiber.join(reopened)).toEqual(["third"]);
    expect(yield* take("t-other", 1)).toEqual(["elsewhere"]);
  }).pipe(Effect.provide(AddPassageComment.layer), Effect.runPromise));
