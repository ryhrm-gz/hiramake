import { expect, test } from "bun:test";
import { mkdtempSync, realpathSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import {
  Api,
  emptyWorkspace,
  type ProjectState,
  type ResourceProcess,
  type ThreadState,
  type WorktreeState,
} from "@hiramake/protocol";
import type { Caller } from "@hiramake/protocol/cli";
import { Effect, Layer, Schedule } from "effect";
import { HttpApiClient } from "effect/http-api";
import { findOwnProcesses } from "../src/host/processOwners";
import { openProcessTable, parseProcessArgs, processName, type ProcessTable } from "../src/host/processTable";
import { TerminalShellConfig } from "../src/host/TerminalService";
import { isRunning } from "./processes";
import { commit, initRepo } from "./repo";
import { testServer } from "./server";

const APP = 100;
const SERVER = 101;
const TERMINAL_APP = 50;

interface FakeProcess {
  readonly pid: number;
  readonly parentPid: number;
  readonly name: string;
  readonly token?: string;
  readonly cwd?: string;
  readonly responsible?: number;
}

const tableOf = (processes: ReadonlyArray<FakeProcess>): ProcessTable => {
  const at = (pid: number) => processes.find((process) => process.pid === pid);
  return {
    list: () => processes.map(({ pid, parentPid, name }) => ({ pid, parentPid, shortName: name, usage: null })),
    commandOf: ({ pid, shortName }) => ({ name: shortName, args: "", token: at(pid)?.token ?? null }),
    cwdOf: (pid) => at(pid)?.cwd ?? "/",
    responsibleFor: (pid) => at(pid)?.responsible ?? APP,
  };
};

const callers: Readonly<Record<string, Caller>> = {
  "thread-1": { _tag: "Thread", threadId: "t1" },
  "thread-gone": { _tag: "Thread", threadId: "gone" },
  terminals: { _tag: "Terminal", cwd: "/repo" },
};

// Only what the search looks at.
const workspace = {
  ...emptyWorkspace,
  projects: new Map([["p", { projectId: "p", cwd: "/repo", addedSeq: 1, removed: false } as ProjectState]]),
  worktrees: new Map([
    ["w", { worktreeId: "w", projectId: "p", path: "/repo/.worktrees/a", removed: false } as WorktreeState],
    ["old", { worktreeId: "old", projectId: "p", path: "/wt/old", removed: true } as WorktreeState],
  ]),
  threads: new Map([["t1", { threadId: "t1" } as ThreadState]]),
};

const ownersOf = (processes: ReadonlyArray<FakeProcess>) => {
  const table = tableOf(processes);
  const own = findOwnProcesses({
    table,
    samples: table.list(),
    appPid: APP,
    serverPid: SERVER,
    shells: new Map([[300, { terminalId: "terminal-1", cwd: "/repo", run: null }]]),
    callerOf: (token) => callers[token],
    workspace,
  });
  return Object.fromEntries(own.map(({ sample, owner }) => [sample.pid, owner]));
};

const app: ReadonlyArray<FakeProcess> = [
  { pid: APP, parentPid: 1, name: "hiramake" },
  { pid: SERVER, parentPid: APP, name: "hiramake-server" },
];
const helper = { _tag: "App", part: "helper" } as const;

test("a process belongs to the tab it was started in, else to the worktree it runs in, else to the app", () => {
  const owners = ownersOf([
    ...app,
    { pid: 200, parentPid: SERVER, name: "claude", token: "thread-1", cwd: "/repo" },
    // The system tells nothing of the environment of its own shell.
    { pid: 201, parentPid: 200, name: "zsh", cwd: "/repo/.worktrees/a" },
    { pid: 202, parentPid: 201, name: "node", token: "thread-1" },
    { pid: 300, parentPid: SERVER, name: "zsh", cwd: "/repo" },
    // Its token is that of all terminals of the folder.
    { pid: 301, parentPid: 300, name: "vim", token: "terminals", cwd: "/repo" },
    { pid: 400, parentPid: SERVER, name: "sh", cwd: "/repo/.worktrees/a/src" },
    { pid: 401, parentPid: 400, name: "bun", cwd: "/tmp" },
    { pid: 500, parentPid: SERVER, name: "gh", cwd: "/repository" },
    { pid: 501, parentPid: SERVER, name: "git", cwd: "/wt/old" },
    { pid: 600, parentPid: SERVER, name: "claude", token: "thread-gone", cwd: "/repo" },
  ]);
  const thread = { _tag: "Thread", threadId: "t1" } as const;
  const terminal = { _tag: "Terminal", terminalId: "terminal-1", cwd: "/repo", run: null } as const;
  expect(owners).toEqual({
    [APP]: { _tag: "App", part: "window" },
    [SERVER]: { _tag: "App", part: "server" },
    200: thread,
    201: thread,
    202: thread,
    300: terminal,
    301: terminal,
    400: { _tag: "Worktree", path: "/repo/.worktrees/a" } as const,
    401: { _tag: "Worktree", path: "/repo/.worktrees/a" } as const,
    500: helper,
    501: helper,
    600: { _tag: "Worktree", path: "/repo" } as const,
  });
});

test("what was left behind and WebKit's processes are found by the app that is responsible for them", () => {
  const left: ReadonlyArray<FakeProcess> = [
    { pid: 700, parentPid: 1, name: "com.apple.WebKit.WebContent" },
    { pid: 701, parentPid: 1, name: "com.apple.WebKit.WebContent", responsible: 999 },
    { pid: 702, parentPid: 1, name: "node", token: "thread-1" },
    { pid: 703, parentPid: 702, name: "esbuild" },
    { pid: 704, parentPid: 1, name: "node", token: "terminals", cwd: "/tmp" },
  ];
  const thread = { _tag: "Thread", threadId: "t1" } as const;
  const { [APP]: _app, [SERVER]: _server, ...owners } = ownersOf([...app, ...left]);
  expect(owners).toEqual({ 700: helper, 702: thread, 703: thread, 704: { _tag: "Worktree", path: "/repo" } as const });

  // Run by a terminal, as in development, which is then responsible for much else.
  const inTerminal = [...app, ...left, { pid: 705, parentPid: 1, name: "other" }].map((process) => ({
    responsible: TERMINAL_APP,
    ...process,
  }));
  expect(Object.keys(ownersOf(inTerminal)).map(Number)).toEqual([APP, SERVER, 702, 703, 704]);
});

test("the arguments and the environment of a process are told apart, also with empty ones", () => {
  const block = (count: number, text: string) => new Uint8Array([count, 0, 0, 0, ...new TextEncoder().encode(text)]);
  expect(parseProcessArgs(block(3, "/bin/node\0\0\0\0node\0\0--x=é\0A=1\0B=2\0\0junk\0"))).toEqual({
    args: ["node", "", "--x=é"],
    env: ["A=1", "B=2"],
  });
  expect(parseProcessArgs(block(1, "/bin/zsh\0\0-zsh\0"))).toEqual({ args: ["-zsh"], env: [] });
  expect(parseProcessArgs(new Uint8Array())).toEqual({ args: [], env: [] });

  expect(processName("/bin/zsh", ["-zsh"], "zsh")).toBe("zsh");
  expect(processName("/Users/me/.local/share/claude/versions/2.1.354", ["/Users/me/bin/claude"], "2.1.354")).toBe(
    "claude",
  );
  expect(processName("", [], "sudo")).toBe("sudo");
});

test("the table has this process, with its memory, its folder and what it was started with", () => {
  const table = openProcessTable();
  const own = () => table.list().find(({ pid }) => pid === process.pid)!;
  const before = own();
  expect(before.parentPid).toBe(process.ppid);
  expect(before.usage!.memoryBytes).toBeGreaterThan(1024 * 1024);
  // Spin until this process actually receives enough CPU time, even under heavy parallel load.
  const deadline = performance.now() + 500;
  let spent = 0;
  while (spent <= 20_000_000 && performance.now() < deadline) {
    const spin = performance.now() + 10;
    while (performance.now() < spin);
    spent = own().usage!.cpuNanos - before.usage!.cpuNanos;
  }
  expect(spent).toBeGreaterThan(20_000_000);
  expect(table.cwdOf(process.pid)).toBe(realpathSync(process.cwd()));
  expect(table.commandOf(before).name).toMatch(/^bun/);
  expect(table.responsibleFor(process.pid)).toBeGreaterThan(0);
});

test("the server tells what a terminal and what an agent left behind use", async () => {
  const dir = realpathSync(mkdtempSync(join(tmpdir(), "hiramake-resources-")));
  const repo = join(dir, "repo");
  initRepo(repo);
  commit(repo, "one");
  // One that is busy, for no longer than the test may take, and one that outlives the shell that starts it.
  const busy = `${process.execPath} -e "const end = Date.now() + 20000; while (Date.now() < end);" busy`;
  const idle = `${process.execPath} -e "setTimeout(() => {}, 20000)" left`;
  const started: Array<number> = [];
  try {
    await Effect.gen(function* () {
      const client = yield* HttpApiClient.make(Api);
      yield* client.addProject({ payload: { cwd: repo } });
      yield* client.openTerminal({ params: { terminalId: "terminal-1" }, payload: { cwd: repo } });
      /** The process started with `args`, once it is as expected. */
      const processWith = (args: string, expected: (process: ResourceProcess) => boolean) =>
        client.getResources().pipe(
          Effect.map(({ processes }) =>
            processes.find((process) => process.name.startsWith("bun") && process.args.endsWith(args)),
          ),
          Effect.flatMap((process) =>
            process !== undefined && expected(process) ? Effect.succeed(process) : Effect.fail("not yet"),
          ),
          Effect.retry({ times: 100, schedule: Schedule.spaced("100 millis") }),
          Effect.tap(({ pid }) => Effect.sync(() => started.push(pid))),
        );
      const inTerminal = yield* processWith("busy", ({ usage }) => usage !== null && usage.cpuPercent > 5);
      expect(inTerminal.owner).toEqual({ _tag: "Terminal", terminalId: "terminal-1", cwd: repo, run: null });
      expect(inTerminal.parentPid).not.toBeNull();
      const left = yield* processWith("left", ({ parentPid }) => parentPid === null);
      expect(left.owner).toEqual({ _tag: "Worktree", path: repo });
      expect(left.usage!.memoryBytes).toBeGreaterThan(1024 * 1024);
    }).pipe(
      Effect.provide(
        testServer().pipe(
          Layer.provide(Layer.succeed(TerminalShellConfig, ["/bin/sh", "-c", `(${idle} &); ${busy} & wait`])),
        ),
      ),
      Effect.runPromise,
    );
  } finally {
    for (const pid of started.filter(isRunning)) process.kill(pid);
    rmSync(dir, { recursive: true, force: true });
  }
}, 20_000);
