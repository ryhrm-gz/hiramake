import { Database } from "bun:sqlite";
import { afterAll, beforeAll, expect, test } from "bun:test";
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { homedir, tmpdir } from "node:os";
import { join } from "node:path";
import { Effect } from "effect";
import { signPath } from "@hiramake/protocol";
import { isRunning } from "./processes";
import { commit, initRepo } from "./repo";

const TOKEN = "the-token";
const bearer = { authorization: `Bearer ${TOKEN}` };
const home = mkdtempSync(join(tmpdir(), "hiramake-main-"));
const web = join(home, "web");
const bin = join(home, "bin");

beforeAll(async () => {
  mkdirSync(join(web, "static/js"), { recursive: true });
  writeFileSync(join(web, "index.html"), "<!doctype html><title>hiramake</title>");
  writeFileSync(join(web, "static/js/index.js"), "export {}");
  writeFileSync(join(home, "secret.txt"), "secret");
  mkdirSync(bin);
  const hrmk = `exec "${process.execPath}" --no-env-file --config=/dev/null "${join(import.meta.dir, "../../cli/src/main.ts")}" "$@"`;
  writeFileSync(join(bin, "hrmk"), `#!/bin/sh\n${hrmk}\n`, { mode: 0o755 });
  await Bun.build({
    entrypoints: [join(import.meta.dir, "../src/main.ts")],
    target: "bun",
    outdir: home,
    naming: "server.js",
  });
});
afterAll(() => rmSync(home, { recursive: true, force: true }));

const freePort = () => {
  const server = Bun.serve({ port: 0, hostname: "127.0.0.1", fetch: () => new Response() });
  const { port } = server;
  void server.stop(true);
  return port!;
};

/**
 * The real server, started as the app does, with its data in a temporary folder. `agy` is the agent to run. It is one
 * file here as it is in the app, and is up in half the time.
 */
const startServer = (port = freePort(), agy = "false", more: Record<string, string> = {}) => {
  // Not what a server that runs these tests was itself told.
  const {
    HIRAMAKE_TOKEN: _token,
    HIRAMAKE_HOST: _host,
    HIRAMAKE_WEB_URL: _webUrl,
    HIRAMAKE_LANGUAGE: _language,
    HIRAMAKE_CLAUDE_BIN: _claudeBin,
    HIRAMAKE_GROK_BIN: _grokBin,
    ...env
  } = process.env;
  const child = Bun.spawn([process.execPath, join(home, "server.js"), "--web", web, "--bin", bin], {
    env: {
      ...env,
      HIRAMAKE_PORT: String(port),
      HIRAMAKE_HOME: join(home, "state"),
      HIRAMAKE_WORKTREE_ROOT: join(home, "worktrees"),
      HIRAMAKE_AGY_BIN: agy,
      ...more,
    },
    stdin: "pipe",
    stdout: "pipe",
    stderr: "inherit",
  });
  void child.stdin.write(`${TOKEN}\n`);
  void child.stdin.flush();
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

/** Reads until `text` comes: a ping may be first. */
const untilRead = async (stream: Pick<ReadableStreamDefaultReader<Uint8Array>, "read">, text: string) => {
  const decoder = new TextDecoder();
  let read = "";
  while (!read.includes(text)) {
    const { done, value } = await stream.read();
    if (done) throw new Error(`The stream ended without "${text}": ${read}`);
    read += decoder.decode(value, { stream: true });
  }
};

const post = (url: string, body: unknown, headers: Record<string, string> = {}) =>
  fetch(url, {
    method: "POST",
    headers: { "content-type": "application/json", ...headers },
    body: JSON.stringify(body),
  });

test("the menu bar app's server serves the UI, gives a page the token once for a code, and ends with the app", async () => {
  const { child, lineWith, url } = startServer();
  expect(await lineWith("HIRAMAKE_READY")).toBe(`HIRAMAKE_READY ${url} ${url}`);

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
  const events = (await fetch(`${url}/events`, { headers: bearer })).body!.getReader();
  await untilRead(events, '"_tag":"Snapshot"');
  const notifications = (await fetch(`${url}/notifications`, { headers: bearer })).body!.getReader();
  await untilRead(notifications, 'data: {"_tag":"WaitingThreads","threads":[]}\n');
  const ends = Promise.all(
    [events, notifications].map(async (stream) => {
      try {
        while (!(await stream.read()).done);
        return "ended";
      } catch {
        return "cut off";
      }
    }),
  );

  // And with an open terminal.
  const repo = join(home, "repo");
  initRepo(repo);
  commit(repo, "one");
  await post(`${url}/repositories`, { cwd: repo }, bearer);
  const terminal = "/terminals/terminal-1";
  const opened = await fetch(url + terminal, {
    method: "PUT",
    headers: { "content-type": "application/json", ...bearer },
    body: JSON.stringify({ cwd: repo }),
  });
  expect(opened.status).toBe(200);
  const signed = await Effect.runPromise(signPath(TOKEN, `${terminal}/ws`, "30 seconds"));
  const socket = new WebSocket(url.replace("http", "ws") + signed);
  await new Promise((resolve, reject) => {
    socket.onopen = resolve;
    socket.onerror = reject;
  });
  const terminalClosed = new Promise<string>((resolve) => {
    socket.onclose = ({ reason }) => resolve(reason);
  });

  const stoppedAt = performance.now();
  void child.stdin.end();
  await child.exited;
  // It ends them itself: only what is still open after a second is cut off.
  expect(await ends).toEqual(["ended", "ended"]);
  expect(await terminalClosed).toBe("Server shutting down");
  // The app kills it after ten.
  expect(performance.now() - stoppedAt).toBeLessThan(5_000);
}, 20_000);

test("the port for phones opens next to the app's when the user turns it on, and closes with the server", async () => {
  const port = freePort();
  const { child, lineWith, url } = startServer(port, undefined, { HIRAMAKE_HOME: join(home, "mobile-state") });
  await lineWith("HIRAMAKE_READY");
  const phones = () => fetch(`https://127.0.0.1:${port + 10}/`, { tls: { rejectUnauthorized: false } });
  await expect(phones()).rejects.toThrow();
  const headers = { "content-type": "application/json", ...bearer };
  const answer = await fetch(`${url}/mobile`, { method: "PUT", headers, body: JSON.stringify({ enabled: true }) });
  expect(answer.status).toBe(200);
  const isReady = async () =>
    ((await (await fetch(`${url}/mobile`, { headers })).json()) as { readonly status: string }).status === "ready";
  while (!(await isReady())) await Bun.sleep(20);
  expect(await (await phones()).text()).toContain("<title>hiramake</title>");
  void child.stdin.end();
  expect(await child.exited).toBe(0);
}, 20_000);

test("a second server on the same port ends before it touches the data", async () => {
  const port = freePort();
  const agent = makeAgent("waiting-agent", () => "exit 0");
  const first = startServer(port, agent.executable);
  await first.lineWith("HIRAMAKE_READY");
  const started = await post(`${first.url}/threads`, { provider: "antigravity", cwd: home }, bearer);
  const { threadId } = (await started.json()) as { readonly threadId: string };
  const second = startServer(port);
  expect(await second.child.exited).not.toBe(0);
  expect((await fetch(`${first.url}/`)).status).toBe(200);
  // As it would, on its way out, with the threads that the data has as running.
  const db = new Database(join(home, "state/state.sqlite"), { readonly: true });
  const events = db.query("SELECT type FROM events WHERE thread_id = ?").all(threadId);
  expect(events).toEqual([{ type: "ThreadStarted" }]);
  db.close();
  first.child.kill("SIGTERM");
  await first.child.exited;
}, 20_000);

test("an upload that is under way when the app quits is still taken in", async () => {
  const { child, lineWith, url } = startServer();
  await lineWith("HIRAMAKE_READY");
  const firstChunkSent = Promise.withResolvers<void>();
  const rest = Promise.withResolvers<void>();
  let part = 0;
  const body = new ReadableStream<Uint8Array>({
    async pull(controller) {
      if (part++ === 0) {
        controller.enqueue(new TextEncoder().encode("the first half, "));
        return;
      }
      firstChunkSent.resolve();
      await rest.promise;
      controller.enqueue(new TextEncoder().encode("the second half"));
      controller.close();
    },
  });
  const upload = fetch(`${url}/attachments?name=notes.txt&mimeType=text%2Fplain`, {
    method: "POST",
    headers: { "content-type": "application/octet-stream", ...bearer },
    body,
  });
  await firstChunkSent.promise;
  // Once it has answered this, it has begun with what came before.
  await fetch(`${url}/host`, { headers: bearer });
  void child.stdin.end();
  // Once it lets nobody else in, it waits for no longer than a second.
  const letsIn = () =>
    fetch(url, { headers: { connection: "close" } })
      .then(() => true)
      .catch(() => false);
  while (await letsIn());
  rest.resolve();
  const answer = await upload;
  expect(answer.status).toBe(200);
  expect(await answer.json()).toMatchObject({ name: "notes.txt", size: 31 });
  expect(await child.exited).toBe(0);
}, 20_000);

/** An agent that says in `log` that it runs, and when it is told to end does `onTerm`. */
const makeAgent = (name: string, onTerm: (log: string) => string) => {
  const executable = join(home, name);
  const log = join(home, `${name}.log`);
  writeFileSync(
    executable,
    `#!/bin/sh\ntrap '${onTerm(log)}' TERM\necho "pid $$" >> "${log}"\nwhile :; do sleep 0.05; done\n`,
    { mode: 0o755 },
  );
  const lines = () => (existsSync(log) ? readFileSync(log, "utf8").split("\n").slice(0, -1) : []);
  return {
    executable,
    lines,
    pids: () =>
      lines()
        .flatMap((line) => /^pid (\d+)$/.exec(line)?.[1] ?? [])
        .map(Number),
  };
};

/** Quits a server with `count` threads of `agent`, and gives how many of them the data has as stopped. */
const quitWithThreads = async (agent: ReturnType<typeof makeAgent>, count: number) => {
  const { child, lineWith, url } = startServer(undefined, agent.executable);
  await lineWith("HIRAMAKE_READY");
  const threadIds = await Promise.all(
    Array.from({ length: count }, async () => {
      const started = await post(`${url}/threads`, { provider: "antigravity", cwd: home }, bearer);
      return ((await started.json()) as { readonly threadId: string }).threadId;
    }),
  );
  while (agent.pids().length < count) await Bun.sleep(20);
  void child.stdin.end();
  expect(await child.exited).toBe(0);
  const db = new Database(join(home, "state/state.sqlite"), { readonly: true });
  const lastEvent = db.query<{ type: string }, [string]>(
    "SELECT type FROM events WHERE thread_id = ? ORDER BY seq DESC LIMIT 1",
  );
  const stopped = threadIds.filter((threadId) => lastEvent.get(threadId)?.type === "ThreadStopped");
  db.close();
  return stopped.length;
};

test("quitting tells all agents to end at once, and waits for each", async () => {
  // Each ends only once all have been told to.
  const agent = makeAgent(
    "patient-agent",
    (log) =>
      `echo told >> "${log}"; while [ "$(grep -c told "${log}")" -lt 3 ]; do sleep 0.05; done; echo ended >> "${log}"; exit 0`,
  );
  expect(await quitWithThreads(agent, 3)).toBe(3);
  expect(agent.lines().filter((line) => line === "ended")).toHaveLength(3);
}, 20_000);

test("quitting kills an agent that does not end", async () => {
  const agent = makeAgent("stubborn-agent", () => "");
  expect(await quitWithThreads(agent, 1)).toBe(1);
  expect(agent.pids().filter(isRunning)).toEqual([]);
}, 20_000);

test("a session is marked as the SDK's, also when hiramake was started from another app's Claude Code", async () => {
  const claude = join(home, "marked-claude");
  const log = `${claude}.log`;
  writeFileSync(claude, `#!/bin/sh\necho "$CLAUDE_CODE_ENTRYPOINT" >> "${log}"\n`, { mode: 0o755 });
  const { child, lineWith, url } = startServer(undefined, undefined, {
    HIRAMAKE_CLAUDE_BIN: claude,
    CLAUDE_CODE_ENTRYPOINT: "another-app",
  });
  await lineWith("HIRAMAKE_READY");
  await post(`${url}/threads`, { provider: "claude", cwd: home }, bearer);
  while (!existsSync(log) || readFileSync(log, "utf8") === "") await Bun.sleep(20);
  expect(readFileSync(log, "utf8").split("\n")[0]).toBe("sdk-ts");
  void child.stdin.end();
  await child.exited;
}, 20_000);

test("agents do not inherit the server's own HIRAMAKE_* configuration variables", async () => {
  const claude = join(home, "clean-env-claude");
  const log = `${claude}.log`;
  writeFileSync(
    claude,
    `#!/bin/sh
[ "$1" = --version ] && exit
printf "lang=%s port=%s home=%s root=%s bin=%s\\n" "$HIRAMAKE_LANGUAGE" "$HIRAMAKE_PORT" "$HIRAMAKE_HOME" "$HIRAMAKE_WORKTREE_ROOT" "$HIRAMAKE_CLAUDE_BIN" >> "${log}"
`,
    { mode: 0o755 },
  );
  const { child, lineWith, url } = startServer(undefined, undefined, {
    HIRAMAKE_CLAUDE_BIN: claude,
    HIRAMAKE_LANGUAGE: "ja",
  });
  await lineWith("HIRAMAKE_READY");
  await post(`${url}/threads`, { provider: "claude", cwd: home }, bearer);
  while (!existsSync(log) || !readFileSync(log, "utf8").includes("\n")) await Bun.sleep(20);
  expect(readFileSync(log, "utf8").split("\n")[0]).toBe("lang= port= home= root= bin=");
  void child.stdin.end();
  await child.exited;
}, 20_000);

test("an agent creates a worktree with hrmk, and can't do with its token what the app can", async () => {
  const repo = join(home, "agents-repo");
  initRepo(repo);
  commit(repo, "one");
  // What Bun would take in from the folder of the agent, if it was let.
  writeFileSync(join(repo, ".env"), "HRMK_URL=http://127.0.0.1:1\n");
  writeFileSync(join(repo, "bunfig.toml"), 'preload = ["./missing.ts"]\n');
  const claude = join(home, "claude-with-hrmk");
  const log = `${claude}.log`;
  writeFileSync(
    claude,
    `#!/bin/sh
[ "$1" = --version ] && exit
{
  hrmk worktree create --branch by-hrmk --title 'By hrmk'
  hrmk status --json
  curl -s -o /dev/null -w '%{http_code}\\n' -H "Authorization: Bearer $HRMK_TOKEN" "$HRMK_URL/host"
  echo done
} >> "${log}" 2>&1
`,
    { mode: 0o755 },
  );
  const { child, lineWith, url } = startServer(undefined, undefined, { HIRAMAKE_CLAUDE_BIN: claude });
  await lineWith("HIRAMAKE_READY");
  await post(`${url}/repositories`, { cwd: repo }, bearer);
  await post(`${url}/threads`, { provider: "claude", cwd: repo }, bearer);
  const output = () => (existsSync(log) ? readFileSync(log, "utf8") : "");
  while (!output().endsWith("done\n")) await Bun.sleep(20);
  expect(output()).toContain("branch: by-hrmk\nbase: main\n");
  expect(output()).toContain('"name": "agents-repo"');
  expect(output()).toEndWith("}\n401\ndone\n");
  void child.stdin.end();
  await child.exited;
}, 20_000);

test("Claude's commands run in zsh as they would in bash, with the user's own file for them after that", async () => {
  const claude = join(home, "claude-with-zsh");
  const log = `${claude}.log`;
  // As Claude Code does with the file.
  writeFileSync(
    claude,
    `#!/bin/sh
[ "$1" = --version ] && exit
/bin/zsh -fc '. "$CLAUDE_ENV_FILE"; files="a b"; printf "[%s]" $files --include=*.none "$FROM_USER"; echo' >> "${log}" 2>&1
`,
    { mode: 0o755 },
  );
  const userFile = join(home, "user's env.sh");
  writeFileSync(userFile, "export FROM_USER=yes\n");
  const { child, lineWith, url } = startServer(undefined, undefined, {
    HIRAMAKE_CLAUDE_BIN: claude,
    CLAUDE_ENV_FILE: userFile,
  });
  await lineWith("HIRAMAKE_READY");
  await post(`${url}/threads`, { provider: "claude", cwd: home }, bearer);
  while (!existsSync(log) || !readFileSync(log, "utf8").includes("\n")) await Bun.sleep(20);
  expect(readFileSync(log, "utf8").split("\n")[0]).toBe("[a][b][--include=*.none][yes]");
  void child.stdin.end();
  await child.exited;
}, 20_000);
