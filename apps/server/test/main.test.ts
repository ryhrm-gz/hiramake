import { afterAll, beforeAll, expect, test } from "bun:test";
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { homedir, tmpdir } from "node:os";
import { join } from "node:path";
import { Effect } from "effect";
import { LOGIN_CODE_FRAGMENT, signPath } from "@hiramake/protocol";

const TOKEN = "the-token";
const bearer = { authorization: `Bearer ${TOKEN}` };
const home = mkdtempSync(join(tmpdir(), "hiramake-main-"));
const ui = join(home, "ui");

beforeAll(() => {
  mkdirSync(join(ui, "static/js"), { recursive: true });
  writeFileSync(join(ui, "index.html"), "<!doctype html><title>hiramake</title>");
  writeFileSync(join(ui, "static/js/index.js"), "export {}");
  writeFileSync(join(home, "secret.txt"), "secret");
});
afterAll(() => rmSync(home, { recursive: true, force: true }));

const freePort = () => {
  const server = Bun.serve({ port: 0, hostname: "127.0.0.1", fetch: () => new Response() });
  const { port } = server;
  server.stop(true);
  return port!;
};

/** The real server, with its data in a temporary folder. */
const startServer = (args: ReadonlyArray<string>, port = freePort()) => {
  // Not what a server that runs these tests was itself told.
  const { HIRAMAKE_TOKEN: _token, HIRAMAKE_HOST: _host, HIRAMAKE_UI_URL: _uiUrl, ...env } = process.env;
  const child = Bun.spawn([process.execPath, join(import.meta.dir, "../src/main.ts"), "--ui", ui, ...args], {
    env: {
      ...env,
      HIRAMAKE_PORT: String(port),
      HIRAMAKE_HOME: join(home, "state"),
      HIRAMAKE_WORKTREE_ROOT: join(home, "worktrees"),
      HIRAMAKE_AGY_BIN: "false",
    },
    stdin: "pipe",
    stdout: "pipe",
    stderr: "inherit",
  });
  /** The first line of stdout with `text`. */
  const lineWith = async (text: string) => {
    let output = "";
    const decoder = new TextDecoder();
    for await (const chunk of child.stdout) {
      output += decoder.decode(chunk, { stream: true });
      const line = output
        .split("\n")
        .slice(0, -1)
        .find((entry) => entry.includes(text));
      if (line !== undefined) return line;
    }
    throw new Error(`The server ended without "${text}": ${output}`);
  };
  return { child, lineWith, url: `http://127.0.0.1:${port}` };
};

const post = (url: string, body: unknown, headers: Record<string, string> = {}) =>
  fetch(url, {
    method: "POST",
    headers: { "content-type": "application/json", ...headers },
    body: JSON.stringify(body),
  });

test("the menu bar app's server serves the UI, gives a page the token once for a code, and ends with the app", async () => {
  const { child, lineWith, url } = startServer(["--managed"]);
  void child.stdin.write(`${TOKEN}\n`);
  void child.stdin.flush();
  expect(await lineWith("HIRAMAKE_READY")).toBe(`HIRAMAKE_READY ${url}`);

  const page = await fetch(url);
  expect(await page.text()).toContain("<title>hiramake</title>");
  expect(page.headers.get("content-type")).toStartWith("text/html");
  expect(page.headers.get("cache-control")).toBe("no-cache");
  expect(page.headers.get("content-security-policy")).toContain("frame-ancestors 'none'");
  const script = await fetch(`${url}/static/js/index.js`);
  expect(await script.text()).toBe("export {}");
  expect(script.headers.get("content-type")).toContain("javascript");
  expect(script.headers.get("x-content-type-options")).toBe("nosniff");
  expect((await fetch(`${url}/static/js/missing.js`)).status).toBe(404);
  expect(await (await fetch(`${url}/static/%2e%2e%2f%2e%2e%2fsecret.txt`)).text()).not.toContain("secret");

  expect((await fetch(`${url}/host`)).status).toBe(401);
  expect((await post(`${url}/login-codes`, {})).status).toBe(401);
  expect((await post(`${url}/login`, { code: "guess" })).status).toBe(403);
  const { code } = (await (await post(`${url}/login-codes`, {}, bearer)).json()) as { readonly code: string };
  expect(code).toMatch(/^[0-9a-f]{32}$/);
  expect(await (await post(`${url}/login`, { code })).json()).toEqual({ token: TOKEN });
  expect((await post(`${url}/login`, { code })).status).toBe(403);
  expect(await (await fetch(`${url}/host`, { headers: bearer })).json()).toEqual({ homeDir: homedir() });

  // As with an open page, which follows the events all the time.
  const events = new WebSocket(
    url.replace(/^http/, "ws") + (await Effect.runPromise(signPath(TOKEN, "/events", "1 minute"))),
  );
  const snapshot = await new Promise<string>((resolve) => (events.onmessage = ({ data }) => resolve(data)));
  expect(JSON.parse(snapshot)).toMatchObject({ _tag: "Snapshot" });
  const disconnected = new Promise<void>((resolve) => (events.onclose = () => resolve()));

  const stoppedAt = performance.now();
  void child.stdin.end();
  await child.exited;
  await disconnected;
  // The app kills it after ten.
  expect(performance.now() - stoppedAt).toBeLessThan(5_000);
}, 20_000);

test("a server started by hand prints a URL that logs a browser in, without the token in it", async () => {
  const { child, lineWith, url } = startServer([]);
  const line = await lineWith("Open hiramake");
  expect(line).toContain(`${url}/${LOGIN_CODE_FRAGMENT}`);
  const code = line.slice(line.indexOf(LOGIN_CODE_FRAGMENT) + LOGIN_CODE_FRAGMENT.length);
  const { token } = (await (await post(`${url}/login`, { code })).json()) as { readonly token: string };
  expect(line).not.toContain(token);
  expect((await fetch(`${url}/health`, { headers: { authorization: `Bearer ${token}` } })).status).toBe(204);
  child.kill("SIGTERM");
  await child.exited;
}, 20_000);

test("a second server on the same port ends before it touches the data", async () => {
  const port = freePort();
  const first = startServer([], port);
  await first.lineWith("Open hiramake");
  const second = startServer([], port);
  expect(await second.child.exited).not.toBe(0);
  expect((await fetch(`${first.url}/`)).status).toBe(200);
  first.child.kill("SIGTERM");
  await first.child.exited;
}, 20_000);
