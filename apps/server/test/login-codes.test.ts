import { expect, test } from "bun:test";
import { Effect, Layer } from "effect";
import { TestClock } from "effect/testing";
import { LoginCodes } from "../src/http/LoginCodes";

test("a login code gives the token once, and only while it lasts", () =>
  Effect.gen(function* () {
    const codes = yield* LoginCodes;
    const first = yield* codes.create("the-token");
    const second = yield* codes.create("a-phones-token");
    expect(first).not.toBe(second);

    const third = yield* codes.create("the-token");
    yield* TestClock.adjust("59 seconds");
    expect(yield* codes.redeem(first)).toBe("the-token");
    expect((yield* Effect.flip(codes.redeem(first)))._tag).toBe("InvalidLoginCode");
    expect(yield* codes.redeem(second)).toBe("a-phones-token");
    yield* TestClock.adjust("1 second");
    expect((yield* Effect.flip(codes.redeem(third)))._tag).toBe("InvalidLoginCode");
  }).pipe(Effect.provide(Layer.merge(LoginCodes.layer, TestClock.layer())), Effect.runPromise));
