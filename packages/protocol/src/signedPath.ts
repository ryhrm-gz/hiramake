import { Clock, Duration, Effect, Result } from "effect";
import { Hex } from "effect/encoding";

/*
 * A browser cannot send the server's token with a WebSocket or an `<img>`, only a URL. The token itself never goes
 * into one: the client signs the path with it instead, and what is signed opens that one path until it expires.
 */

const SIGNATURE = "&signature=";

const utf8 = (text: string) => new TextEncoder().encode(text);

const hmacKey = (token: string) =>
  crypto.subtle.importKey("raw", utf8(token), { name: "HMAC", hash: "SHA-256" }, false, ["sign", "verify"]);

/** `path` (with or without query params) with what lets a GET of it through without the token for `lifetime`. */
export const signPath = Effect.fnUntraced(function* (token: string, path: string, lifetime: Duration.Input) {
  const expires = (yield* Clock.currentTimeMillis) + Duration.toMillis(lifetime);
  const separator = path.includes("?") ? "&" : "?";
  const target = `${path}${separator}expires=${expires}`;
  const signature = yield* Effect.promise(async () => crypto.subtle.sign("HMAC", await hmacKey(token), utf8(target)));
  return `${target}${SIGNATURE}${Hex.encode(new Uint8Array(signature))}`;
});

/** Whether `url` (path and query) is as `signPath` made it with the same token, and has not expired. */
export const isSignedPath = Effect.fnUntraced(function* (token: string, url: string) {
  const end = url.lastIndexOf(SIGNATURE);
  if (end === -1) return false;
  const target = url.slice(0, end);
  const signature = Result.getOrNull(Hex.decode(url.slice(end + SIGNATURE.length)));
  if (signature === null) return false;
  const valid = yield* Effect.promise(async () =>
    crypto.subtle.verify("HMAC", await hmacKey(token), new Uint8Array(signature), utf8(target)),
  );
  if (!valid) return false;
  const expires = Number(new URLSearchParams(target.slice(target.indexOf("?"))).get("expires"));
  return (yield* Clock.currentTimeMillis) < expires;
});
