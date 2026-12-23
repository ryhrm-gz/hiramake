import { beforeEach, expect, test } from "bun:test";
import { Effect } from "effect";
import { FetchHttpClient } from "effect/http";
import { followLogins, openSession } from "../src/renderer/services/Session";
import { memoryStorage, setGlobal } from "./globals";

const KEY = "hiramake:token";
let items: Map<string, string>;
let shownUrls: Array<string>;
let reloads: number;

/** Opens the page at `hash`, as the browser would. */
const openPage = (hash: string) => {
  setGlobal("location", { hash, pathname: "/", search: "", reload: () => void reloads++ });
  setGlobal("history", { replaceState: (_state: unknown, _title: string, url: string) => shownUrls.push(url) });
};

beforeEach(() => {
  items = memoryStorage();
  shownUrls = [];
  reloads = 0;
  openPage("");
});

/** A server that takes `token`, gives it once for `code`, and fails its first `failures` requests. */
const withServer = async (use: (url: string) => Promise<void>, { failures = 0 } = {}) => {
  let code: string | null = "code";
  let left = failures;
  const server = Bun.serve({
    port: 0,
    hostname: "127.0.0.1",
    fetch: async (request) => {
      if (left-- > 0) return new Response(null, { status: 503 });
      if (new URL(request.url).pathname === "/login") {
        const given = (await request.json()) as { readonly code: string };
        if (given.code !== code) return Response.json({ _tag: "InvalidLoginCode" }, { status: 403 });
        code = null;
        return Response.json({ token: "new" });
      }
      const allowed = request.headers.get("authorization") === "Bearer new";
      return allowed ? Response.json({ homeDir: "/Users/me" }) : new Response(null, { status: 401 });
    },
  });
  await use(`http://127.0.0.1:${server.port}`);
  await server.stop(true);
};

const open = (url: string) => openSession(url).pipe(Effect.provide(FetchHttpClient.layer), Effect.runPromise);

test("a page opened with a code trades it for the token, which it keeps, and hides the code", () =>
  withServer(async (url) => {
    items.set(KEY, "old");
    openPage("#code=code");
    expect(await open(url)).toMatchObject({ connection: { url, token: "new" }, homeDir: "/Users/me" });
    expect(shownUrls).toEqual(["/"]);
    expect(items.get(KEY)).toBe("new");

    // As from the history: the code is used up, and the token still good.
    expect(await open(url)).toMatchObject({ connection: { token: "new" } });
    openPage("");
    expect(await open(url)).toMatchObject({ connection: { token: "new" } });
  }));

test("a page without a login, or with that of an earlier server, has no session", () =>
  withServer(async (url) => {
    expect(await open(url)).toBeNull();
    items.set(KEY, "old");
    expect(await open(url)).toBeNull();
    expect(items.has(KEY)).toBe(false);
    openPage("#code=guess");
    expect(await open(url)).toBeNull();
  }));

test("a page waits for a server that is still starting", () =>
  withServer(
    async (url) => {
      items.set(KEY, "new");
      expect(await open(url)).toMatchObject({ homeDir: "/Users/me" });
    },
    { failures: 1 },
  ));

test("a refused token is forgotten and the page loaded again, but not what another tab logged in with since", () =>
  withServer(async (url) => {
    items.set(KEY, "new");
    const session = await open(url);
    await Effect.runPromise(session!.connection.refused);
    expect([items.has(KEY), reloads]).toEqual([false, 1]);
    items.set(KEY, "newer");
    await Effect.runPromise(session!.connection.refused);
    expect([items.get(KEY), reloads]).toEqual(["newer", 2]);
  }));

test("a page loads again for a new login, in another tab or by a URL opened in its own", async () => {
  const listeners = new Map<string, (event: unknown) => void>();
  setGlobal("window", { addEventListener: (name: string, listener: () => void) => listeners.set(name, listener) });
  await Effect.runPromise(followLogins("new"));
  const stored = (key: string, newValue: string | null) => listeners.get("storage")!({ key, newValue });

  stored("hiramake:layout", "{}");
  stored(KEY, null);
  stored(KEY, "new");
  listeners.get("hashchange")!({});
  expect(reloads).toBe(0);
  stored(KEY, "newer");
  expect(reloads).toBe(1);
  openPage("#code=code");
  listeners.get("hashchange")!({});
  expect(reloads).toBe(2);
});
