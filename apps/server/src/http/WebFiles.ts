import { join } from "node:path";
import { Effect } from "effect";
import { HttpRouter, HttpServerResponse, HttpStaticServer } from "effect/http";

/** Where Rsbuild puts everything but the page itself, under names with a hash of the content. */
const STATIC = "/static";

/** Whether a GET of `path` (no query) is for a file of the UI. These hold no secret, and a page loads them with no token. */
export const isWebPath = (path: string): boolean => path === "/" || path.startsWith(`${STATIC}/`);

/**
 * The page can do whatever the user can, so nothing but the UI's own scripts may run in it, it talks to no other
 * server, and no other page may frame it: a click on 「許可」 has to be the user's own.
 */
const CONTENT_SECURITY_POLICY = [
  "default-src 'self'",
  // The views set sizes and positions with `style`, as xterm.js does its own.
  "style-src 'self' 'unsafe-inline'",
  "img-src 'self' data: blob:",
  "font-src 'self' data:",
  "object-src 'none'",
  "base-uri 'none'",
  "form-action 'none'",
  "frame-ancestors 'none'",
].join("; ");

const SECURITY_HEADERS = {
  "content-security-policy": CONTENT_SECURITY_POLICY,
  "cross-origin-opener-policy": "same-origin",
  "cross-origin-resource-policy": "same-origin",
  "referrer-policy": "no-referrer",
  "x-content-type-options": "nosniff",
  "x-frame-options": "DENY",
};

const withSecurityHeaders = Effect.map(HttpServerResponse.setHeaders(SECURITY_HEADERS));

/** Serves the UI as `rsbuild build` left it in `dir`. */
export const layer = (dir: string) =>
  HttpRouter.use(
    Effect.fnUntraced(function* (router) {
      const files = yield* HttpStaticServer.make({
        root: join(dir, STATIC),
        cacheControl: "public, max-age=31536000, immutable",
      });
      const page = HttpServerResponse.file(join(dir, "index.html"), {
        contentType: "text/html; charset=utf-8",
        headers: { "cache-control": "no-cache" },
      });
      yield* router.add("GET", "/", withSecurityHeaders(page));
      yield* router.prefixed(STATIC).add("GET", "/*", withSecurityHeaders(files));
    }),
  );
