import { expect, test } from "bun:test";
import { Effect, Layer } from "effect";
import { TestClock } from "effect/testing";
import { LoginCodes } from "../src/http/LoginCodes";

test("a login code gives the token once, and only while it lasts", () =>
  Effect.gen(function* () {
    const codes = yield* LoginCodes;
    const first = yield* codes.create("1 minute");
    const second = yield* codes.create("1 minute");
    expect(first).not.toBe(second);

    yield* TestClock.adjust("59 seconds");
    expect(yield* codes.redeem(first)).toBe("the-token");
    expect((yield* Effect.flip(codes.redeem(first)))._tag).toBe("InvalidLoginCode");
    yield* TestClock.adjust("1 second");
    expect((yield* Effect.flip(codes.redeem(second)))._tag).toBe("InvalidLoginCode");
  }).pipe(Effect.provide(Layer.merge(LoginCodes.layer("the-token"), TestClock.layer())), Effect.runPromise));
