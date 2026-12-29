import { afterAll, expect, test } from "bun:test";
import { existsSync, mkdtempSync, readFileSync, rmSync, statSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { basename, join } from "node:path";
import { Effect, Fiber, Layer, Stream } from "effect";
import { HttpApiClient } from "effect/http-api";
import { Api, defaultRepositoryCommands, worktreeAt, type WorktreeSetupState } from "@hiramake/protocol";
import { WorktreeShell } from "../src/repositories/worktreeCommand";
import { WorktreeTeardownLimit } from "../src/repositories/WorktreeService";
import { EventStore } from "../src/store/EventStore";
import { git, initRepo } from "./repo";
import { testServer } from "./server";

const dir = mkdtempSync(join(tmpdir(), "hiramake-worktree-setup-"));
afterAll(() => rmSync(dir, { recursive: true, force: true }));

let repoIndex = 0;
const makeRepo = () => {
  const repo = join(dir, `repo-${++repoIndex}`);
  initRepo(repo);
  writeFileSync(join(repo, "README.md"), "hello\n");
  writeFileSync(join(repo, ".gitignore"), ".env.local\nsetup-ran.txt\n");
  git(repo, "add", "README.md", ".gitignore");
  git(repo, "commit", "-q", "-m", "init");
  return repo;
};

const makeLive = (db: string, worktreeRoot: string) =>
  testServer({ db, worktreeRoot }).pipe(Layer.provide(Layer.succeed(WorktreeShell, ["/bin/sh", "-c"])));

/**
 * The worktree's setup once `until` holds for it. It looks at the setup as it is now and after every event from there
 * on, so it also finds one that got there before the wait began.
 */
const waitForSetup = Effect.fnUntraced(function* (worktreeId: string, until: (setup: WorktreeSetupState) => boolean) {
  const store = yield* EventStore;
  return yield* store.stream.pipe(
    Stream.mapEffect(() => store.workspace),
    Stream.map(({ worktrees }) => worktrees.get(worktreeId)?.setup ?? null),
    Stream.filter((setup) => setup !== null),
    Stream.filter(until),
    Stream.runHead,
    Effect.flatMap(Effect.fromOption),
  );
});

const isOver = (setup: WorktreeSetupState) => setup.status !== "running";

test("updateRepositoryCommands takes a blank command as none, and persists across repository re-add and restart", async () => {
  const dbPath = join(dir, "persist.sqlite");
  const worktreeRoot = join(dir, "wt-persist");
  const repo = makeRepo();
  const commands = {
    setup: "echo ready",
    runs: [{ runId: "dev", name: "Dev", command: " bun dev\n" }],
    teardown: "echo bye",
  };

  await Effect.gen(function* () {
    const client = yield* HttpApiClient.make(Api);
    yield* client.addRepository({ payload: { cwd: repo } });

    const blank = yield* client.updateRepositoryCommands({
      payload: {
        cwd: repo,
        commands: { setup: " \n ", runs: [{ runId: "dev", name: "Dev", command: "\t" }], teardown: "" },
      },
    });
    // The run command is still there, to be typed in
    expect(blank.commands).toEqual({
      ...defaultRepositoryCommands,
      runs: [{ runId: "dev", name: "Dev", command: "" }],
    });

    expect(yield* client.updateRepositoryCommands({ payload: { cwd: repo, commands } })).toEqual({ commands });

    // Remove and re-add the repository: its commands are preserved
    yield* client.removeRepository({ query: { cwd: repo } });
    yield* client.addRepository({ payload: { cwd: repo } });
    const store = yield* EventStore;
    const repository = [...(yield* store.workspace).repositories.values()].find((p) => p.cwd === repo)!;
    expect(repository.commands).toEqual(commands);
  }).pipe(Effect.scoped, Effect.provide(makeLive(dbPath, worktreeRoot)), Effect.runPromise);

  // Reopen the database: the commands are still there
  await Effect.gen(function* () {
    const store = yield* EventStore;
    const repository = [...(yield* store.workspace).repositories.values()].find((p) => p.cwd === repo)!;
    expect(repository.commands).toEqual(commands);
  }).pipe(Effect.scoped, Effect.provide(makeLive(dbPath, worktreeRoot)), Effect.runPromise);
});

test("createWorktree automatically runs the setup command in the worktree, with env vars to copy files from the repository", async () => {
  const worktreeRoot = join(dir, "wt-auto");
  const repo = makeRepo();
  writeFileSync(join(repo, ".env.local"), "API_KEY=secret\n");

  await Effect.gen(function* () {
    const client = yield* HttpApiClient.make(Api);
    const store = yield* EventStore;
    yield* client.addRepository({ payload: { cwd: repo } });
    yield* client.updateRepositoryCommands({
      payload: {
        cwd: repo,
        commands: {
          ...defaultRepositoryCommands,
          setup: [
            'cp "$HIRAMAKE_REPO_DIR/.env.local" .',
            'printf "%s|%s|%s" "$HIRAMAKE_REPO_DIR" "$HIRAMAKE_WORKTREE_DIR" "$HIRAMAKE_WORKTREE_BRANCH" > setup-ran.txt',
            "echo setup-done",
          ].join("\n"),
        },
      },
    });

    const created = yield* client.createWorktree({ payload: { repositoryCwd: repo } });
    const wt = worktreeAt(yield* store.workspace, created.path)!;
    const setup = yield* waitForSetup(wt.worktreeId, isOver);

    expect(setup.status).toBe("completed");
    expect(setup.error).toBeNull();
    expect(setup.output).toContain("setup-done");

    expect(readFileSync(join(created.path, ".env.local"), "utf8")).toBe("API_KEY=secret\n");
    expect(readFileSync(join(created.path, "setup-ran.txt"), "utf8")).toBe(`${repo}|${created.path}|${created.branch}`);
  }).pipe(Effect.scoped, Effect.provide(makeLive(":memory:", worktreeRoot)), Effect.runPromise);
});

test("setup records command failure, and can be rerun manually", async () => {
  const worktreeRoot = join(dir, "wt-fail");
  const repo = makeRepo();

  await Effect.gen(function* () {
    const client = yield* HttpApiClient.make(Api);
    const store = yield* EventStore;
    yield* client.addRepository({ payload: { cwd: repo } });

    // A failing command records exit code and stderr, then succeeds on manual rerun after fixing setup
    yield* client.updateRepositoryCommands({
      payload: {
        cwd: repo,
        commands: { ...defaultRepositoryCommands, setup: "echo boom >&2; exit 2" },
      },
    });
    const created = yield* client.createWorktree({ payload: { repositoryCwd: repo } });
    const wt = worktreeAt(yield* store.workspace, created.path)!;
    const failedCmd = yield* waitForSetup(wt.worktreeId, isOver);
    expect(failedCmd.status).toBe("failed");
    expect(failedCmd.error).toContain("exit code 2");
    expect(failedCmd.output).toContain("boom");

    const setup = "echo fixed > setup-ran.txt && echo ok";
    yield* client.updateRepositoryCommands({
      payload: { cwd: repo, commands: { ...defaultRepositoryCommands, setup } },
    });
    yield* client.runWorktreeSetup({ payload: { path: created.path } });
    // Until the rerun is over, and not the run that failed
    const fixed = yield* waitForSetup(wt.worktreeId, (state) => isOver(state) && state.command === setup);
    expect(fixed.status).toBe("completed");
    expect(fixed.error).toBeNull();
    expect(fixed.output).toContain("ok");
    expect(readFileSync(join(created.path, "setup-ran.txt"), "utf8").trim()).toBe("fixed");
  }).pipe(Effect.scoped, Effect.provide(makeLive(":memory:", worktreeRoot)), Effect.runPromise);
});

test("server restart marks stale running setup as failed", async () => {
  const dbPath = join(dir, "recover.sqlite");
  const worktreeRoot = join(dir, "wt-recover");
  const repo = makeRepo();

  await Effect.gen(function* () {
    const client = yield* HttpApiClient.make(Api);
    const store = yield* EventStore;
    yield* client.addRepository({ payload: { cwd: repo } });
    const { path } = yield* client.createWorktree({ payload: { repositoryCwd: repo } });
    const { worktreeId } = worktreeAt(yield* store.workspace, path)!;
    yield* store.append({ _tag: "WorktreeSetupStarted", worktreeId, command: "bun install" });
    expect((yield* store.workspace).worktrees.get(worktreeId)!.setup?.status).toBe("running");
  }).pipe(Effect.scoped, Effect.provide(makeLive(dbPath, worktreeRoot)), Effect.runPromise);

  await Effect.gen(function* () {
    const store = yield* EventStore;
    const active = [...(yield* store.workspace).worktrees.values()].filter((w) => !w.removed);
    expect(active).toHaveLength(1);
    expect(active[0]!.setup?.status).toBe("failed");
    expect(active[0]!.setup?.error).toContain("restart");
  }).pipe(Effect.scoped, Effect.provide(makeLive(dbPath, worktreeRoot)), Effect.runPromise);
});

/** A repository whose worktrees are set up with `setup`, and a new one of them, whose setup has started. */
const startSetup = Effect.fnUntraced(function* (setup: string) {
  const repo = makeRepo();
  const client = yield* HttpApiClient.make(Api);
  yield* client.addRepository({ payload: { cwd: repo } });
  yield* client.updateRepositoryCommands({ payload: { cwd: repo, commands: { ...defaultRepositoryCommands, setup } } });
  const { path } = yield* client.createWorktree({ payload: { repositoryCwd: repo } });
  const { worktreeId } = worktreeAt(yield* (yield* EventStore).workspace, path)!;
  return { client, repo, path, worktreeId };
});

/** A command that writes to `file` for as long as it runs, as a child of the shell. */
const ticking = (file: string) => `/bin/sh -c 'while :; do echo tick >> "${file}"; sleep 0.05; done'; echo after`;

const sizeOf = (file: string) => (existsSync(file) ? statSync(file).size : 0);

const waitUntilTicking = (file: string) =>
  Effect.gen(function* () {
    while (sizeOf(file) === 0) yield* Effect.sleep("10 millis");
  }).pipe(Effect.timeout("10 seconds"));

test("removing a worktree stops all that its setup has started", async () => {
  const ticks = join(dir, "ticks-removed.txt");
  await Effect.gen(function* () {
    const { client, path } = yield* startSetup(ticking(ticks));
    yield* waitUntilTicking(ticks);
    yield* client.removeWorktree({ query: { path } });
    const size = sizeOf(ticks);
    yield* Effect.sleep("300 millis");
    expect(sizeOf(ticks)).toBe(size);
  }).pipe(Effect.scoped, Effect.provide(makeLive(":memory:", join(dir, "wt-group"))), Effect.runPromise);
}, 15_000);

test("a worktree that could not be removed tells that its setup was cancelled", async () => {
  const ticks = join(dir, "ticks-locked.txt");
  await Effect.gen(function* () {
    const { client, repo, path, worktreeId } = yield* startSetup(ticking(ticks));
    yield* waitUntilTicking(ticks);
    // `git worktree remove` refuses a locked one, also with a single `--force`.
    git(repo, "worktree", "lock", path);
    expect((yield* Effect.flip(client.removeWorktree({ query: { path } })))._tag).toBe("WorktreeRemovalFailed");
    const setup = yield* waitForSetup(worktreeId, isOver).pipe(Effect.timeout("10 seconds"));
    expect(setup).toMatchObject({ status: "failed", error: expect.stringContaining("interrupted") });
  }).pipe(Effect.scoped, Effect.provide(makeLive(":memory:", join(dir, "wt-locked"))), Effect.runPromise);
}, 15_000);

test("a setup is over when its command ends, whatever goes on in the background", async () => {
  const ticks = join(dir, "ticks-background.txt");
  await Effect.gen(function* () {
    const { worktreeId } = yield* startSetup(
      `(sleep 4; echo late) & (sleep 1.5; echo tick > "${ticks}") > /dev/null 2>&1 & echo ready`,
    );
    const setup = yield* waitForSetup(worktreeId, isOver).pipe(Effect.timeout("10 seconds"));
    expect(setup).toMatchObject({ status: "completed", output: "ready\n" });
    // What was left there on purpose goes on.
    yield* waitUntilTicking(ticks);
  }).pipe(Effect.scoped, Effect.provide(makeLive(":memory:", join(dir, "wt-background"))), Effect.runPromise);
}, 15_000);

/** A repository with this teardown command, and a worktree of it. */
const withTeardown = Effect.fnUntraced(function* (teardown: string) {
  const repo = makeRepo();
  const client = yield* HttpApiClient.make(Api);
  yield* client.addRepository({ payload: { cwd: repo } });
  yield* client.updateRepositoryCommands({
    payload: { cwd: repo, commands: { ...defaultRepositoryCommands, teardown } },
  });
  const { path, branch } = yield* client.createWorktree({ payload: { repositoryCwd: repo } });
  return { client, repo, path, branch };
});

test("the teardown runs in the worktree before it is removed or discarded", async () => {
  const log = join(dir, "teardown.txt");
  await Effect.gen(function* () {
    const { client, repo, path, branch } = yield* withTeardown(
      `printf "%s|%s|%s\\n" "$HIRAMAKE_REPO_DIR" "$(basename "$(pwd)")" "$HIRAMAKE_WORKTREE_BRANCH" >> "${log}"; echo left > left.txt`,
    );
    yield* client.removeWorktree({ query: { path } });
    expect(existsSync(path)).toBe(false);
    expect(readFileSync(log, "utf8")).toBe(`${repo}|${basename(path)}|${branch}\n`);

    // What it leaves in the folder is not taken for the user's
    const other = yield* client.createWorktree({ payload: { repositoryCwd: repo } });
    yield* client.discardWorktree({ payload: { path: other.path } });
    expect(existsSync(other.path)).toBe(false);
    expect(readFileSync(log, "utf8")).toContain(basename(other.path));

    // It does not run for a worktree that is in use, nor for one whose folder is gone
    const before = readFileSync(log, "utf8");
    const used = yield* client.createWorktree({ payload: { repositoryCwd: repo } });
    writeFileSync(join(used.path, "work.txt"), "mine\n");
    expect((yield* Effect.flip(client.discardWorktree({ payload: { path: used.path } })))._tag).toBe("WorktreeInUse");
    rmSync(used.path, { recursive: true });
    yield* client.removeWorktree({ query: { path: used.path } });
    expect(readFileSync(log, "utf8")).toBe(before);
  }).pipe(Effect.scoped, Effect.provide(makeLive(":memory:", join(dir, "wt-teardown"))), Effect.runPromise);
}, 15_000);

test("a worktree stays when its teardown fails, and can be removed without it", async () => {
  await Effect.gen(function* () {
    const { client, path } = yield* withTeardown("echo in use >&2; exit 4");
    const failed = {
      _tag: "WorktreeTeardownFailed",
      path,
      message: expect.stringContaining("exit code 4"),
      output: "in use\n",
    };
    expect(yield* Effect.flip(client.removeWorktree({ query: { path } }))).toMatchObject(failed);
    expect(yield* Effect.flip(client.discardWorktree({ payload: { path } }))).toMatchObject(failed);
    expect(existsSync(path)).toBe(true);
    yield* client.removeWorktree({ query: { path, skipTeardown: "true" } });
    expect(existsSync(path)).toBe(false);
  }).pipe(Effect.scoped, Effect.provide(makeLive(":memory:", join(dir, "wt-teardown-fails"))), Effect.runPromise);
}, 15_000);

test("a teardown that takes too long is stopped, and has failed", async () => {
  const ticks = join(dir, "ticks-teardown.txt");
  await Effect.gen(function* () {
    const { client, path } = yield* withTeardown(`echo begun; ${ticking(ticks)}`);
    expect(yield* Effect.flip(client.removeWorktree({ query: { path } }))).toMatchObject({
      _tag: "WorktreeTeardownFailed",
      message: expect.stringContaining("within 1 seconds"),
      output: "begun\n",
    });
    const size = sizeOf(ticks);
    yield* Effect.sleep("300 millis");
    expect(sizeOf(ticks)).toBe(size);
  }).pipe(
    Effect.scoped,
    Effect.provide(
      makeLive(":memory:", join(dir, "wt-teardown-slow")).pipe(
        Layer.provide(Layer.succeed(WorktreeTeardownLimit, "1 second")),
      ),
    ),
    Effect.runPromise,
  );
}, 15_000);

test("a removal goes on without the one who asked for it, holds up nothing else, and is not started twice", async () => {
  const go = join(dir, "go");
  const ticks = join(dir, "ticks-alone.txt");
  await Effect.gen(function* () {
    const { client, repo, path } = yield* withTeardown(
      `echo tick > "${ticks}"; while [ ! -e "${go}" ]; do sleep 0.05; done`,
    );
    const asking = yield* client.removeWorktree({ query: { path } }).pipe(Effect.forkChild);
    yield* waitUntilTicking(ticks);
    expect(yield* Effect.flip(client.removeWorktree({ query: { path } }))).toMatchObject({
      _tag: "WorktreeRemovalFailed",
      message: "Removal is already in progress",
    });
    yield* client.createWorktree({ payload: { repositoryCwd: repo } }).pipe(Effect.timeout("5 seconds"));
    yield* Fiber.interrupt(asking);
    expect(existsSync(path)).toBe(true);
    writeFileSync(go, "");
    yield* Effect.gen(function* () {
      while (worktreeAt(yield* (yield* EventStore).workspace, path) !== undefined) yield* Effect.sleep("20 millis");
    }).pipe(Effect.timeout("10 seconds"));
    expect(existsSync(path)).toBe(false);
  }).pipe(Effect.scoped, Effect.provide(makeLive(":memory:", join(dir, "wt-teardown-alone"))), Effect.runPromise);
}, 15_000);
