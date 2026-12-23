import type { Duration } from "effect";
import { Context, Effect } from "effect";
import { signPath } from "@hiramake/protocol";

/** The server the page is logged in to (`Session.ts`). */
export class ServerConnection extends Context.Service<
  ServerConnection,
  {
    readonly url: string;
    /** What every request to the server has to carry. It never goes into a URL: sign the path with it. */
    readonly token: string;
    /** Runs when the server no longer takes the token, as after a restart, which makes a new one. */
    readonly refused: Effect.Effect<void>;
  }
>()("hiramake/desktop/ServerConnection") {}

/** A URL the browser can open by itself, for an `<img>` or a WebSocket: `path` is signed, and good for `lifetime`. */
export const signedUrl = (
  { url, token }: ServerConnection["Service"],
  path: string,
  lifetime: Duration.Input,
): Effect.Effect<string> => signPath(token, path, lifetime).pipe(Effect.map((signed) => `${url}${signed}`));

/** Signed just before the socket opens, which is all the time it has to last. */
export const signedSocketUrl = (connection: ServerConnection["Service"], path: string): Effect.Effect<string> =>
  signedUrl(connection, path, "30 seconds").pipe(Effect.map((url) => url.replace(/^http/, "ws")));
