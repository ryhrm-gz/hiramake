import { afterAll, expect, test } from "bun:test";
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, statSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import type { query } from "@anthropic-ai/claude-agent-sdk";
import { BunHttpServer, BunServices } from "@effect/platform-bun";
import { Effect, Layer, Stream } from "effect";
import { HttpRouter } from "effect/http";
import { HttpApiClient } from "effect/http-api";
import { Api, defaultWorktreeSetup, type WorktreeSetupState } from "@hiramake/protocol";
import * as Database from "../src/store/Database";
import { EventStore } from "../src/store/EventStore";
import { Git } from "../src/git/Git";
import { GitActionService } from "../src/git/GitActionService";
import { GitService } from "../src/git/GitService";
import { EventStreams } from "../src/http/EventStreams";
import { HttpLive } from "../src/http/Http";
import { PrimaryBranchSync } from "../src/git/PrimaryBranchSync";
import { ProjectService } from "../src/projects/ProjectService";
import { ProviderService } from "../src/providers/ProviderService";
import { UsageService } from "../src/providers/UsageService";
import { AcpError } from "../src/providers/AcpClient";
import { AntigravityAdapter } from "../src/providers/AntigravityAdapter";
import { ClaudeAdapter } from "../src/providers/ClaudeAdapter";
import { TerminalService } from "../src/host/TerminalService";
import { WorktreeService } from "../src/projects/WorktreeService";
import { WorktreeSetupService, WorktreeSetupShell } from "../src/projects/WorktreeSetupService";
import { tempAttachmentsLayer } from "./attachments";
import { hostLayer } from "./host";

const dir = mkdtempSync(join(tmpdir(), "hiramake-worktree-setup-"));
afterAll(() => rmSync(dir, { recursive: true, force: true }));

const git = (cwd: string, ...args: ReadonlyArray<string>): string => {
  const result = Bun.spawnSync(["git", ...args], { cwd, stdout: "pipe", stderr: "pipe" });
  if (result.exitCode !== 0) throw new Error(`git ${args.join(" ")} failed: ${result.stderr.toString()}`);
  return result.stdout.toString().trimEnd();
};

let repoIndex = 0;
const makeRepo = () => {
  const repo = join(dir, `repo-${++repoIndex}`);
  mkdirSync(repo, { recursive: true });
  git(repo, "init", "-q", "-b", "main");
  git(repo, "config", "user.email", "test@example.com");
  git(repo, "config", "user.name", "Test");
  git(repo, "config", "commit.gpgsign", "false");
  writeFileSync(join(repo, "README.md"), "hello\n");
  writeFileSync(join(repo, ".gitignore"), ".env.local\nsetup-ran.txt\n");
  git(repo, "add", "README.md", ".gitignore");
  git(repo, "commit", "-q", "-m", "init");
  return repo;
};

const unusedQuery = (() => {
  throw new Error("unused");
}) as unknown as typeof query;

const makeLive = (dbPath: string, worktreeRoot: string) =>
  HttpRouter.serve(HttpLive, { disableLogger: true, disableListenLog: true }).pipe(
    Layer.provideMerge(
      Layer.mergeAll(
        ProjectService.layer,
        WorktreeService.layer({ defaultRoot: worktreeRoot }),
        GitActionService.layer.pipe(Layer.provideMerge(GitService.layer)),
        PrimaryBranchSync.layer,
      ).pipe(
        Layer.provideMerge(Layer.mergeAll(ProviderService.layer, UsageService.layer)),
        Layer.provideMerge(TerminalService.layer),
        Layer.provideMerge(
          WorktreeSetupService.layer.pipe(Layer.provide(Layer.succeed(WorktreeSetupShell, ["/bin/sh", "-c"]))),
        ),
        Layer.provideMerge(ClaudeAdapter.layerWith(unusedQuery)),
        Layer.provideMerge(AntigravityAdapter.layerWith(() => Effect.fail(new AcpError({ message: "unused" })))),
        Layer.provideMerge(EventStore.layer),
        Layer.provideMerge(tempAttachmentsLayer),
        Layer.provideMerge(Database.layer(dbPath)),
        Layer.provideMerge(Git.layer),
        Layer.provideMerge(hostLayer),
        Layer.provideMerge(BunServices.layer),
      ),
    ),
    Layer.provide(EventStreams.layer),
    Layer.provideMerge(BunHttpServer.layerTest),
  );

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

test("updateProjectWorktreeSetup takes a blank command as none, and persists across project re-add and restart", async () => {
  const dbPath = join(dir, "persist.sqlite");
  const worktreeRoot = join(dir, "wt-persist");
  const repo = makeRepo();

  await Effect.gen(function* () {
    const client = yield* HttpApiClient.make(Api);
    yield* client.addProject({ payload: { cwd: repo } });

    const blank = yield* client.updateProjectWorktreeSetup({
      payload: { cwd: repo, worktreeSetup: { setupCommand: " \n " } },
    });
    expect(blank.worktreeSetup).toEqual(defaultWorktreeSetup);

    const updated = yield* client.updateProjectWorktreeSetup({
      payload: {
        cwd: repo,
        worktreeSetup: { setupCommand: "echo ready" },
      },
    });
    expect(updated.worktreeSetup).toEqual({ setupCommand: "echo ready" });

    // Remove and re-add the project: its setup is preserved
    yield* client.removeProject({ query: { cwd: repo } });
    yield* client.addProject({ payload: { cwd: repo } });
    const store = yield* EventStore;
    const project = [...(yield* store.workspace).projects.values()].find((p) => p.cwd === repo)!;
    expect(project.worktreeSetup).toEqual({ setupCommand: "echo ready" });
  }).pipe(Effect.scoped, Effect.provide(makeLive(dbPath, worktreeRoot)), Effect.runPromise);

  // Reopen the database: the setup is still there
  await Effect.gen(function* () {
    const store = yield* EventStore;
    const project = [...(yield* store.workspace).projects.values()].find((p) => p.cwd === repo)!;
    expect(project.worktreeSetup).toEqual({ setupCommand: "echo ready" });
  }).pipe(Effect.scoped, Effect.provide(makeLive(dbPath, worktreeRoot)), Effect.runPromise);
});

test("createWorktree automatically runs setupCommand in the worktree, with env vars to copy files from the project", async () => {
  const worktreeRoot = join(dir, "wt-auto");
  const repo = makeRepo();
  writeFileSync(join(repo, ".env.local"), "API_KEY=secret\n");

  await Effect.gen(function* () {
    const client = yield* HttpApiClient.make(Api);
    const store = yield* EventStore;
    yield* client.addProject({ payload: { cwd: repo } });
    yield* client.updateProjectWorktreeSetup({
      payload: {
        cwd: repo,
        worktreeSetup: {
          setupCommand: [
            'cp "$HIRAMAKE_PROJECT_DIR/.env.local" .',
            'printf "%s|%s|%s" "$HIRAMAKE_PROJECT_DIR" "$HIRAMAKE_WORKTREE_DIR" "$HIRAMAKE_WORKTREE_BRANCH" > setup-ran.txt',
            "echo setup-done",
          ].join("\n"),
        },
      },
    });

    const created = yield* client.createWorktree({ payload: { projectCwd: repo } });
    const ws = yield* store.workspace;
    const wt = [...ws.worktrees.values()].find((w) => w.path === created.path)!;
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
    yield* client.addProject({ payload: { cwd: repo } });

    // A failing command records exit code and stderr, then succeeds on manual rerun after fixing setup
    yield* client.updateProjectWorktreeSetup({
      payload: {
        cwd: repo,
        worktreeSetup: { setupCommand: "echo boom >&2; exit 2" },
      },
    });
    const created = yield* client.createWorktree({ payload: { projectCwd: repo } });
    const wt = [...(yield* store.workspace).worktrees.values()].find((w) => w.path === created.path)!;
    const failedCmd = yield* waitForSetup(wt.worktreeId, isOver);
    expect(failedCmd.status).toBe("failed");
    expect(failedCmd.error).toContain("終了コード 2");
    expect(failedCmd.output).toContain("boom");

    const setupCommand = "echo fixed > setup-ran.txt && echo ok";
    yield* client.updateProjectWorktreeSetup({ payload: { cwd: repo, worktreeSetup: { setupCommand } } });
    yield* client.runWorktreeSetup({ payload: { path: created.path } });
    // Until the rerun is over, and not the run that failed
    const fixed = yield* waitForSetup(wt.worktreeId, (setup) => isOver(setup) && setup.command === setupCommand);
    expect(fixed.status).toBe("completed");
    expect(fixed.error).toBeNull();
    expect(fixed.output).toContain("ok");
    expect(readFileSync(join(created.path, "setup-ran.txt"), "utf8").trim()).toBe("fixed");
  }).pipe(Effect.scoped, Effect.provide(makeLive(":memory:", worktreeRoot)), Effect.runPromise);
});

test("removing a worktree cancels its running setup, and server restart marks stale running setup as failed", async () => {
  const dbPath = join(dir, "recover.sqlite");
  const worktreeRoot = join(dir, "wt-cancel");
  const repo = makeRepo();

  // Part 1: cancel on removal
  await Effect.gen(function* () {
    const client = yield* HttpApiClient.make(Api);
    const store = yield* EventStore;
    yield* client.addProject({ payload: { cwd: repo } });
    yield* client.updateProjectWorktreeSetup({
      payload: { cwd: repo, worktreeSetup: { setupCommand: "sleep 30" } },
    });

    const created = yield* client.createWorktree({ payload: { projectCwd: repo } });
    const wt = [...(yield* store.workspace).worktrees.values()].find((w) => w.path === created.path)!;

    yield* waitForSetup(wt.worktreeId, (setup) => setup.status === "running");

    // Removing the worktree cancels the sleeping command immediately
    yield* client.removeWorktree({ query: { path: created.path } });
    expect(existsSync(created.path)).toBe(false);

    // Leave a worktree marked as running in SQLite for restart recovery check
    yield* client.updateProjectWorktreeSetup({
      payload: { cwd: repo, worktreeSetup: defaultWorktreeSetup },
    });
    const created2 = yield* client.createWorktree({ payload: { projectCwd: repo } });
    const wt2 = [...(yield* store.workspace).worktrees.values()].find((w) => w.path === created2.path)!;
    yield* store.append({ _tag: "WorktreeSetupStarted", worktreeId: wt2.worktreeId, command: "bun install" });
    expect((yield* store.workspace).worktrees.get(wt2.worktreeId)!.setup?.status).toBe("running");
  }).pipe(Effect.scoped, Effect.provide(makeLive(dbPath, worktreeRoot)), Effect.runPromise);

  // Part 2: restart recovers stale running setup as failed
  await Effect.gen(function* () {
    const store = yield* EventStore;
    const active = [...(yield* store.workspace).worktrees.values()].filter((w) => !w.removed);
    expect(active).toHaveLength(1);
    expect(active[0]!.setup?.status).toBe("failed");
    expect(active[0]!.setup?.error).toContain("再起動");
  }).pipe(Effect.scoped, Effect.provide(makeLive(dbPath, worktreeRoot)), Effect.runPromise);
});

/** A project whose worktrees are set up with `setupCommand`, and a new one of them, whose setup has started. */
const startSetup = Effect.fnUntraced(function* (setupCommand: string) {
  const repo = makeRepo();
  const client = yield* HttpApiClient.make(Api);
  yield* client.addProject({ payload: { cwd: repo } });
  yield* client.updateProjectWorktreeSetup({ payload: { cwd: repo, worktreeSetup: { setupCommand } } });
  const { path } = yield* client.createWorktree({ payload: { projectCwd: repo } });
  const { worktrees } = yield* (yield* EventStore).workspace;
  const { worktreeId } = [...worktrees.values()].find((worktree) => worktree.path === path)!;
  return { client, repo, path, worktreeId };
});

/** A command that writes to `file` for as long as it runs, as a child of the shell. */
const ticking = (file: string) => `/bin/sh -c 'while :; do echo tick >> "${file}"; sleep 0.05; done'; echo after`;

const sizeOf = (file: string) => (existsSync(file) ? statSync(file).size : 0);

const waitUntilTicking = (file: string) =>
  Effect.gen(function* () {
    while (sizeOf(file) === 0) yield* Effect.sleep("10 millis");
  }).pipe(Effect.timeout("5 seconds"));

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
});

test("a worktree that could not be removed tells that its setup was cancelled", async () => {
  const ticks = join(dir, "ticks-locked.txt");
  await Effect.gen(function* () {
    const { client, repo, path, worktreeId } = yield* startSetup(ticking(ticks));
    yield* waitUntilTicking(ticks);
    // `git worktree remove` refuses a locked one, also with a single `--force`.
    git(repo, "worktree", "lock", path);
    expect((yield* Effect.flip(client.removeWorktree({ query: { path } })))._tag).toBe("WorktreeRemovalFailed");
    const setup = yield* waitForSetup(worktreeId, isOver).pipe(Effect.timeout("2 seconds"));
    expect(setup).toMatchObject({ status: "failed", error: expect.stringContaining("中断") });
  }).pipe(Effect.scoped, Effect.provide(makeLive(":memory:", join(dir, "wt-locked"))), Effect.runPromise);
});

test("a setup is over when its command ends, whatever goes on in the background", async () => {
  const ticks = join(dir, "ticks-background.txt");
  await Effect.gen(function* () {
    const { worktreeId } = yield* startSetup(
      `(sleep 4; echo late) & (sleep 1.5; echo tick > "${ticks}") > /dev/null 2>&1 & echo ready`,
    );
    const setup = yield* waitForSetup(worktreeId, isOver).pipe(Effect.timeout("3 seconds"));
    expect(setup).toMatchObject({ status: "completed", output: "ready\n" });
    // What was left there on purpose goes on.
    yield* waitUntilTicking(ticks);
  }).pipe(Effect.scoped, Effect.provide(makeLive(":memory:", join(dir, "wt-background"))), Effect.runPromise);
});
