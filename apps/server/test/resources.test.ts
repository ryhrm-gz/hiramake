import { expect, test } from "bun:test";
import { mkdtempSync, realpathSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import {
  Api,
  emptyWorkspace,
  type RepositoryState,
  type ResourceOwner,
  type ResourceProcess,
  type ThreadState,
  type WorktreeState,
} from "@hiramake/protocol";
import type { Caller } from "@hiramake/protocol/cli";
import { Effect, Layer, Schedule } from "effect";
import { HttpApiClient } from "effect/http-api";
import { findOwnProcesses } from "../src/host/processOwners";
import { openProcessTable, parseProcessArgs, processName, type ProcessTable } from "../src/host/processTable";
import { targetedProcesses } from "../src/host/ResourceMonitor";
import { resourceNames } from "../src/host/resourceNames";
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
  repositories: new Map([["p", { repositoryId: "p", cwd: "/repo", addedSeq: 1, removed: false } as RepositoryState]]),
  worktrees: new Map([
    ["w", { worktreeId: "w", repositoryId: "p", path: "/repo/.worktrees/a", removed: false } as WorktreeState],
    ["old", { worktreeId: "old", repositoryId: "p", path: "/wt/old", removed: true } as WorktreeState],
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

test("what is ended is the tab or the process with all it has started, never the app or another with its pid", () => {
  const process = (pid: number, parentPid: number, owner: ResourceOwner) => ({
    sample: { pid, parentPid, shortName: "", usage: { cpuNanos: 0, memoryBytes: 0, startedAt: BigInt(pid) } },
    command: { name: "", args: "", token: null },
    owner,
  });
  const thread = { _tag: "Thread", threadId: "t1" } as const;
  const worktree = { _tag: "Worktree", path: "/repo" } as const;
  const own = [
    process(APP, 1, { _tag: "App", part: "window" }),
    process(SERVER, APP, { _tag: "App", part: "server" }),
    process(200, SERVER, thread),
    process(201, 200, thread),
    process(202, 1, thread),
    process(300, SERVER, { _tag: "Terminal", terminalId: "terminal-1", cwd: "/repo", run: null }),
    process(400, 1, worktree),
    process(401, 400, worktree),
  ];
  const pids = (target: Parameters<typeof targetedProcesses>[1]) =>
    targetedProcesses(own, target).map(({ pid }) => pid);
  expect(pids(thread)).toEqual([200, 201, 202]);
  expect(pids({ _tag: "Terminal", terminalId: "terminal-1" })).toEqual([300]);
  expect(pids({ _tag: "Processes", processes: [{ pid: 400, startedAt: "400" }] })).toEqual([400, 401]);
  expect(pids({ _tag: "Processes", processes: [{ pid: 400, startedAt: "399" }] })).toEqual([]);
  expect(pids({ _tag: "Processes", processes: [{ pid: SERVER, startedAt: `${SERVER}` }] })).toEqual([]);
});

test("the worktrees go by the names of the sidebar, and only threads with processes are told", () => {
  const thread = (threadId: string, createdSeq: number, more: Partial<ThreadState> = {}) =>
    [
      threadId,
      {
        ...{ threadId, title: null, provider: "claude", repositoryId: "p", worktreeId: null },
        ...{ status: "idle", stopped: false, createdSeq },
        ...more,
      } as ThreadState,
    ] as const;
  const worktree = (worktreeId: string, createdSeq: number, more: Partial<WorktreeState>) =>
    [
      worktreeId,
      {
        ...{ worktreeId, repositoryId: "p", path: `/wt/${worktreeId}`, branch: "b", title: null },
        ...{ removed: false, createdSeq },
        ...more,
      } as WorktreeState,
    ] as const;
  const named = {
    ...emptyWorkspace,
    repositories: new Map([
      [
        "p",
        {
          repositoryId: "p",
          cwd: "/code/app",
          name: null,
          branch: null,
          addedSeq: 1,
          removed: false,
        } as RepositoryState,
      ],
    ]),
    worktrees: new Map([
      worktree("new", 2, { branch: "new" }),
      worktree("titled", 3, { title: "検索を直す" }),
      worktree("old", 4, { removed: true }),
    ]),
    threads: new Map([
      thread("t1", 1, { title: "一つ目", worktreeId: "titled", status: "running" }),
      thread("t2", 2, { worktreeId: "old", stopped: true }),
      thread("t3", 3),
    ]),
  };
  const processOf = (threadId: string) => ({ owner: { _tag: "Thread", threadId } }) as ResourceProcess;
  expect(resourceNames(named, [processOf("t1"), processOf("t2"), processOf("t1")])).toEqual({
    worktrees: [
      { path: "/code/app", label: "app", repository: "app" },
      { path: "/wt/titled", label: "検索を直す", repository: "app" },
      { path: "/wt/new", label: "New Worktree", repository: "app" },
    ],
    threads: [
      { threadId: "t2", title: "New Thread", provider: "claude", path: null, status: "stopped" },
      { threadId: "t1", title: "一つ目", provider: "claude", path: "/wt/titled", status: "running" },
    ],
  });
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

test("the server tells what a terminal and what an agent left behind use, and ends them", async () => {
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
      yield* client.addRepository({ payload: { cwd: repo } });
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

      const { pid, startedAt } = left;
      // Not one that only has the same pid.
      const stop = (startedAt: string) =>
        client.stopResources({ payload: { _tag: "Processes", processes: [{ pid, startedAt }] } });
      yield* stop("1");
      expect(isRunning(pid)).toBe(true);
      yield* stop(startedAt!);
      expect(isRunning(pid)).toBe(false);
      expect(isRunning(inTerminal.pid)).toBe(true);
      yield* client.stopResources({ payload: { _tag: "Terminal", terminalId: "terminal-1" } });
      expect(isRunning(inTerminal.pid)).toBe(false);
      const { processes } = yield* client.getResources();
      expect(processes.filter(({ owner }) => owner._tag !== "App")).toEqual([]);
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
