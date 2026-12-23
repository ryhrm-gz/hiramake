import { afterAll, expect, test } from "bun:test";
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, symlinkSync, writeFileSync } from "node:fs";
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
import { HttpLive } from "../src/http/Http";
import { PrimaryBranchSync } from "../src/git/PrimaryBranchSync";
import { ProjectService } from "../src/projects/ProjectService";
import { ProviderService } from "../src/providers/ProviderService";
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
  writeFileSync(join(repo, "README.md"), "hello\n");
  writeFileSync(join(repo, ".gitignore"), ".env\n.env.local\nlocal-dir/\nsetup-ran.txt\n");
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
        Layer.provideMerge(ProviderService.layer),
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
    Layer.provideMerge(BunHttpServer.layerTest),
  );

const waitForSetupCompleted = (store: EventStore["Service"], worktreeId: string) =>
  Effect.gen(function* () {
    const now = (yield* store.workspace).worktrees.get(worktreeId)?.setup;
    if (now !== undefined && now !== null && now.status !== "running") return now;
    return yield* store.live.pipe(
      Stream.filter(({ event }) => event._tag === "WorktreeSetupCompleted" && event.worktreeId === worktreeId),
      Stream.runHead,
      Effect.flatMap(() => Effect.map(store.workspace, (ws) => ws.worktrees.get(worktreeId)!.setup!)),
    );
  });

test("updateProjectWorktreeSetup normalizes paths, rejects invalid paths, and persists across project re-add and restart", async () => {
  const dbPath = join(dir, "persist.sqlite");
  const worktreeRoot = join(dir, "wt-persist");
  const repo = makeRepo();

  await Effect.gen(function* () {
    const client = yield* HttpApiClient.make(Api);
    yield* client.addProject({ payload: { cwd: repo } });

    const updated = yield* client.updateProjectWorktreeSetup({
      payload: {
        cwd: repo,
        worktreeSetup: {
          copyFiles: ["  ./.env.local  ", ".env\\", "apps\\web\\.env/", ".env.local", "   "],
          setupCommand: "echo ready",
        },
      },
    });
    expect(updated.worktreeSetup).toEqual({
      copyFiles: [".env.local", ".env", "apps/web/.env"],
      setupCommand: "echo ready",
    });

    for (const bad of ["/etc/passwd", "../secret", "a/../b", ".git/config", ".git", "."]) {
      const result = yield* client
        .updateProjectWorktreeSetup({
          payload: { cwd: repo, worktreeSetup: { copyFiles: [bad], setupCommand: "" } },
        })
        .pipe(Effect.result);
      expect(result._tag).toBe("Failure");
      if (result._tag === "Failure") {
        expect((result.failure as { readonly _tag?: string })._tag).toBe("InvalidSettings");
      }
    }

    // Remove and re-add the project: its setup is preserved
    yield* client.removeProject({ query: { cwd: repo } });
    yield* client.addProject({ payload: { cwd: repo } });
    const store = yield* EventStore;
    const project = [...(yield* store.workspace).projects.values()].find((p) => p.cwd === repo)!;
    expect(project.worktreeSetup).toEqual({
      copyFiles: [".env.local", ".env", "apps/web/.env"],
      setupCommand: "echo ready",
    });
  }).pipe(Effect.scoped, Effect.provide(makeLive(dbPath, worktreeRoot)), Effect.runPromise);

  // Reopen the database: the setup is still there
  await Effect.gen(function* () {
    const store = yield* EventStore;
    const project = [...(yield* store.workspace).projects.values()].find((p) => p.cwd === repo)!;
    expect(project.worktreeSetup).toEqual({
      copyFiles: [".env.local", ".env", "apps/web/.env"],
      setupCommand: "echo ready",
    });
  }).pipe(Effect.scoped, Effect.provide(makeLive(dbPath, worktreeRoot)), Effect.runPromise);
});

test("createWorktree automatically copies files/folders, skips missing ones, and runs setupCommand with env vars", async () => {
  const worktreeRoot = join(dir, "wt-auto");
  const repo = makeRepo();
  writeFileSync(join(repo, ".env.local"), "API_KEY=secret\n");
  mkdirSync(join(repo, "local-dir/nested"), { recursive: true });
  writeFileSync(join(repo, "local-dir/nested/config.json"), '{"ok":true}\n');

  await Effect.gen(function* () {
    const client = yield* HttpApiClient.make(Api);
    const store = yield* EventStore;
    yield* client.addProject({ payload: { cwd: repo } });
    yield* client.updateProjectWorktreeSetup({
      payload: {
        cwd: repo,
        worktreeSetup: {
          copyFiles: [".env.local", ".env", "local-dir"],
          setupCommand: [
            'printf "%s|%s|%s" "$HIRAMAKE_PROJECT_DIR" "$HIRAMAKE_WORKTREE_DIR" "$HIRAMAKE_WORKTREE_BRANCH" > setup-ran.txt',
            "echo setup-done",
          ].join("\n"),
        },
      },
    });

    const created = yield* client.createWorktree({ payload: { projectCwd: repo } });
    const ws = yield* store.workspace;
    const wt = [...ws.worktrees.values()].find((w) => w.path === created.path)!;
    const setup: WorktreeSetupState = yield* waitForSetupCompleted(store, wt.worktreeId);

    expect(setup.status).toBe("completed");
    expect(setup.error).toBeNull();
    expect(setup.copiedFiles).toEqual([".env.local", "local-dir"]);
    expect(setup.skippedFiles).toEqual([".env"]);
    expect(setup.output).toContain("setup-done");

    expect(readFileSync(join(created.path, ".env.local"), "utf8")).toBe("API_KEY=secret\n");
    expect(readFileSync(join(created.path, "local-dir/nested/config.json"), "utf8")).toBe('{"ok":true}\n');
    expect(existsSync(join(created.path, ".env"))).toBe(false);
    expect(readFileSync(join(created.path, "setup-ran.txt"), "utf8")).toBe(`${repo}|${created.path}|${created.branch}`);
  }).pipe(Effect.scoped, Effect.provide(makeLive(":memory:", worktreeRoot)), Effect.runPromise);
});

test("setup records command failure, rejects symlink escaping project root, and can be rerun manually", async () => {
  const worktreeRoot = join(dir, "wt-fail");
  const repo = makeRepo();
  const outsideFile = join(dir, "outside-secret.txt");
  writeFileSync(outsideFile, "top-secret");
  symlinkSync(outsideFile, join(repo, ".env.escape"));

  await Effect.gen(function* () {
    const client = yield* HttpApiClient.make(Api);
    const store = yield* EventStore;
    yield* client.addProject({ payload: { cwd: repo } });

    // 1. Symlink pointing outside project fails safely without copying
    yield* client.updateProjectWorktreeSetup({
      payload: { cwd: repo, worktreeSetup: { copyFiles: [".env.escape"], setupCommand: "" } },
    });
    const created1 = yield* client.createWorktree({ payload: { projectCwd: repo } });
    const wt1 = [...(yield* store.workspace).worktrees.values()].find((w) => w.path === created1.path)!;
    const failedLink = yield* waitForSetupCompleted(store, wt1.worktreeId);
    expect(failedLink.status).toBe("failed");
    expect(failedLink.error).toContain("プロジェクトフォルダの外");
    expect(existsSync(join(created1.path, ".env.escape"))).toBe(false);

    // 2. Failing command records exit code and stderr, then succeeds on manual rerun after fixing setup
    yield* client.updateProjectWorktreeSetup({
      payload: {
        cwd: repo,
        worktreeSetup: {
          copyFiles: [],
          setupCommand: "echo boom >&2; exit 2",
        },
      },
    });
    const created2 = yield* client.createWorktree({ payload: { projectCwd: repo } });
    const wt2 = [...(yield* store.workspace).worktrees.values()].find((w) => w.path === created2.path)!;
    const failedCmd = yield* waitForSetupCompleted(store, wt2.worktreeId);
    expect(failedCmd.status).toBe("failed");
    expect(failedCmd.error).toContain("終了コード 2");
    expect(failedCmd.output).toContain("boom");

    yield* client.updateProjectWorktreeSetup({
      payload: {
        cwd: repo,
        worktreeSetup: {
          copyFiles: [],
          setupCommand: "echo fixed > setup-ran.txt && echo ok",
        },
      },
    });
    yield* client.runWorktreeSetup({ payload: { path: created2.path } });
    // Wait until the rerun completes
    const fixed: WorktreeSetupState = yield* store.live.pipe(
      Stream.filter(({ event }) => event._tag === "WorktreeSetupCompleted" && event.worktreeId === wt2.worktreeId),
      Stream.runHead,
      Effect.flatMap(() => Effect.map(store.workspace, (ws) => ws.worktrees.get(wt2.worktreeId)!.setup!)),
    );
    expect(fixed.status).toBe("completed");
    expect(fixed.error).toBeNull();
    expect(fixed.output).toContain("ok");
    expect(readFileSync(join(created2.path, "setup-ran.txt"), "utf8").trim()).toBe("fixed");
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
      payload: { cwd: repo, worktreeSetup: { copyFiles: [], setupCommand: "sleep 30" } },
    });

    const created = yield* client.createWorktree({ payload: { projectCwd: repo } });
    const wt = [...(yield* store.workspace).worktrees.values()].find((w) => w.path === created.path)!;

    // Wait for WorktreeSetupStarted
    if (wt.setup?.status !== "running") {
      yield* store.live.pipe(
        Stream.filter(({ event }) => event._tag === "WorktreeSetupStarted" && event.worktreeId === wt.worktreeId),
        Stream.runHead,
      );
    }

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
