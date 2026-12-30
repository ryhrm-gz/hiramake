import { Clock, Context, Duration, Effect, Layer } from "effect";
import { InvalidLoginCode } from "@hiramake/protocol";

/** The app's window opens with a code right away. */
const LIFETIME = Duration.minutes(1);

/**
 * One-time codes that a page of the UI trades for a token (`LoginApi`), that of the app that opens it: a phone has one of
 * its own. A code stands in for the token in a URL, which ends up in the page's history: by then the code is used, or too old to be.
 */
export class LoginCodes extends Context.Service<
  LoginCodes,
  {
    create(token: string): Effect.Effect<string>;
    /** The token, the first time `code` comes and only until it is too old. */
    redeem(code: string): Effect.Effect<string, InvalidLoginCode>;
  }
>()("hiramake/server/LoginCodes") {
  static readonly layer = Layer.sync(LoginCodes, () => {
      const open = new Map<string, { readonly token: string; readonly expires: number }>();
      return LoginCodes.of({
        create: Effect.fnUntraced(function* (token) {
          const now = yield* Clock.currentTimeMillis;
          for (const [code, { expires }] of open) if (expires <= now) open.delete(code);
          const code = Buffer.from(crypto.getRandomValues(new Uint8Array(16))).toString("hex");
          open.set(code, { token, expires: now + Duration.toMillis(LIFETIME) });
          return code;
        }),
        redeem: Effect.fnUntraced(function* (code) {
          const login = open.get(code);
          open.delete(code);
          if (login === undefined || login.expires <= (yield* Clock.currentTimeMillis)) {
            return yield* new InvalidLoginCode();
          }
          return login.token;
        }),
      });
    });
}
