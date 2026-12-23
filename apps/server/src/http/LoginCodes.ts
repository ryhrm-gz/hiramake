import { Clock, Context, Duration, Effect, Layer } from "effect";
import { InvalidLoginCode } from "@hiramake/protocol";

/** The app's window opens with a code right away. */
const LIFETIME = Duration.minutes(1);

/**
 * One-time codes that a page of the UI trades for the server's token (`LoginApi`). A code stands in for the token in a
 * URL, which ends up in the page's history: by then the code is used, or too old to be.
 */
export class LoginCodes extends Context.Service<
  LoginCodes,
  {
    readonly create: Effect.Effect<string>;
    /** The token, the first time `code` comes and only until it is too old. */
    redeem(code: string): Effect.Effect<string, InvalidLoginCode>;
  }
>()("hiramake/server/LoginCodes") {
  static readonly layer = (token: string) =>
    Layer.sync(LoginCodes, () => {
      const expiries = new Map<string, number>();
      return LoginCodes.of({
        create: Effect.gen(function* () {
          const now = yield* Clock.currentTimeMillis;
          for (const [code, expires] of expiries) if (expires <= now) expiries.delete(code);
          const code = Buffer.from(crypto.getRandomValues(new Uint8Array(16))).toString("hex");
          expiries.set(code, now + Duration.toMillis(LIFETIME));
          return code;
        }),
        redeem: Effect.fnUntraced(function* (code) {
          const expires = expiries.get(code);
          expiries.delete(code);
          if (expires === undefined || expires <= (yield* Clock.currentTimeMillis))
            return yield* new InvalidLoginCode();
          return token;
        }),
      });
    });
}
