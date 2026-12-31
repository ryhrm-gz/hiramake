import { afterAll, expect, test } from "bun:test";
import { existsSync, mkdtempSync, realpathSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { Effect, Layer, type Scope } from "effect";
import { type AutoDeleteWorktree, type ProjectSettings } from "@hiramake/protocol";
import { PullRequestService } from "../src/git/PullRequestService";
import { TerminalService } from "../src/host/TerminalService";
import { WorktreeAutoDelete, WorktreeAutoDeleteStartupGrace } from "../src/repositories/WorktreeAutoDelete";
import { WorktreeService } from "../src/repositories/WorktreeService";
import { EventStore } from "../src/store/EventStore";
import { fakeGitHub, listed } from "./github";
import { commit, git, initRepo } from "./repo";
import { testServices } from "./server";

const dir = realpathSync(mkdtempSync(join(tmpdir(), "hiramake-auto-delete-")));
afterAll(() => rmSync(dir, { recursive: true, force: true }));

let repos = 0;

interface Env {
  readonly repo: string;
  readonly path: string;
  readonly head: string;
  readonly github: ReturnType<typeof fakeGitHub>;
  readonly store: EventStore["Service"];
  readonly worktrees: WorktreeService["Service"];
  readonly pullRequests: PullRequestService["Service"];
  readonly terminals: TerminalService["Service"];
  readonly autoDelete: WorktreeAutoDelete["Service"];
  readonly setMode: (mode: AutoDeleteWorktree) => Effect.Effect<void>;
  readonly markMerged: (mergedAt?: string) => Effect.Effect<void>;
  readonly isRemoved: Effect.Effect<boolean>;
}

const withWorktree = <E>(
  body: (env: Env) => Effect.Effect<void, E, Scope.Scope>,
  options: { readonly teardown?: string } = {},
) =>
  Effect.suspend(() => {
    const base = join(dir, `${++repos}`);
    const repo = join(base, "repo");
    const path = join(base, "feat");
    initRepo(repo);
    commit(repo, "one");
    git(repo, "worktree", "add", "-q", "-b", "feat", path);
    commit(path, "two");
    const head = git(path, "rev-parse", "HEAD");
    const github = fakeGitHub(join(base, "gh"));

    const services = testServices({ gh: github.command }).pipe(
      Layer.provide(Layer.succeed(WorktreeAutoDeleteStartupGrace, "0 millis")),
    );

    return Effect.gen(function* () {
      const store = yield* EventStore;
      const worktrees = yield* WorktreeService;
      const pullRequests = yield* PullRequestService;
      const terminals = yield* TerminalService;
      const autoDelete = yield* WorktreeAutoDelete;

      yield* store.append({ _tag: "RepositoryAdded", repositoryId: "p", cwd: repo, branch: "main" });
      if (options.teardown !== undefined) {
        yield* store.append({
          _tag: "RepositoryCommandsUpdated",
          repositoryId: "p",
          commands: { setup: "", runs: [], teardown: options.teardown },
        });
      }
      yield* store.append({ _tag: "WorktreeCreated", worktreeId: "w", repositoryId: "p", path, branch: "feat" });

      const setMode = (mode: AutoDeleteWorktree) =>
        worktrees.updateSettings({ autoDeleteWorktree: mode }).pipe(Effect.asVoid, Effect.orDie);

      const markMerged = (mergedAt = new Date().toISOString()) =>
        Effect.gen(function* () {
          github.has(listed(12, [head], { state: "MERGED", mergedAt }));
          yield* pullRequests.refresh(path).pipe(Effect.orDie);
        });

      const isRemoved = Effect.map(
        store.workspace,
        (workspace) => workspace.worktrees.get("w")?.removed === true && !existsSync(path),
      );

      yield* body({
        repo,
        path,
        head,
        github,
        store,
        worktrees,
        pullRequests,
        terminals,
        autoDelete,
        setMode,
        markMerged,
        isRemoved,
      });
    }).pipe(Effect.scoped, Effect.provide(services));
  }).pipe(Effect.runPromise);

const waitUntilRemoved = (isRemoved: Effect.Effect<boolean>) =>
  Effect.gen(function* () {
    for (let i = 0; i < 40; i++) {
      if (yield* isRemoved) return true;
      yield* Effect.sleep("25 millis");
    }
    return yield* isRemoved;
  });

test("defaults to off and does not remove merged worktrees", () =>
  withWorktree(
    Effect.fnUntraced(function* ({ store, markMerged, autoDelete, isRemoved }) {
      expect((yield* store.workspace).settings.autoDeleteWorktree).toBe("off");
      yield* markMerged();
      yield* autoDelete.checkAll;
      expect(yield* isRemoved).toBe(false);
    }),
  ));

test("onLeave keeps a shown worktree until all clients leave or disconnect", () =>
  withWorktree(
    Effect.fnUntraced(function* ({ path, setMode, markMerged, autoDelete, isRemoved }) {
      yield* setMode("onLeave");
      yield* markMerged();

      // Two clients view the worktree: staying shown keeps it alive.
      yield* autoDelete.setShown("c1", path);
      yield* autoDelete.setShown("c2", path);
      yield* autoDelete.checkPath(path);
      expect(yield* isRemoved).toBe(false);

      // First client moves elsewhere; second still views it.
      yield* autoDelete.setShown("c1", null);
      yield* Effect.sleep("40 millis");
      expect(yield* isRemoved).toBe(false);

      // Second client disconnects; now it is removed automatically.
      yield* autoDelete.disconnectClient("c2");
      expect(yield* waitUntilRemoved(isRemoved)).toBe(true);
    }),
  ));

test("skips worktrees with uncommitted changes or without a merged pull request", () =>
  withWorktree(
    Effect.fnUntraced(function* ({ repo, path, setMode, markMerged, autoDelete, isRemoved }) {
      yield* setMode("onLeave");

      // Locally merged into main, but no merged PR: must not auto-delete.
      git(repo, "merge", "-q", "feat");
      yield* autoDelete.checkPath(path);
      expect(yield* isRemoved).toBe(false);

      // PR merged, but there is an uncommitted file: must not auto-delete.
      yield* markMerged();
      writeFileSync(join(path, "dirty.txt"), "wip\n");
      yield* autoDelete.checkPath(path);
      expect(yield* isRemoved).toBe(false);
    }),
  ));

test("skips worktrees with unread threads until read", () =>
  withWorktree(
    Effect.fnUntraced(function* ({ path, store, setMode, markMerged, autoDelete, isRemoved }) {
      yield* setMode("onLeave");
      yield* markMerged();

      yield* store.append({
        _tag: "ThreadStarted",
        threadId: "t1",
        repositoryId: "p",
        worktreeId: "w",
        provider: "claude",
        cwd: path,
      });
      yield* store.append({ _tag: "TurnStarted", threadId: "t1", turnId: "turn-1", text: "hi" });
      yield* store.append({ _tag: "TurnCompleted", threadId: "t1", turnId: "turn-1", status: "completed" });

      // Thread is unread after TurnCompleted.
      yield* autoDelete.checkPath(path);
      expect(yield* isRemoved).toBe(false);

      // Once read, the worktree is auto-deleted.
      yield* store.append({ _tag: "ThreadRead", threadId: "t1" });
      yield* autoDelete.checkPath(path);
      expect(yield* isRemoved).toBe(true);
    }),
  ));

test("skips worktrees with a running terminal until it closes", () =>
  withWorktree(
    Effect.fnUntraced(function* ({ path, terminals, setMode, markMerged, autoDelete, isRemoved }) {
      yield* setMode("onLeave");
      yield* markMerged();

      yield* terminals.open({ terminalId: "term-1", cwd: path });
      yield* autoDelete.checkPath(path);
      expect(yield* isRemoved).toBe(false);

      yield* terminals.close("term-1");
      yield* autoDelete.checkPath(path);
      expect(yield* isRemoved).toBe(true);
    }),
  ));

test("skips worktrees belonging to a project until the project is deleted", () =>
  withWorktree(
    Effect.fnUntraced(function* ({ path, store, setMode, markMerged, autoDelete, isRemoved }) {
      yield* setMode("onLeave");
      yield* markMerged();

      const projectSettings: ProjectSettings = {
        newThreads: "propose",
        maxRunning: 3,
        autoFix: false,
        patrol: "off",
        threadModel: { provider: "claude", model: null, effort: null },
        usageLine: null,
        memberApprovals: "user",
      };
      yield* store.append({
        _tag: "ProjectCreated",
        projectId: "proj-1",
        name: "Demo",
        goal: "Ship it",
        repositoryIds: ["p"],
        folder: join(dir, "proj-folder"),
        leadId: "lead-1",
        settings: projectSettings,
      });
      yield* store.append({
        _tag: "ThreadStarted",
        threadId: "lead-1",
        repositoryId: null,
        provider: "claude",
        cwd: join(dir, "proj-folder"),
        project: { projectId: "proj-1", role: "lead", brief: 1 },
      });
      yield* store.append({
        _tag: "ThreadStarted",
        threadId: "member-1",
        repositoryId: "p",
        worktreeId: "w",
        provider: "claude",
        cwd: path,
        project: { projectId: "proj-1", role: "member", brief: 1 },
      });
      yield* store.append({
        _tag: "ProjectThreadsProposed",
        projectId: "proj-1",
        threadId: "lead-1",
        turnId: "turn-1",
        note: "",
        items: [{ itemId: "item-1", repositoryId: "p", title: "Work", text: "Do work", doneWhen: "Merged" }],
      });
      yield* store.append({
        _tag: "ProjectThreadChanged",
        projectId: "proj-1",
        itemId: "item-1",
        change: { stage: "started", threadId: "member-1", completed: "merged" },
      });

      yield* autoDelete.checkPath(path);
      expect(yield* isRemoved).toBe(false);

      yield* store.append({ _tag: "ProjectDeleted", projectId: "proj-1" });
      yield* autoDelete.checkPath(path);
      expect(yield* isRemoved).toBe(true);
    }),
  ));

test("after24Hours and after7Days wait for the retention window since merge", () =>
  withWorktree(
    Effect.fnUntraced(function* ({ path, setMode, markMerged, autoDelete, isRemoved }) {
      const now = Date.now();
      const hoursAgo = (h: number) => new Date(now - h * 60 * 60 * 1000).toISOString();

      yield* setMode("after7Days");
      yield* markMerged(hoursAgo(48));
      yield* autoDelete.checkPath(path);
      expect(yield* isRemoved).toBe(false);

      // 48h ago exceeds 24h, so switching to after24Hours removes it.
      yield* setMode("after24Hours");
      yield* autoDelete.checkPath(path);
      expect(yield* isRemoved).toBe(true);
    }),
  ));

test("after24Hours also waits for recent thread activity after merge", () =>
  withWorktree(
    Effect.fnUntraced(function* ({ path, store, setMode, markMerged, autoDelete, isRemoved }) {
      const twoDaysAgo = new Date(Date.now() - 48 * 60 * 60 * 1000).toISOString();
      yield* setMode("after24Hours");
      yield* markMerged(twoDaysAgo);

      // A thread started/read right now resets the retention clock even if the PR merged 48h ago.
      yield* store.append({
        _tag: "ThreadStarted",
        threadId: "t-recent",
        repositoryId: "p",
        worktreeId: "w",
        provider: "claude",
        cwd: path,
      });
      yield* autoDelete.checkPath(path);
      expect(yield* isRemoved).toBe(false);
    }),
  ));

test("does not retry a worktree whose teardown command failed during auto-delete", () => {
  const marker = join(dir, "teardown-count.txt");
  return withWorktree(
    Effect.fnUntraced(function* ({ path, setMode, markMerged, autoDelete, isRemoved }) {
      yield* setMode("onLeave");
      yield* markMerged();

      yield* autoDelete.checkPath(path);
      expect(yield* isRemoved).toBe(false);

      // Second sweep must not run teardown again.
      yield* autoDelete.checkPath(path);
      expect(yield* isRemoved).toBe(false);

      const lines = (yield* Effect.promise(() => Bun.file(marker).text())).trim().split("\n");
      expect(lines).toHaveLength(1);
    }),
    { teardown: `echo ran >> "${marker}" && exit 1` },
  );
});
