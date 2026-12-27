import { expect, test } from "bun:test";
import { existsSync, mkdtempSync, readFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { Effect, Layer, Option, Schema } from "effect";
import { HttpClient, HttpClientRequest, HttpServer } from "effect/http";
import { HttpApiClient } from "effect/http-api";
import { Api, signPath, TerminalClientMessage, TerminalServerMessage } from "@hiramake/protocol";
import * as RequestGuard from "../src/http/RequestGuard";
import { TerminalLimits, TerminalService, TerminalShellConfig } from "../src/host/TerminalService";
import { isRunning } from "./processes";
import { commit, initRepo } from "./repo";
import { testServer } from "./server";

const encodeClientMsg = Schema.encodeSync(Schema.fromJsonString(TerminalClientMessage));
const decodeServerMsg = Schema.decodeUnknownOption(Schema.fromJsonString(TerminalServerMessage));

const makeTempGitRepo = (baseDir: string): string => {
  const dir = join(baseDir, "repo");
  initRepo(dir);
  commit(dir, "initial");
  return dir;
};

const makeTestLive = (
  worktreeRoot: string,
  options: {
    readonly guard?: RequestGuard.RequestGuardOptions;
    readonly maxScrollbackBytes?: number;
    readonly maxUnreadBytes?: number;
    readonly shell?: ReadonlyArray<string>;
  } = {},
) =>
  testServer({ worktreeRoot }, options.guard && RequestGuard.layer(options.guard)).pipe(
    Layer.provide(Layer.succeed(TerminalShellConfig, options.shell ?? ["/bin/sh"])),
    Layer.provide(
      Layer.succeed(TerminalLimits, {
        maxTotal: 32,
        maxPerWorktree: 8,
        maxScrollbackBytes: options.maxScrollbackBytes ?? 1024 * 1024,
        maxUnreadBytes: options.maxUnreadBytes ?? 1024 * 1024,
      }),
    ),
  );

interface WsHarness {
  readonly outputText: () => string;
  readonly waitForOutput: (needle: string | RegExp, timeoutMs?: number) => Promise<string>;
  readonly waitForServerMsg: (
    pred: (m: typeof TerminalServerMessage.Type) => boolean,
    timeoutMs?: number,
  ) => Promise<typeof TerminalServerMessage.Type>;
  readonly waitForClose: (timeoutMs?: number) => Promise<{ code: number; reason: string }>;
  readonly sendInput: (data: string) => void;
  readonly sendResize: (cols: number, rows: number) => void;
  /** Says that it is done with the output it got, once or from now on. */
  readonly read: () => void;
  readonly keepReading: () => void;
  readonly close: () => void;
}

const connectTerminalWs = (wsUrl: string, headers?: Record<string, string>): Promise<WsHarness> =>
  new Promise((resolve, reject) => {
    const decoder = new TextDecoder();
    let output = "";
    let unread = 0;
    let reading = false;
    const messages: Array<typeof TerminalServerMessage.Type> = [];
    let closedInfo: { code: number; reason: string } | null = null;
    const waiters: Array<() => void> = [];
    const wakeAll = () => {
      for (const fn of waiters.splice(0, waiters.length)) fn();
    };

    const ws = headers ? new WebSocket(wsUrl, { headers } as unknown as string[]) : new WebSocket(wsUrl);
    ws.binaryType = "arraybuffer";

    let opened = false;
    ws.onopen = () => {
      opened = true;
      resolve(harness);
    };
    ws.onerror = (err) => {
      if (!opened) reject(err);
      wakeAll();
    };
    ws.onmessage = (ev) => {
      if (ev.data instanceof ArrayBuffer) {
        output += decoder.decode(new Uint8Array(ev.data), { stream: true });
        unread += ev.data.byteLength;
        if (reading) harness.read();
      } else if (typeof ev.data === "string") {
        const parsed = decodeServerMsg(ev.data);
        if (Option.isSome(parsed)) {
          messages.push(parsed.value);
        }
      }
      wakeAll();
    };
    ws.onclose = (ev) => {
      closedInfo = { code: ev.code, reason: ev.reason };
      wakeAll();
    };

    const waitUntil = <T>(check: () => T | undefined, desc: string, timeoutMs = 10_000): Promise<T> =>
      new Promise<T>((res, rej) => {
        const initial = check();
        if (initial !== undefined) return res(initial);
        const timer = setTimeout(() => {
          const idx = waiters.indexOf(onUpdate);
          if (idx >= 0) waiters.splice(idx, 1);
          rej(new Error(`Timed out waiting for ${desc}. Output so far:\n${output}`));
        }, timeoutMs);
        const onUpdate = () => {
          const val = check();
          if (val !== undefined) {
            clearTimeout(timer);
            res(val);
          } else {
            waiters.push(onUpdate);
          }
        };
        waiters.push(onUpdate);
      });

    const harness: WsHarness = {
      outputText: () => output,
      waitForOutput: (needle, timeoutMs) =>
        waitUntil(
          () => {
            const ok = typeof needle === "string" ? output.includes(needle) : needle.test(output);
            return ok ? output : undefined;
          },
          String(needle),
          timeoutMs,
        ),
      waitForServerMsg: (pred, timeoutMs) => waitUntil(() => messages.find(pred), "server message", timeoutMs),
      waitForClose: (timeoutMs) => waitUntil(() => closedInfo ?? undefined, "websocket close", timeoutMs),
      sendInput: (data) => ws.send(encodeClientMsg({ _tag: "Input", data })),
      sendResize: (cols, rows) => ws.send(encodeClientMsg({ _tag: "Resize", cols, rows })),
      read: () => {
        ws.send(encodeClientMsg({ _tag: "Read", bytes: unread }));
        unread = 0;
      },
      keepReading: () => {
        reading = true;
        harness.read();
      },
      close: () => ws.close(),
    };
  });

test("HTTP terminal lifecycle validates targets, lists by cwd, and deletes terminals", async () => {
  const baseDir = mkdtempSync(join(tmpdir(), "hiramake-term-http-"));
  try {
    const repo = makeTempGitRepo(baseDir);
    const worktreeRoot = join(baseDir, "worktrees");

    await Effect.gen(function* () {
      const client = yield* HttpApiClient.make(Api);

      const missingErr = yield* Effect.flip(
        client.openTerminal({ params: { terminalId: "terminal-1" }, payload: { cwd: repo } }),
      );
      expect(missingErr._tag).toBe("WorktreeNotFound");

      const delMissing = yield* Effect.flip(client.closeTerminal({ params: { terminalId: "nope" } }));
      expect(delMissing._tag).toBe("TerminalNotFound");

      yield* client.addProject({ payload: { cwd: repo } });
      const wt = yield* client.createWorktree({ payload: { projectCwd: repo } });

      const t1 = yield* client.openTerminal({
        params: { terminalId: "terminal-1" },
        payload: { cwd: repo },
      });
      const t2 = yield* client.openTerminal({ params: { terminalId: "terminal-2" }, payload: { cwd: wt.path } });

      expect(t1).toEqual({ terminalId: "terminal-1", cwd: repo, status: "running" });

      const all = yield* client.listTerminals({ query: {} });
      expect(all.terminals.map((t) => t.terminalId)).toEqual([t1.terminalId, t2.terminalId]);

      const onlyWt = yield* client.listTerminals({ query: { cwd: wt.path } });
      expect(onlyWt.terminals.map((t) => t.terminalId)).toEqual([t2.terminalId]);

      // Opened again, it is the same one; in another folder, another takes its place
      const reopen = (cwd: string) => client.openTerminal({ params: { terminalId: "terminal-1" }, payload: { cwd } });
      expect(yield* reopen(repo)).toEqual(t1);
      expect((yield* reopen(wt.path)).cwd).toBe(wt.path);
      expect((yield* client.listTerminals({ query: { cwd: repo } })).terminals).toEqual([]);
      yield* reopen(repo);

      yield* client.closeTerminal({ params: { terminalId: t1.terminalId } });
      const afterClose = yield* client.listTerminals({ query: { cwd: repo } });
      expect(afterClose.terminals).toEqual([]);
    }).pipe(Effect.provide(makeTestLive(worktreeRoot)), Effect.runPromise);
  } finally {
    rmSync(baseDir, { recursive: true, force: true });
  }
});

test("WebSocket streams PTY I/O, handles Resize, replays scrollback, and reports Exited", async () => {
  const baseDir = mkdtempSync(join(tmpdir(), "hiramake-term-ws-"));
  try {
    const repo = makeTempGitRepo(baseDir);
    const worktreeRoot = join(baseDir, "worktrees");

    await Effect.gen(function* () {
      const client = yield* HttpApiClient.make(Api);
      const base = yield* HttpServer.addressFormattedWith(Effect.succeed);
      const wsBase = base.replace(/^http/, "ws");

      yield* client.addProject({ payload: { cwd: repo } });
      const term = yield* client.openTerminal({ params: { terminalId: "terminal-1" }, payload: { cwd: repo } });

      const conn1 = yield* Effect.promise(() => connectTerminalWs(`${wsBase}/terminals/${term.terminalId}/ws`));
      const ready = yield* Effect.promise(() => conn1.waitForServerMsg((m) => m._tag === "Ready"));
      expect(ready).toMatchObject({ status: "running" });

      conn1.sendInput("echo HELLO_PTY\n");
      yield* Effect.promise(() => conn1.waitForOutput("HELLO_PTY"));

      // `hrmk` finds the server from there.
      conn1.sendInput('echo "$PATH, $HRMK_URL, ${#HRMK_TOKEN}"\n');
      yield* Effect.promise(() => conn1.waitForOutput(", http://127.0.0.1, 64"));
      yield* Effect.promise(() => conn1.waitForOutput("/hrmk-bin:"));

      conn1.sendResize(111, 33);
      conn1.sendInput("stty size\n");
      yield* Effect.promise(() => conn1.waitForOutput("33 111"));

      // Closing WS #1 keeps the shell alive and preserves scrollback
      conn1.close();
      yield* Effect.promise(() => conn1.waitForClose());

      const listed = yield* client.listTerminals({ query: { cwd: repo } });
      expect(listed.terminals).toHaveLength(1);
      expect(listed.terminals[0]?.status).toBe("running");

      const conn2 = yield* Effect.promise(() => connectTerminalWs(`${wsBase}/terminals/${term.terminalId}/ws`));
      yield* Effect.promise(() => conn2.waitForServerMsg((m) => m._tag === "Ready"));
      yield* Effect.promise(() => conn2.waitForOutput("HELLO_PTY"));

      conn2.sendInput("exit\n");
      yield* Effect.promise(() => conn2.waitForServerMsg((m) => m._tag === "Exited"));

      const afterExit = yield* client.listTerminals({ query: { cwd: repo } });
      expect(afterExit.terminals[0]?.status).toBe("exited");

      // A shell that has ended is started anew
      const again = yield* client.openTerminal({ params: { terminalId: term.terminalId }, payload: { cwd: repo } });
      expect(again.status).toBe("running");
      expect((yield* client.listTerminals({ query: { cwd: repo } })).terminals).toEqual([again]);

      conn2.close();
      yield* Effect.promise(() => conn2.waitForClose());
    }).pipe(Effect.provide(makeTestLive(worktreeRoot)), Effect.runPromise);
  } finally {
    rmSync(baseDir, { recursive: true, force: true });
  }
}, 15_000);

/** The numbers in the output, each on a line. */
const numbersIn = (output: string) => [...output.matchAll(/^(\d+)\r$/gm)].map((match) => Number(match[1]));
const KB = 1024;

for (const [name, maxUnreadBytes, maxScrollbackBytes] of [
  ["more than it may have to read", 128 * KB, 1024 * KB],
  ["less than it may have to read", 512 * KB, 128 * KB],
] as const) {
  test(`a page that does not read is left behind, and goes on with the end; what is kept is ${name}`, async () => {
    const baseDir = mkdtempSync(join(tmpdir(), "hiramake-term-slow-"));
    try {
      const repo = makeTempGitRepo(baseDir);
      const live = makeTestLive(join(baseDir, "worktrees"), { maxUnreadBytes, maxScrollbackBytes });

      await Effect.gen(function* () {
        const client = yield* HttpApiClient.make(Api);
        const base = yield* HttpServer.addressFormattedWith(Effect.succeed);
        yield* client.addProject({ payload: { cwd: repo } });
        const term = yield* client.openTerminal({ params: { terminalId: "terminal-1" }, payload: { cwd: repo } });
        const connect = Effect.promise(() =>
          connectTerminalWs(`${base.replace(/^http/, "ws")}/terminals/${term.terminalId}/ws`),
        );
        const slow = yield* connect;
        const fast = yield* connect;
        fast.keepReading();

        // One that reads gets all of it, whatever the other does
        const last = 300_000;
        const numbers = join(baseDir, "numbers");
        yield* Effect.promise(() => Bun.write(numbers, Array.from({ length: last }, (_, i) => `${i + 1}\n`).join("")));
        fast.sendInput(`stty -echo; cat ${numbers}; echo FIRST_\\END\n`);
        yield* Effect.promise(() => fast.waitForOutput("FIRST_END", 20_000));
        expect(numbersIn(fast.outputText())).toEqual(Array.from({ length: last }, (_, index) => index + 1));

        const left = slow.outputText();
        expect(left.length).toBeGreaterThan(maxUnreadBytes);
        expect(left.length).toBeLessThan(maxUnreadBytes + 128 * KB);

        // The end comes once it has read what it got, though that is more than it may be sent otherwise
        slow.read();
        yield* Effect.promise(() => slow.waitForOutput("FIRST_END"));
        const end = numbersIn(slow.outputText().slice(left.length));
        expect(end.length).toBeGreaterThan(10_000);
        expect(end).toEqual(Array.from(end, (_, index) => last - end.length + 1 + index));

        // Then what comes next, time after time
        slow.keepReading();
        for (const marker of ["SECOND", "THIRD"]) {
          fast.sendInput(`cat ${numbers}; echo ${marker}_\\END\n`);
          yield* Effect.promise(() => slow.waitForOutput(`${marker}_END`, 20_000));
        }

        // A shell that ends is heard of while behind, too
        const reader = yield* connect;
        reader.sendInput(`cat ${numbers}; echo LAST_\\END; exit\n`);
        yield* Effect.promise(() => reader.waitForServerMsg((m) => m._tag === "Exited", 20_000));
        reader.read();
        yield* Effect.promise(() => reader.waitForOutput("LAST_END"));
      }).pipe(Effect.provide(live), Effect.runPromise);
    } finally {
      rmSync(baseDir, { recursive: true, force: true });
    }
  }, 60_000);
}

test("a terminal's WebSocket opens with a signed path, and not without one or from another site", async () => {
  const baseDir = mkdtempSync(join(tmpdir(), "hiramake-term-guard-"));
  try {
    const repo = makeTempGitRepo(baseDir);
    const guard = { token: "the-token", webOrigin: "http://localhost:3000", hostname: "127.0.0.1" };

    await Effect.gen(function* () {
      const client = yield* HttpApiClient.make(Api, {
        transformClient: HttpClient.mapRequest(HttpClientRequest.bearerToken(guard.token)),
      });
      const base = yield* HttpServer.addressFormattedWith(Effect.succeed);

      yield* client.addProject({ payload: { cwd: repo } });
      const term = yield* client.openTerminal({ params: { terminalId: "terminal-1" }, payload: { cwd: repo } });
      const path = `/terminals/${term.terminalId}/ws`;
      const signed = yield* signPath(guard.token, path, "30 seconds");

      const upgrade = (url: string, origin: string) =>
        Effect.promise(() =>
          fetch(`${base}${url}`, { headers: { Origin: origin, Upgrade: "websocket", Connection: "Upgrade" } }),
        ).pipe(Effect.map((res) => res.status));
      expect(yield* upgrade(path, guard.webOrigin)).toBe(401);
      expect(yield* upgrade(signed, "https://evil.example")).toBe(403);

      const conn = yield* Effect.promise(() =>
        connectTerminalWs(`${base.replace(/^http/, "ws")}${signed}`, { Origin: guard.webOrigin }),
      );
      yield* Effect.promise(() => conn.waitForServerMsg((m) => m._tag === "Ready"));
      conn.close();
      yield* Effect.promise(() => conn.waitForClose());
    }).pipe(Effect.provide(makeTestLive(join(baseDir, "worktrees"), { guard })), Effect.runPromise);
  } finally {
    rmSync(baseDir, { recursive: true, force: true });
  }
});

test("removeWorktree kills active terminals and deletes the worktree folder", async () => {
  const baseDir = mkdtempSync(join(tmpdir(), "hiramake-term-wt-"));
  try {
    const repo = makeTempGitRepo(baseDir);
    const worktreeRoot = join(baseDir, "worktrees");

    await Effect.gen(function* () {
      const client = yield* HttpApiClient.make(Api);
      const base = yield* HttpServer.addressFormattedWith(Effect.succeed);
      const wsBase = base.replace(/^http/, "ws");

      yield* client.addProject({ payload: { cwd: repo } });
      const wt = yield* client.createWorktree({ payload: { projectCwd: repo } });
      const term = yield* client.openTerminal({ params: { terminalId: "terminal-1" }, payload: { cwd: wt.path } });

      const conn = yield* Effect.promise(() => connectTerminalWs(`${wsBase}/terminals/${term.terminalId}/ws`));
      yield* Effect.promise(() => conn.waitForServerMsg((m) => m._tag === "Ready"));

      yield* client.removeWorktree({ query: { path: wt.path } });
      const closed = yield* Effect.promise(() => conn.waitForClose());
      expect(closed.code).toBe(1000);

      expect(existsSync(wt.path)).toBe(false);
      const remaining = yield* client.listTerminals({ query: { cwd: wt.path } });
      expect(remaining.terminals).toEqual([]);
    }).pipe(Effect.provide(makeTestLive(worktreeRoot)), Effect.runPromise);
  } finally {
    rmSync(baseDir, { recursive: true, force: true });
  }
}, 15_000);

test("server shutdown closes open terminal WebSockets promptly without hanging", async () => {
  const baseDir = mkdtempSync(join(tmpdir(), "hiramake-term-shutdown-"));
  try {
    const repo = makeTempGitRepo(baseDir);
    const worktreeRoot = join(baseDir, "worktrees");
    const live = makeTestLive(worktreeRoot);

    let conn!: WsHarness;
    let closing = 0;
    await Effect.scoped(
      Effect.gen(function* () {
        const ctx = yield* Layer.build(live);
        yield* Effect.gen(function* () {
          const client = yield* HttpApiClient.make(Api);
          const base = yield* HttpServer.addressFormattedWith(Effect.succeed);
          yield* client.addProject({ payload: { cwd: repo } });
          const { terminalId } = yield* client.openTerminal({
            params: { terminalId: "terminal-1" },
            payload: { cwd: repo },
          });
          conn = yield* Effect.promise(() =>
            connectTerminalWs(`${base.replace(/^http/, "ws")}/terminals/${terminalId}/ws`),
          );
          yield* Effect.promise(() => conn.waitForServerMsg((m) => m._tag === "Ready"));
        }).pipe(Effect.provide(ctx));
        // Deliberately leave WS open when scope closes!
        closing = performance.now();
      }),
    ).pipe(Effect.runPromise);

    expect(performance.now() - closing).toBeLessThan(2_000);
    const closed = await conn.waitForClose();
    expect(closed.code).toBe(1001);
  } finally {
    rmSync(baseDir, { recursive: true, force: true });
  }
}, 15_000);

test("server shutdown ends all terminals at once, also those that ignore being hung up", async () => {
  const baseDir = mkdtempSync(join(tmpdir(), "hiramake-term-ignore-"));
  try {
    const repo = makeTempGitRepo(baseDir);
    const pidFile = join(baseDir, "pids");
    const live = makeTestLive(join(baseDir, "worktrees"), {
      shell: ["/bin/sh", "-c", `trap '' HUP; echo $$ >> '${pidFile}'; while :; do sleep 0.1; done`],
    });
    const pids = () => (existsSync(pidFile) ? readFileSync(pidFile, "utf8").split("\n").slice(0, -1).map(Number) : []);
    let closing = 0;
    await Effect.scoped(
      Effect.gen(function* () {
        const ctx = yield* Layer.build(live);
        yield* Effect.gen(function* () {
          const client = yield* HttpApiClient.make(Api);
          yield* client.addProject({ payload: { cwd: repo } });
          const terminals = yield* TerminalService;
          for (let i = 0; i < 8; i++) yield* terminals.open({ terminalId: `terminal-${i}`, cwd: repo });
        }).pipe(Effect.provide(ctx));
        yield* Effect.promise(async () => {
          while (pids().length < 8) await Bun.sleep(20);
        });
        closing = performance.now();
      }),
    ).pipe(Effect.runPromise);
    // Each is given 300 ms.
    expect(performance.now() - closing).toBeLessThan(2_000);
    expect(pids().filter(isRunning)).toEqual([]);
  } finally {
    rmSync(baseDir, { recursive: true, force: true });
  }
}, 20_000);
