import { isIP } from "node:net";
import { Effect } from "effect";
import { Mac } from "effect/crypto";
import { HttpMiddleware, HttpRouter, HttpServerRequest, HttpServerResponse } from "effect/http";
import { isSignedPath } from "@hiramake/protocol";
import { CLI_PATH } from "@hiramake/protocol/cli";
import { MCP_PATH } from "../cli/CliAccess";
import { isWebPath } from "./WebFiles";

export interface RequestGuardOptions {
  /** What a request has to show: whoever has it can run commands as the user. */
  readonly token: string;
  /** Where the UI's pages come from when the server does not serve them itself, as in development. */
  readonly webOrigin: string | undefined;
  /** The host the server listens on. */
  readonly hostname: string;
}

const BEARER = "Bearer ";

/** The name in a `Host` header, without the port; null when it is not one. */
const hostnameOf = (host: string | undefined): string | null => {
  if (host === undefined || !URL.canParse(`http://${host}`)) return null;
  return new URL(`http://${host}`).hostname.replace(/^\[|\]$/g, "");
};

const refuse = (status: 401 | 403, reason: string) => Effect.succeed(HttpServerResponse.text(reason, { status }));

/**
 * What a page needs before it has the token: the UI's files, and the endpoint that gives it the token for a code. And
 * what `hrmk` and the agents call, which asks for a token of its own (`CliHttp.ts`, `McpHttp.ts`).
 */
const needsNoToken = ({ method, url }: HttpServerRequest.HttpServerRequest): boolean => {
  const path = url.split("?", 1)[0]!;
  return (
    (method === "GET" && isWebPath(path)) ||
    (method === "POST" && path === "/login") ||
    path.startsWith(`${CLI_PATH}/`) ||
    path === MCP_PATH
  );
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
export const layer = ({ token, webOrigin, hostname }: RequestGuardOptions) => {
  const expected = new TextEncoder().encode(token);
  const hasToken = (authorization: string | undefined) =>
    authorization !== undefined &&
    authorization.startsWith(BEARER) &&
    Mac.timingSafeEqual(expected, new TextEncoder().encode(authorization.slice(BEARER.length)));

  const guard = <E, R>(route: Effect.Effect<HttpServerResponse.HttpServerResponse, E, R>) =>
    Effect.gen(function* () {
      const request = yield* HttpServerRequest.HttpServerRequest;
      const { host, origin, authorization } = request.headers;

      const name = hostnameOf(host);
      if (name === null || (name !== "localhost" && name !== hostname && isIP(name) === 0)) {
        return yield* refuse(403, "Forbidden host");
      }
      if (origin !== undefined && origin !== `http://${host}` && origin !== webOrigin) {
        return yield* refuse(403, "Forbidden origin");
      }

      const allowed =
        needsNoToken(request) ||
        hasToken(authorization) ||
        (request.method === "GET" && (yield* isSignedPath(token, request.url)));
      return allowed ? yield* route : yield* refuse(401, "Unauthorized");
    });

  // Without allowed origins, `cors` would allow every one.
  const cors = webOrigin === undefined ? undefined : HttpMiddleware.cors({ allowedOrigins: [webOrigin] });
  return HttpRouter.middleware((route) => (cors === undefined ? guard(route) : cors(guard(route))), { global: true });
};
