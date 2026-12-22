import { afterAll, expect, test } from "bun:test";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { type ServerProcess, startServer } from "../src/main/serverProcess";

const home = mkdtempSync(join(tmpdir(), "hiramake-server-process-"));
afterAll(() => rmSync(home, { recursive: true, force: true }));

/** The real server, as the app starts it, but with its data in a temporary folder. */
const startRealServer = (): ServerProcess =>
  startServer({
    command: process.execPath,
    args: [join(import.meta.dir, "../../server/src/main.ts"), "--managed"],
    env: {
      ...process.env,
      HIRAMAKE_HOME: home,
      HIRAMAKE_WORKTREE_ROOT: join(home, "worktrees"),
      HIRAMAKE_AGY_BIN: "false",
    },
  });

const health = (url: string, headers: Record<string, string> = {}) =>
  fetch(`${url}/health`, { headers }).then((response) => response.status);

test("the app's server takes a free port, answers only with the token, and ends with the app", async () => {
  const server = startRealServer();
  const { url, token } = await server.connection;
  expect(url).toMatch(/^http:\/\/127\.0\.0\.1:\d+$/);
  expect(url).not.toEndWith(":4100");

  expect(await health(url)).toBe(401);
  expect(await health(url, { authorization: `Bearer ${token}` })).toBe(204);

  // As in the app, whose event stream is open all the time.
  const events = await fetch(`${url}/events`, { headers: { authorization: `Bearer ${token}` } });
  await events.body!.getReader().read();

  const stoppedAt = performance.now();
  await server.stop();
  // By itself, not killed after the timeout.
  expect(performance.now() - stoppedAt).toBeLessThan(5_000);
  expect(await health(url).catch(() => "unreachable")).toBe("unreachable");
}, 20_000);

test("a server that cannot start tells why", async () => {
  const missing = startServer({ command: "hiramake-no-such-command", args: [] });
  expect(await missing.connection.catch((error: Error) => error.message)).toContain("hiramake-no-such-command");
  await missing.exited;

  const broken = startServer({ command: "sh", args: ["-c", "echo the reason >&2; exit 3"] });
  expect(await broken.connection.catch((error: Error) => error.message)).toBe("exit code 3\nthe reason");
  await broken.stop();
});
