import { expect, test } from "bun:test";
import { request as httpRequest } from "node:http";
import { BunHttpServer } from "@effect/platform-bun";
import { Effect, Layer } from "effect";
import { HttpRouter, HttpServer, HttpServerResponse } from "effect/http";
import { TestClock } from "effect/testing";
import { isSignedPath, signPath } from "@hiramake/protocol";
import * as RequestGuard from "../src/http/RequestGuard";

const TOKEN = "the-token";
/** The UI of the Rsbuild dev server. */
const DEV_UI = "http://localhost:3000";
const bearer = { Authorization: `Bearer ${TOKEN}` };

/** Runs `use` with the URL of a server that has a route for reading and one for writing, and counts their calls. */
const withServer = (
  use: (base: string, calls: () => number) => Promise<void>,
  { hostname = "127.0.0.1", webOrigin }: { readonly hostname?: string; readonly webOrigin?: string } = {},
) => {
  let calls = 0;
  const route = Effect.sync(() => {
    calls += 1;
    return HttpServerResponse.text("reached");
  });
  const routes = Layer.mergeAll(
    HttpRouter.add("GET", "/files/:id", route),
    HttpRouter.add("POST", "/threads", route),
    HttpRouter.add("GET", "/", route),
    HttpRouter.add("GET", "/static/*", route),
    HttpRouter.add("POST", "/login", route),
    HttpRouter.add("GET", "/cli/status", route),
    HttpRouter.add("POST", "/mcp", route),
    RequestGuard.layer({ tokens: Effect.succeed([TOKEN]), webOrigin, hostname }),
  );
  return Effect.gen(function* () {
    const base = yield* HttpServer.addressFormattedWith(Effect.succeed);
    yield* Effect.promise(() => use(base, () => calls));
  }).pipe(
    Effect.provide(
      HttpRouter.serve(routes, { disableLogger: true, disableListenLog: true }).pipe(
        Layer.provideMerge(BunHttpServer.layerTest),
      ),
    ),
    Effect.runPromise,
  );
};

/** A request with exactly these headers: `fetch` sets `Host` and, for a body, `Content-Type` by itself. */
const send = (url: string, method: string, headers: Record<string, string>, body?: string) =>
  new Promise<{ status: number; headers: Record<string, unknown> }>((resolve, reject) => {
    const req = httpRequest(url, { method, headers }, (res) => {
      res.resume();
      res.on("end", () => resolve({ status: res.statusCode ?? 0, headers: res.headers }));
    });
    req.on("error", reject);
    req.end(body);
  });

test("every route needs the token, also one that does not exist", () =>
  withServer(async (base, calls) => {
    for (const path of ["/files/a", "/nothing"]) {
      expect((await send(`${base}${path}`, "GET", {})).status).toBe(401);
      expect((await send(`${base}${path}`, "GET", { Authorization: "Bearer other" })).status).toBe(401);
      expect((await send(`${base}${path}`, "GET", { Authorization: TOKEN })).status).toBe(401);
    }
    expect(calls()).toBe(0);
    expect((await send(`${base}/files/a`, "GET", bearer)).status).toBe(200);
    expect((await send(`${base}/nothing`, "GET", bearer)).status).toBe(404);
    expect(calls()).toBe(1);
  }));

test("another site reaches nothing, whatever way it asks", () =>
  withServer(async (base, calls) => {
    // A body without a type needs no CORS preflight, and the API reads it as JSON.
    expect((await send(`${base}/threads`, "POST", { Origin: "https://evil.example" }, "{}")).status).toBe(403);
    expect((await send(`${base}/threads`, "POST", { Origin: "null" }, "{}")).status).toBe(403);
    expect((await send(`${base}/threads`, "POST", {}, "{}")).status).toBe(401);
    // DNS rebinding: the site's own name, pointed at this machine.
    for (const host of ["evil.example", "evil.example:4100", "127.0.0.1.evil.example", "localhost.evil.example"]) {
      expect((await send(`${base}/files/a`, "GET", { Host: host, ...bearer })).status).toBe(403);
    }
    // Even with the token.
    expect((await send(`${base}/threads`, "POST", { ...bearer, Origin: "https://evil.example" }, "{}")).status).toBe(
      403,
    );
    expect(calls()).toBe(0);
  }));

test("an address, localhost and the host the server listens on are its own names", () =>
  withServer(
    async (base) => {
      for (const host of ["127.0.0.1:4100", "localhost:4100", "[::1]:4100", "192.168.1.5", "my-mac.local"]) {
        expect((await send(`${base}/files/a`, "GET", { Host: host, ...bearer })).status).toBe(200);
      }
    },
    { hostname: "my-mac.local" },
  ));

test("the page the server serves may call it, by any of its names, and a page on another port may not", () =>
  withServer(async (base, calls) => {
    for (const host of ["127.0.0.1:4100", "localhost:4100"]) {
      const own = { Host: host, Origin: `http://${host}`, ...bearer };
      expect((await send(`${base}/threads`, "POST", own, "{}")).status).toBe(200);
    }
    expect(calls()).toBe(2);
    for (const origin of ["http://127.0.0.1:4101", "https://127.0.0.1:4100", DEV_UI]) {
      const other = { Host: "127.0.0.1:4100", Origin: origin, ...bearer };
      const refused = await send(`${base}/threads`, "POST", other, "{}");
      expect(refused.status).toBe(403);
      expect(refused.headers["access-control-allow-origin"]).toBeUndefined();
    }
    expect(calls()).toBe(2);
  }));

test("what hrmk calls is let through to ask for its own token, and nothing else with it", () =>
  withServer(async (base, calls) => {
    const caller = { Authorization: "Bearer a-callers-token" };
    expect((await send(`${base}/cli/status`, "GET", caller)).status).toBe(200);
    expect(calls()).toBe(1);
    expect((await send(`${base}/cli/status`, "GET", { ...caller, Origin: "https://evil.example" })).status).toBe(403);
    expect((await send(`${base}/cli/status`, "GET", { ...caller, Host: "evil.example" })).status).toBe(403);
    for (const path of ["/cli/../files/a", "/cli/%2e%2e/files/a", "//files/a", "/cli/..%2ffiles/a"]) {
      expect((await send(`${base}${path}`, "GET", caller)).status).not.toBe(200);
    }
    expect((await send(`${base}/files/a`, "GET", caller)).status).toBe(401);
    expect(calls()).toBe(1);
  }));

test("what an agent calls over MCP is let through to ask for its own token, but not from another site", () =>
  withServer(async (base, calls) => {
    const caller = { Authorization: "Bearer a-callers-token" };
    expect((await send(`${base}/mcp`, "POST", caller, "{}")).status).toBe(200);
    expect(calls()).toBe(1);
    expect((await send(`${base}/mcp`, "POST", { ...caller, Origin: "https://evil.example" }, "{}")).status).toBe(403);
    expect((await send(`${base}/mcp`, "POST", { ...caller, Host: "evil.example" }, "{}")).status).toBe(403);
    for (const path of ["/mcp/../files/a", "/mcp/%2e%2e/files/a", "/mcp/files/a"]) {
      expect((await send(`${base}${path}`, "GET", caller)).status).not.toBe(200);
    }
    expect(calls()).toBe(1);
  }));

test("only the UI's files and the login need no token, and those too not for another site", () =>
  withServer(async (base, calls) => {
    expect((await send(`${base}/`, "GET", {})).status).toBe(200);
    expect((await send(`${base}/static/js/index.js`, "GET", {})).status).toBe(200);
    expect((await send(`${base}/login`, "POST", { Origin: base }, "{}")).status).toBe(200);
    expect(calls()).toBe(3);

    expect((await send(`${base}/login`, "POST", { Origin: "https://evil.example" }, "{}")).status).toBe(403);
    expect((await send(`${base}/`, "GET", { Host: "evil.example" })).status).toBe(403);
    for (const path of [
      "/static",
      "/staticfiles",
      "/login",
      "/login/",
      "/static/../files/a",
      "/static/%2e%2e/files/a",
    ]) {
      expect((await send(`${base}${path}`, "GET", {})).status).toBe(401);
    }
    expect((await send(`${base}/static/js/index.js`, "POST", {}, "{}")).status).toBe(401);
    expect((await send(`${base}/login-codes`, "POST", {}, "{}")).status).toBe(401);
    expect(calls()).toBe(3);
  }));

test("the development UI's page passes the CORS preflight and can read what is refused", () =>
  withServer(
    async (base, calls) => {
      const preflight = await send(`${base}/threads`, "OPTIONS", {
        Origin: DEV_UI,
        "Access-Control-Request-Method": "POST",
        "Access-Control-Request-Headers": "authorization,content-type",
      });
      expect(preflight.status).toBe(204);
      expect(preflight.headers["access-control-allow-origin"]).toBe(DEV_UI);
      expect(preflight.headers["access-control-allow-headers"]).toContain("authorization");
      expect(calls()).toBe(0);

      const refused = await send(`${base}/threads`, "POST", { Origin: DEV_UI }, "{}");
      expect(refused.status).toBe(401);
      expect(refused.headers["access-control-allow-origin"]).toBe(DEV_UI);
      expect((await send(`${base}/threads`, "POST", { Origin: DEV_UI, ...bearer }, "{}")).status).toBe(200);
    },
    { webOrigin: DEV_UI },
  ));

test("a signed path opens that path alone, and only to read", () =>
  withServer(async (base, calls) => {
    const signed = await Effect.runPromise(signPath(TOKEN, "/files/a", "1 minute"));
    expect(signed).not.toContain(TOKEN);
    expect((await send(`${base}${signed}`, "GET", {})).status).toBe(200);
    expect(calls()).toBe(1);

    // Paths that already carry query parameters append `&expires=` instead of a second `?`.
    const withQuery = await Effect.runPromise(signPath(TOKEN, "/files/a?thumbnail=1", "1 minute"));
    expect(withQuery).toContain("?thumbnail=1&expires=");
    expect((await send(`${base}${withQuery}`, "GET", {})).status).toBe(200);
    expect(calls()).toBe(2);

    const write = await Effect.runPromise(signPath(TOKEN, "/threads", "1 minute"));
    const others = [
      signed.replace("/files/a", "/files/b"),
      signed.replace("expires=", "expires=9"),
      `${signed}00`,
      withQuery.replace("thumbnail=1", "thumbnail=0"),
    ];
    for (const url of others) expect((await send(`${base}${url}`, "GET", {})).status).toBe(401);
    expect((await send(`${base}${write}`, "POST", {}, "{}")).status).toBe(401);
    expect(calls()).toBe(2);
  }));

test("a signature expires, and is worth nothing with another token", () =>
  Effect.gen(function* () {
    const signed = yield* signPath(TOKEN, "/files/a", "30 seconds");
    expect(yield* isSignedPath(TOKEN, signed)).toBe(true);
    expect(yield* isSignedPath("other", signed)).toBe(false);
    expect(yield* isSignedPath(TOKEN, "/files/a")).toBe(false);
    expect(yield* isSignedPath(TOKEN, "/files/a?expires=99999999999999&signature=zz")).toBe(false);
    yield* TestClock.adjust("29 seconds");
    expect(yield* isSignedPath(TOKEN, signed)).toBe(true);
    yield* TestClock.adjust("1 second");
    expect(yield* isSignedPath(TOKEN, signed)).toBe(false);
  }).pipe(Effect.provide(TestClock.layer()), Effect.runPromise));
