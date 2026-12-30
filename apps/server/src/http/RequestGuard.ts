import { isIP } from "node:net";
import { Effect } from "effect";
import { Mac } from "effect/crypto";
import { HttpMiddleware, HttpRouter, HttpServerRequest, HttpServerResponse } from "effect/http";
import { isSignedPath } from "@hiramake/protocol";
import { CLI_PATH } from "@hiramake/protocol/cli";
import { MCP_PATH } from "../cli/CliAccess";
import { isWebPath } from "./WebFiles";

export interface RequestGuardOptions {
  /** Of which a request has to show one: whoever has it can run commands as the user. */
  readonly tokens: Effect.Effect<ReadonlyArray<string>>;
  /** Where the UI's pages come from when the server does not serve them itself, as in development. */
  readonly webOrigin: string | undefined;
  /** The host the server listens on. */
  readonly hostname: string;
  /** On the port for phones: what is this machine's own business is refused there. Told which token was shown. */
  readonly phones?: { readonly seen: (token: string) => Effect.Effect<void> };
}

const BEARER = "Bearer ";

/** The name in a `Host` header, without the port; null when it is not one. */
const hostnameOf = (host: string | undefined): string | null => {
  if (host === undefined || !URL.canParse(`http://${host}`)) return null;
  return new URL(`http://${host}`).hostname.replace(/^\[|\]$/g, "");
};

/** The token in `Authorization`; null without one. */
const bearerOf = ({ headers: { authorization } }: HttpServerRequest.HttpServerRequest): string | null =>
  authorization?.startsWith(BEARER) === true ? authorization.slice(BEARER.length) : null;

/** The token of the request that is being answered. The guard let none through without, but in tests. */
export const callersToken = Effect.map(HttpServerRequest.HttpServerRequest, (request) => bearerOf(request) ?? "");

const pathOf = ({ url }: HttpServerRequest.HttpServerRequest): string => url.split("?", 1)[0]!;

const refuse = (status: 401 | 403, reason: string) => Effect.succeed(HttpServerResponse.text(reason, { status }));

/**
 * What a page needs before it has the token: the UI's files, and the endpoint that gives it the token for a code. And
 * what `hrmk` and the agents call, which asks for a token of its own (`CliHttp.ts`, `McpHttp.ts`).
 */
const needsNoToken = (request: HttpServerRequest.HttpServerRequest): boolean => {
  const path = pathOf(request);
  return (
    (request.method === "GET" && isWebPath(path)) ||
    (request.method === "POST" && path === "/login") ||
    path.startsWith(`${CLI_PATH}/`) ||
    path === MCP_PATH
  );
};

/** The same for a phone. It pairs with a code, and what runs on this machine has no business on its port. */
const phoneNeedsNoToken = (request: HttpServerRequest.HttpServerRequest): boolean => {
  const path = pathOf(request);
  return (
    (request.method === "GET" && isWebPath(path)) ||
    (request.method === "POST" && (path === "/login" || path === "/device/pair"))
  );
};

/**
 * Only the user at this machine decides which phones come in, and these show a dialog or a window here. A path is
 * matched as the router does, which takes an escaped one for the same.
 */
const isKeptFromPhones = (request: HttpServerRequest.HttpServerRequest): boolean => {
  const raw = pathOf(request);
  const path = URL.canParse(raw, "http://host") ? safeDecode(raw) : null;
  return path === null || /^\/+((mobile|cli|mcp)(\/|$)|host\/(pick-|open-in-|language))/i.test(path);
};

const safeDecode = (path: string): string | null => {
  try {
    return decodeURIComponent(path);
  } catch {
    return null;
  }
};

/**
 * Lets through only the requests of hiramake's own clients, on every route:
 *
 * - `Host` is an address or a name of this machine. Another site can point its own name here (DNS rebinding), and
 *   its pages would then count as the server's own.
 * - `Origin`, when there is one, is the server's own, by the name in `Host`, or `webOrigin`. A request without one is
 *   not from another site's script.
 * - The token is in `Authorization`, or the URL is signed with it (`signPath`), which only a GET may be. Only what a
 *   page needs to get the token goes without, and what `hrmk` and the agents call.
 *
 * A CORS preflight from `webOrigin` is answered before any of it: it carries no token and reaches no route.
 */
export const layer = ({ tokens, webOrigin, hostname, phones }: RequestGuardOptions) => {
  const encoder = new TextEncoder();
  /** The one of the tokens that the request goes by; null when it has none. */
  const tokenOf = Effect.fnUntraced(function* (request: HttpServerRequest.HttpServerRequest) {
    const good = yield* tokens;
    const shown = bearerOf(request);
    if (shown !== null) {
      const bytes = encoder.encode(shown);
      return good.find((token) => Mac.timingSafeEqual(encoder.encode(token), bytes)) ?? null;
    }
    if (request.method !== "GET") return null;
    for (const token of good) if (yield* isSignedPath(token, request.url)) return token;
    return null;
  });

  const guard = <E, R>(route: Effect.Effect<HttpServerResponse.HttpServerResponse, E, R>) =>
    Effect.gen(function* () {
      const request = yield* HttpServerRequest.HttpServerRequest;
      const { host, origin } = request.headers;

      const name = hostnameOf(host);
      if (name === null || (name !== "localhost" && name !== hostname && isIP(name) === 0)) {
        return yield* refuse(403, "Forbidden host");
      }
      if (origin !== undefined && origin !== `http://${host}` && origin !== webOrigin) {
        return yield* refuse(403, "Forbidden origin");
      }

      if (phones !== undefined && isKeptFromPhones(request)) return yield* refuse(403, "Only on the machine itself");
      if ((phones === undefined ? needsNoToken : phoneNeedsNoToken)(request)) return yield* route;
      const token = yield* tokenOf(request);
      if (token === null) return yield* refuse(401, "Unauthorized");
      if (phones !== undefined) yield* phones.seen(token);
      return yield* route;
    });

  // Without allowed origins, `cors` would allow every one.
  const cors = webOrigin === undefined ? undefined : HttpMiddleware.cors({ allowedOrigins: [webOrigin] });
  return HttpRouter.middleware((route) => (cors === undefined ? guard(route) : cors(guard(route))), { global: true });
};
