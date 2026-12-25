import { expect, test } from "bun:test";
import { chmodSync, mkdirSync, mkdtempSync, rmSync, symlinkSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import type { query } from "@anthropic-ai/claude-agent-sdk";
import { BunHttpServer, BunServices } from "@effect/platform-bun";
import { Effect, Layer } from "effect";
import { HttpRouter } from "effect/http";
import { HttpApiClient } from "effect/http-api";
import { Api } from "@hiramake/protocol";
import * as Database from "../src/store/Database";
import { EventStore } from "../src/store/EventStore";
import { Git, parseNameStatusZ, parseNumstatZ, parsePorcelainV2Status, truncatePatch } from "../src/git/Git";
import { GitActionService } from "../src/git/GitActionService";
import { GitConcurrencyLimit, GitService, MAX_FILE_BYTES } from "../src/git/GitService";
import { EventStreams } from "../src/http/EventStreams";
import { HttpLive } from "../src/http/Http";
import { PrimaryBranchSync } from "../src/git/PrimaryBranchSync";
import { ProjectService } from "../src/projects/ProjectService";
import { ProviderService } from "../src/providers/ProviderService";
import { UsageService } from "../src/providers/UsageService";
import { AcpError } from "../src/providers/AcpClient";
import { AntigravityAdapter } from "../src/providers/AntigravityAdapter";
import { ClaudeAdapter } from "../src/providers/ClaudeAdapter";
import { WorktreeNameGenerator, WorktreeService } from "../src/projects/WorktreeService";
import { WorktreeSetupService } from "../src/projects/WorktreeSetupService";
import { TerminalService } from "../src/host/TerminalService";
import { tempAttachmentsLayer } from "./attachments";
import { hostLayer } from "./host";

const unusedQuery = (() => {
  throw new Error("Claude query unused in git tests");
}) as unknown as typeof query;

const unusedAntigravityLayer = AntigravityAdapter.layerWith(() =>
  Effect.fail(new AcpError({ message: "Antigravity unused in git tests" })),
);

const makeTestLive = (
  worktreeRoot: string,
  options: {
    readonly worktreeNames?: typeof WorktreeNameGenerator.Service;
    readonly gitConcurrencyLimit?: number;
  } = {},
) =>
  HttpRouter.serve(HttpLive, { disableLogger: true, disableListenLog: true }).pipe(
    Layer.provide(
      Layer.mergeAll(
        ProjectService.layer,
        WorktreeService.layer({ defaultRoot: worktreeRoot }),
        GitActionService.layer.pipe(
          Layer.provideMerge(GitService.layer),
          Layer.provide(
            options.gitConcurrencyLimit === undefined
              ? Layer.empty
              : Layer.succeed(GitConcurrencyLimit, options.gitConcurrencyLimit),
          ),
        ),
        PrimaryBranchSync.layer,
      ).pipe(
        Layer.provide(
          options.worktreeNames === undefined
            ? Layer.empty
            : Layer.succeed(WorktreeNameGenerator, options.worktreeNames),
        ),
        Layer.provideMerge(Layer.mergeAll(ProviderService.layer, UsageService.layer)),
        Layer.provideMerge(TerminalService.layer),
        Layer.provideMerge(WorktreeSetupService.layer),
        Layer.provideMerge(ClaudeAdapter.layerWith(unusedQuery)),
        Layer.provideMerge(unusedAntigravityLayer),
        Layer.provideMerge(EventStore.layer),
        Layer.provideMerge(tempAttachmentsLayer),
        Layer.provideMerge(Database.layer(":memory:")),
        Layer.provideMerge(Git.layer),
        Layer.provideMerge(hostLayer),
        Layer.provideMerge(BunServices.layer),
      ),
    ),
    Layer.provide(EventStreams.layer),
    Layer.provideMerge(BunHttpServer.layerTest),
  );

const runGit = (cwd: string, ...args: ReadonlyArray<string>) => {
  const result = Bun.spawnSync(["git", ...args], { cwd, stdout: "pipe", stderr: "pipe" });
  if (result.exitCode !== 0) {
    throw new Error(`git ${args.join(" ")} failed: ${result.stderr.toString()}`);
  }
  return result.stdout.toString().trim();
};

const makeRepo = (path: string) => {
  mkdirSync(path, { recursive: true });
  runGit(path, "init", "-q", "-b", "main");
  runGit(path, "config", "user.email", "test@example.com");
  runGit(path, "config", "user.name", "Test");
  runGit(path, "config", "commit.gpgsign", "false");
  writeFileSync(join(path, "tracked.txt"), "line1\nline2\n");
  writeFileSync(join(path, "delete-me.txt"), "bye\n");
  writeFileSync(join(path, "rename-src.txt"), "keep\n");
  runGit(path, "add", ".");
  runGit(path, "commit", "-q", "-m", "init");
  return path;
};

test("parsePorcelainV2Status parses branch metadata, spaces, renames, conflicts, untracked, and detached/unborn states", () => {
  const stdout = [
    "# branch.oid 0123456789abcdef0123456789abcdef01234567",
    "# branch.head feat/my branch",
    "# branch.upstream origin/feat/my branch",
    "# branch.ab +3 -2",
    "1 MM N... 100644 100644 100644 abc def dir/file with spaces.ts",
    "2 R. N... 100644 100644 100644 abc def R100 new name.ts",
    "old name.ts",
    "u UU N... 100644 100644 100644 100644 a b c conflict file.ts",
    "? untracked with spaces.txt",
    "",
  ].join("\0");

  const parsed = parsePorcelainV2Status(stdout);
  expect(parsed).toEqual({
    branch: "feat/my branch",
    headOid: "0123456789abcdef0123456789abcdef01234567",
    detached: false,
    upstream: "origin/feat/my branch",
    ahead: 3,
    behind: 2,
    files: [
      {
        path: "dir/file with spaces.ts",
        origPath: null,
        staged: "modified",
        unstaged: "modified",
        stagedAdditions: null,
        stagedDeletions: null,
        unstagedAdditions: null,
        unstagedDeletions: null,
        binary: false,
      },
      {
        path: "new name.ts",
        origPath: "old name.ts",
        staged: "renamed",
        unstaged: null,
        stagedAdditions: null,
        stagedDeletions: null,
        unstagedAdditions: null,
        unstagedDeletions: null,
        binary: false,
      },
      {
        path: "conflict file.ts",
        origPath: null,
        staged: null,
        unstaged: "conflicted",
        stagedAdditions: null,
        stagedDeletions: null,
        unstagedAdditions: null,
        unstagedDeletions: null,
        binary: false,
      },
      {
        path: "untracked with spaces.txt",
        origPath: null,
        staged: null,
        unstaged: "untracked",
        stagedAdditions: null,
        stagedDeletions: null,
        unstagedAdditions: null,
        unstagedDeletions: null,
        binary: false,
      },
    ],
  });

  const detachedAndUnborn = parsePorcelainV2Status("# branch.oid (initial)\0# branch.head (detached)\0");
  expect(detachedAndUnborn).toEqual({
    branch: null,
    headOid: null,
    detached: true,
    upstream: null,
    ahead: 0,
    behind: 0,
    files: [],
  });
});

test("parseNumstatZ parses normal, -z rename, and binary entries", () => {
  const out = ["12\t3\tsrc/app.ts", "0\t0\t", "old path.ts", "new path.ts", "-\t-\tassets/logo.png", ""].join("\0");

  const stats = parseNumstatZ(out);
  expect(stats.get("src/app.ts")).toEqual({ additions: 12, deletions: 3, binary: false });
  expect(stats.get("new path.ts")).toEqual({ additions: 0, deletions: 0, binary: false });
  expect(stats.get("assets/logo.png")).toEqual({ additions: null, deletions: null, binary: true });
  expect(stats.size).toBe(3);
});

test("parseNameStatusZ parses changes and renames", () => {
  expect(parseNameStatusZ("")).toEqual([]);
  expect(parseNameStatusZ(["M", "src/a b.ts", "R087", "old.ts", "new.ts", "D", "gone.ts", ""].join("\0"))).toEqual([
    { path: "src/a b.ts", origPath: null, kind: "modified" },
    { path: "new.ts", origPath: "old.ts", kind: "renamed" },
    { path: "gone.ts", origPath: null, kind: "deleted" },
  ]);
});

test("truncatePatch preserves UTF-8 boundaries and full lines", () => {
  const small = "line1\nline2\n";
  expect(truncatePatch(small, 1024)).toEqual({ patch: small, truncated: false });

  // Each "あ" is 3 bytes in UTF-8. Total: "a\n" (2) + "ああああ\n" (13) = 15 bytes.
  const multi = "a\nああああ\nbbbb\n";
  const cut = truncatePatch(multi, 9);
  expect(cut.truncated).toBe(true);
  expect(cut.patch).toBe("a\n");
  expect(cut.patch.includes("\uFFFD")).toBe(false);

  // Single long line with multi-byte UTF-8 chars and no trailing newline before limit
  const singleLine = "あいうえお";
  const cutLine = truncatePatch(singleLine, 7);
  expect(cutLine.truncated).toBe(true);
  expect(cutLine.patch).toBe("あい");
  expect(cutLine.patch.includes("\uFFFD")).toBe(false);
});

test("GET /git/status and /git/diff handle clean, staged, unstaged, MM, rename, delete, untracked, binary, worktree ahead, upstream, and security checks", async () => {
  const dir = mkdtempSync(join(tmpdir(), "hiramake-git-http-"));
  const worktreeRoot = join(dir, "worktrees");
  const remoteDir = join(dir, "remote.git");
  const repo = makeRepo(join(dir, "repo"));
  const outsideFile = join(dir, "secret.txt");
  writeFileSync(outsideFile, "top-secret\n");

  const names = ["wt-feature", "wt-removed"];
  const worktreeNames = { generate: Effect.sync(() => names.shift() ?? "fallback") };

  try {
    // Configure bare remote so upstream ahead/behind is real
    runGit(dir, "init", "--bare", "-q", remoteDir);
    runGit(repo, "remote", "add", "origin", remoteDir);
    runGit(repo, "push", "-q", "-u", "origin", "main");

    await Effect.gen(function* () {
      const client = yield* HttpApiClient.make(Api);

      // Unregistered path -> 404 WorktreeNotFound
      const notFound = yield* Effect.flip(client.getGitStatus({ query: { path: repo } }));
      expect(notFound._tag).toBe("WorktreeNotFound");

      yield* client.addProject({ payload: { cwd: repo } });

      // Clean project status
      const clean = yield* client.getGitStatus({ query: { path: repo } });
      expect(clean).toEqual({
        path: repo,
        branch: "main",
        headOid: expect.stringMatching(/^[0-9a-f]{40}$/),
        detached: false,
        upstream: "origin/main",
        ahead: 0,
        behind: 0,
        primaryBranch: "main",
        baseBranch: null,
        commitsAheadOfBase: 0,
        commitsBehindBase: 0,
        push: { remote: "origin", ahead: 0, behind: 0 },
        files: [],
        totalFiles: 0,
        filesTruncated: false,
      });

      // Create worktree and advance it by 2 commits vs main
      const wt = yield* client.createWorktree({ payload: { projectCwd: repo } });
      const wtRemoved = yield* client.createWorktree({ payload: { projectCwd: repo } });
      yield* client.removeWorktree({ query: { path: wtRemoved.path } });

      // Removed worktree -> 404 WorktreeNotFound
      const removedStatus = yield* Effect.flip(client.getGitStatus({ query: { path: wtRemoved.path } }));
      expect(removedStatus._tag).toBe("WorktreeNotFound");

      writeFileSync(join(wt.path, "c1.txt"), "one\n");
      runGit(wt.path, "add", "c1.txt");
      runGit(wt.path, "commit", "-q", "-m", "commit 1");
      writeFileSync(join(wt.path, "c2.txt"), "two\n");
      runGit(wt.path, "add", "c2.txt");
      runGit(wt.path, "commit", "-q", "-m", "commit 2");

      const wtAheadStatus = yield* client.getGitStatus({ query: { path: wt.path } });
      expect(wtAheadStatus.branch).toBe("wt-feature");
      expect(wtAheadStatus.primaryBranch).toBe("main");
      expect(wtAheadStatus.baseBranch).toBe("main");
      expect(wtAheadStatus.commitsAheadOfBase).toBe(2);
      expect(wtAheadStatus.commitsBehindBase).toBe(0);

      // Make dirty changes in wt:
      // 1) Staged addition
      writeFileSync(join(wt.path, "staged-new.txt"), "hello\nworld\n");
      runGit(wt.path, "add", "staged-new.txt");
      // 2) MM: staged + unstaged modification on tracked.txt
      writeFileSync(join(wt.path, "tracked.txt"), "line1\nstaged-edit\n");
      runGit(wt.path, "add", "tracked.txt");
      writeFileSync(join(wt.path, "tracked.txt"), "line1\nstaged-edit\nunstaged-edit\n");
      // 3) Staged rename
      runGit(wt.path, "mv", "rename-src.txt", "rename-dst.txt");
      // 4) Unstaged deletion
      rmSync(join(wt.path, "delete-me.txt"));
      // 5) Untracked text file
      writeFileSync(join(wt.path, "note.md"), "# Untracked\nline\n");
      // 6) Untracked binary file with NUL bytes
      writeFileSync(join(wt.path, "blob.bin"), Buffer.from([0x00, 0x01, 0x02, 0xff]));
      // 7) Untracked symlink escaping worktree
      symlinkSync(outsideFile, join(wt.path, "escape-link.txt"));

      const dirtyStatus = yield* client.getGitStatus({ query: { path: wt.path } });
      const byPath = new Map(dirtyStatus.files.map((f) => [f.path, f]));

      expect(byPath.get("staged-new.txt")).toEqual({
        path: "staged-new.txt",
        origPath: null,
        staged: "added",
        unstaged: null,
        stagedAdditions: 2,
        stagedDeletions: 0,
        unstagedAdditions: null,
        unstagedDeletions: null,
        binary: false,
      });
      expect(byPath.get("tracked.txt")).toEqual({
        path: "tracked.txt",
        origPath: null,
        staged: "modified",
        unstaged: "modified",
        stagedAdditions: 1,
        stagedDeletions: 1,
        unstagedAdditions: 1,
        unstagedDeletions: 0,
        binary: false,
      });
      expect(byPath.get("rename-dst.txt")).toEqual({
        path: "rename-dst.txt",
        origPath: "rename-src.txt",
        staged: "renamed",
        unstaged: null,
        stagedAdditions: 0,
        stagedDeletions: 0,
        unstagedAdditions: null,
        unstagedDeletions: null,
        binary: false,
      });
      expect(byPath.get("delete-me.txt")).toEqual({
        path: "delete-me.txt",
        origPath: null,
        staged: null,
        unstaged: "deleted",
        stagedAdditions: null,
        stagedDeletions: null,
        unstagedAdditions: 0,
        unstagedDeletions: 1,
        binary: false,
      });
      expect(byPath.get("note.md")).toEqual({
        path: "note.md",
        origPath: null,
        staged: null,
        unstaged: "untracked",
        stagedAdditions: null,
        stagedDeletions: null,
        unstagedAdditions: 2,
        unstagedDeletions: 0,
        binary: false,
      });
      expect(byPath.get("blob.bin")).toEqual({
        path: "blob.bin",
        origPath: null,
        staged: null,
        unstaged: "untracked",
        stagedAdditions: null,
        stagedDeletions: null,
        unstagedAdditions: null,
        unstagedDeletions: null,
        binary: true,
      });

      // Diffs across staged, unstaged, untracked, and binary
      const stagedDiff = yield* client.getGitDiff({
        query: { path: wt.path, file: "tracked.txt", scope: "staged" },
      });
      expect(stagedDiff.binary).toBe(false);
      expect(stagedDiff.truncated).toBe(false);
      expect(stagedDiff.patch).toContain("+staged-edit");
      expect(stagedDiff.patch).not.toContain("+unstaged-edit");

      const unstagedDiff = yield* client.getGitDiff({
        query: { path: wt.path, file: "tracked.txt", scope: "unstaged" },
      });
      expect(unstagedDiff.patch).toContain("+unstaged-edit");

      const untrackedDiff = yield* client.getGitDiff({
        query: { path: wt.path, file: "note.md", scope: "untracked" },
      });
      expect(untrackedDiff.binary).toBe(false);
      expect(untrackedDiff.patch).toContain("+# Untracked");

      const binaryDiff = yield* client.getGitDiff({
        query: { path: wt.path, file: "blob.bin", scope: "untracked" },
      });
      expect(binaryDiff.binary).toBe(true);
      expect(binaryDiff.patch).toContain("Binary files");

      // Disappeared untracked file returns empty diff cleanly instead of crashing
      const missingUntracked = yield* client.getGitDiff({
        query: { path: wt.path, file: "vanished.txt", scope: "untracked" },
      });
      expect(missingUntracked.patch).toBe("");

      // Path traversal / absolute path / escaping symlink -> 400 InvalidGitFilePath
      const traversal = yield* Effect.flip(
        client.getGitDiff({ query: { path: wt.path, file: "../secret.txt", scope: "untracked" } }),
      );
      expect(traversal._tag).toBe("InvalidGitFilePath");

      const absPath = yield* Effect.flip(
        client.getGitDiff({ query: { path: wt.path, file: outsideFile, scope: "untracked" } }),
      );
      expect(absPath._tag).toBe("InvalidGitFilePath");

      const escapedSymlink = yield* Effect.flip(
        client.getGitDiff({ query: { path: wt.path, file: "escape-link.txt", scope: "untracked" } }),
      );
      expect(escapedSymlink._tag).toBe("InvalidGitFilePath");

      // Upstream ahead/behind on project root: push one commit from another clone, commit locally
      const peerClone = join(dir, "peer");
      runGit(dir, "clone", "-q", remoteDir, peerClone);
      runGit(peerClone, "config", "user.email", "peer@example.com");
      runGit(peerClone, "config", "user.name", "Peer");
      runGit(peerClone, "config", "commit.gpgsign", "false");
      writeFileSync(join(peerClone, "peer.txt"), "peer\n");
      runGit(peerClone, "add", "peer.txt");
      runGit(peerClone, "commit", "-q", "-m", "peer commit");
      runGit(peerClone, "push", "-q", "origin", "main");
      runGit(repo, "fetch", "-q", "origin");

      writeFileSync(join(repo, "local1.txt"), "1\n");
      runGit(repo, "add", "local1.txt");
      runGit(repo, "commit", "-q", "-m", "local 1");
      writeFileSync(join(repo, "local2.txt"), "2\n");
      runGit(repo, "add", "local2.txt");
      runGit(repo, "commit", "-q", "-m", "local 2");

      const rootAb = yield* client.getGitStatus({ query: { path: repo } });
      expect(rootAb.upstream).toBe("origin/main");
      expect(rootAb.ahead).toBe(2);
      expect(rootAb.behind).toBe(1);

      // GIT_OPTIONAL_LOCKS=0: read-only status and diff succeed even when .git/index.lock exists
      writeFileSync(join(repo, "tracked.txt"), "line1\nlock-test\n");
      const indexLock = join(repo, ".git", "index.lock");
      writeFileSync(indexLock, "locked");
      try {
        const lockedStatus = yield* client.getGitStatus({ query: { path: repo } });
        expect(lockedStatus.files.map((f) => f.path)).toContain("tracked.txt");
        const lockedDiff = yield* client.getGitDiff({
          query: { path: repo, file: "tracked.txt", scope: "unstaged" },
        });
        expect(lockedDiff.patch).toContain("+lock-test");
      } finally {
        rmSync(indexLock, { force: true });
      }
    }).pipe(Effect.scoped, Effect.provide(makeTestLive(worktreeRoot, { worktreeNames })), Effect.runPromise);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test("a worktree remembers its base branch, and /git/branch compares it with where it left that branch", async () => {
  const dir = mkdtempSync(join(tmpdir(), "hiramake-git-branch-"));
  const repo = makeRepo(join(dir, "repo"));
  const lines = (last: string) => ["1", "2", "3", "4", "5", "6", last, ""].join("\n");
  writeFileSync(join(repo, "rename-src.txt"), lines("7"));
  runGit(repo, "commit", "-q", "-am", "lines");
  runGit(repo, "switch", "-q", "-c", "develop");

  try {
    await Effect.gen(function* () {
      const client = yield* HttpApiClient.make(Api);
      yield* client.addProject({ payload: { cwd: repo } });
      const { path, branch } = yield* client.createWorktree({ payload: { projectCwd: repo } });
      const query = { path };
      expect(runGit(repo, "config", "--get", `branch.${branch}.hiramake-base`)).toBe("develop");

      // Neither what the project has checked out, nor commits made there since, changes the comparison.
      writeFileSync(join(repo, "only-on-develop.txt"), "x\n");
      runGit(repo, "add", ".");
      runGit(repo, "commit", "-q", "-m", "develop moves on");
      runGit(repo, "switch", "-q", "main");
      // The record follows a rename of the branch.
      runGit(path, "branch", "-m", "feat/renamed");

      expect(yield* client.getGitBranchChanges({ query })).toEqual({
        path,
        baseBranch: "develop",
        files: [],
        totalFiles: 0,
        filesTruncated: false,
      });

      writeFileSync(join(path, "tracked.txt"), "line1\ncommitted\n");
      runGit(path, "mv", "rename-src.txt", "rename-dst.txt");
      writeFileSync(join(path, "rename-dst.txt"), lines("seven"));
      runGit(path, "add", ".");
      runGit(path, "commit", "-q", "-m", "work");
      writeFileSync(join(path, "tracked.txt"), "line1\ncommitted\nuncommitted\n");
      rmSync(join(path, "delete-me.txt"));
      writeFileSync(join(path, "note.md"), "a\nb\n");

      const status = yield* client.getGitStatus({ query });
      expect(status).toMatchObject({
        branch: "feat/renamed",
        baseBranch: "develop",
        commitsAheadOfBase: 1,
        commitsBehindBase: 1,
      });

      const changes = yield* client.getGitBranchChanges({ query });
      const file = { origPath: null, binary: false };
      expect([...changes.files].sort((a, b) => a.path.localeCompare(b.path))).toEqual([
        { ...file, path: "delete-me.txt", kind: "deleted", additions: 0, deletions: 1 },
        { ...file, path: "note.md", kind: "untracked", additions: 2, deletions: 0 },
        { ...file, path: "rename-dst.txt", origPath: "rename-src.txt", kind: "renamed", additions: 1, deletions: 1 },
        { ...file, path: "tracked.txt", kind: "modified", additions: 2, deletions: 1 },
      ]);

      const tracked = yield* client.getGitDiff({ query: { path, file: "tracked.txt", scope: "branch" } });
      expect(tracked.scope).toBe("branch");
      expect(tracked.patch).toContain("+committed");
      expect(tracked.patch).toContain("+uncommitted");
      const renamed = yield* client.getGitDiff({
        query: { path, file: "rename-dst.txt", origPath: "rename-src.txt", scope: "branch" },
      });
      expect(renamed.patch).toContain("rename from rename-src.txt");
      expect(renamed.patch).toContain("-7\n+seven");
      expect(renamed.patch).not.toContain("+1\n");
      const outside = { path, file: "tracked.txt", origPath: "../secret.txt", scope: "branch" } as const;
      expect((yield* Effect.flip(client.getGitDiff({ query: outside })))._tag).toBe("InvalidGitFilePath");

      // A branch made inside the worktree has no record of its own, so the worktree's counts.
      runGit(path, "branch", "-m", "feat/renamed", branch);
      runGit(path, "switch", "-q", "-c", "second");
      expect((yield* client.getGitBranchChanges({ query })).baseBranch).toBe("develop");

      // The base branch is gone: there is nothing to compare with.
      runGit(repo, "branch", "-D", "develop");
      expect((yield* client.getGitStatus({ query })).baseBranch).toBeNull();
      expect((yield* Effect.flip(client.getGitBranchChanges({ query })))._tag).toBe("GitCommandFailed");

      // Neither a project's own folder nor a worktree made from a detached HEAD has a base branch.
      runGit(repo, "switch", "-q", "--detach");
      const detached = yield* client.createWorktree({ payload: { projectCwd: repo } });
      for (const cwd of [repo, detached.path]) {
        expect((yield* client.getGitStatus({ query: { path: cwd } })).baseBranch).toBeNull();
        expect((yield* Effect.flip(client.getGitBranchChanges({ query: { path: cwd } })))._tag).toBe(
          "BaseBranchNotFound",
        );
      }
    }).pipe(Effect.scoped, Effect.provide(makeTestLive(join(dir, "worktrees"))), Effect.runPromise);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test("Git.status truncates file entries when exceeding maxFiles and GitService bounds concurrency", async () => {
  const dir = mkdtempSync(join(tmpdir(), "hiramake-git-limit-"));
  const worktreeRoot = join(dir, "worktrees");
  const repo = makeRepo(join(dir, "repo"));
  writeFileSync(join(repo, "u1.txt"), "1\n");
  writeFileSync(join(repo, "u2.txt"), "2\n");
  writeFileSync(join(repo, "u3.txt"), "3\n");
  writeFileSync(join(repo, "tracked.txt"), "changed\n");

  try {
    await Effect.gen(function* () {
      const git = yield* Git;
      const truncated = yield* git.status(repo, { maxFiles: 2 });
      expect(truncated.files).toHaveLength(2);
      expect(truncated.totalFiles).toBe(4);
      expect(truncated.filesTruncated).toBe(true);
    }).pipe(Effect.provide(Git.layer.pipe(Layer.provide(BunServices.layer))), Effect.runPromise);

    await Effect.gen(function* () {
      const client = yield* HttpApiClient.make(Api);
      yield* client.addProject({ payload: { cwd: repo } });
      const [s1, s2, d1] = yield* Effect.all(
        [
          client.getGitStatus({ query: { path: repo } }),
          client.getGitStatus({ query: { path: repo } }),
          client.getGitDiff({ query: { path: repo, file: "tracked.txt", scope: "unstaged" } }),
        ],
        { concurrency: "unbounded" },
      );
      expect(s1.totalFiles).toBe(4);
      expect(s2.totalFiles).toBe(4);
      expect(d1.patch).toContain("+changed");
    }).pipe(Effect.scoped, Effect.provide(makeTestLive(worktreeRoot, { gitConcurrencyLimit: 1 })), Effect.runPromise);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test("GET /git/files finds tracked and untracked files and their folders, without ignored or deleted ones", async () => {
  const dir = mkdtempSync(join(tmpdir(), "hiramake-git-files-"));
  const repo = makeRepo(join(dir, "repo"));
  mkdirSync(join(repo, "src/deep"), { recursive: true });
  writeFileSync(join(repo, "src/deep/design notes.md"), "x\n");
  writeFileSync(join(repo, "src/日本語.ts"), "x\n");
  writeFileSync(join(repo, ".gitignore"), "ignored.txt\n");
  writeFileSync(join(repo, "ignored.txt"), "x\n");
  rmSync(join(repo, "delete-me.txt"));

  try {
    await Effect.gen(function* () {
      const client = yield* HttpApiClient.make(Api);
      const search = (query: string) =>
        client
          .searchFiles({ query: { path: repo, query } })
          .pipe(Effect.map(({ entries }) => entries.map((entry) => `${entry.kind} ${entry.path}`)));
      const notFound = yield* Effect.flip(search(""));
      expect(notFound._tag).toBe("WorktreeNotFound");

      yield* client.addProject({ payload: { cwd: repo } });
      expect(yield* search("")).toEqual([
        "directory src",
        "file .gitignore",
        "file rename-src.txt",
        "file tracked.txt",
        "directory src/deep",
        "file src/日本語.ts",
        "file src/deep/design notes.md",
      ]);
      expect(yield* search("notes")).toEqual(["file src/deep/design notes.md"]);
      expect(yield* search("日本")).toEqual(["file src/日本語.ts"]);
      expect(yield* search("ignored.txt")).toEqual([]);
      expect(yield* search("delete-me")).toEqual([]);
    }).pipe(Effect.scoped, Effect.provide(makeTestLive(join(dir, "worktrees"))), Effect.runPromise);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test("GET /git/tree lists the worktree's files, and /git/file reads one inside it", async () => {
  const dir = mkdtempSync(join(tmpdir(), "hiramake-git-read-"));
  const repo = makeRepo(join(dir, "repo"));
  writeFileSync(join(repo, ".gitignore"), "ignored.txt\n");
  writeFileSync(join(repo, "ignored.txt"), "x\n");
  rmSync(join(repo, "delete-me.txt"));
  makeRepo(join(repo, "nested"));
  writeFileSync(join(repo, "日本語.md"), "# 見出し\n");
  writeFileSync(join(repo, "blob.bin"), Buffer.from([0x00, 0x01, 0xff]));
  writeFileSync(join(repo, "big.txt"), "あいう\n".repeat(80_000));
  writeFileSync(join(dir, "secret.txt"), "top-secret\n");
  symlinkSync(join(dir, "secret.txt"), join(repo, "escape-link.txt"));

  try {
    await Effect.gen(function* () {
      const client = yield* HttpApiClient.make(Api);
      const read = (file: string) => client.readFile({ query: { path: repo, file } });
      expect((yield* Effect.flip(client.listFiles({ query: { path: repo } })))._tag).toBe("WorktreeNotFound");
      expect((yield* Effect.flip(read("tracked.txt")))._tag).toBe("WorktreeNotFound");

      yield* client.addProject({ payload: { cwd: repo } });
      const { files } = yield* client.listFiles({ query: { path: repo } });
      expect([...files].sort()).toEqual([
        ".gitignore",
        "big.txt",
        "blob.bin",
        "escape-link.txt",
        "rename-src.txt",
        "tracked.txt",
        "日本語.md",
      ]);

      expect(yield* read("日本語.md")).toEqual({
        path: repo,
        file: "日本語.md",
        content: "# 見出し\n",
        binary: false,
        truncated: false,
      });
      expect(yield* read("blob.bin")).toMatchObject({ content: "", binary: true, truncated: false });

      const big = yield* read("big.txt");
      expect(big.truncated).toBe(true);
      expect(Buffer.byteLength(big.content)).toBeLessThanOrEqual(MAX_FILE_BYTES);
      expect(big.content.endsWith("あいう\n")).toBe(true);

      expect((yield* Effect.flip(read("delete-me.txt")))._tag).toBe("FileNotFound");
      expect((yield* Effect.flip(read("nested")))._tag).toBe("FileReadFailed");
      for (const file of ["../secret.txt", join(dir, "secret.txt"), "escape-link.txt"]) {
        expect((yield* Effect.flip(read(file)))._tag).toBe("InvalidGitFilePath");
      }
    }).pipe(Effect.scoped, Effect.provide(makeTestLive(join(dir, "worktrees"))), Effect.runPromise);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test("POST /git/pull-primary answers before the remote does", async () => {
  const dir = mkdtempSync(join(tmpdir(), "hiramake-git-pull-"));
  const repo = makeRepo(join(dir, "repo"));
  const ssh = join(dir, "ssh.sh");
  writeFileSync(ssh, "#!/bin/sh\nexec sleep 60\n");
  chmodSync(ssh, 0o755);
  runGit(repo, "remote", "add", "origin", "ssh://test/repo.git");
  runGit(repo, "update-ref", "refs/remotes/origin/main", "HEAD");
  runGit(repo, "config", "ssh.variant", "ssh");
  runGit(repo, "config", "core.sshCommand", ssh);

  try {
    await Effect.gen(function* () {
      const client = yield* HttpApiClient.make(Api);
      yield* client.addProject({ payload: { cwd: repo } });
      // More than the connections a page has.
      for (let i = 0; i < 10; i++) yield* client.pullPrimaryBranches();
    }).pipe(Effect.scoped, Effect.provide(makeTestLive(join(dir, "worktrees"))), Effect.runPromise);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

/** Runs `use` with the `Git` service on a repository of its own. */
const withGit = async (use: (git: typeof Git.Service, repo: string) => Effect.Effect<void, unknown>) => {
  const dir = mkdtempSync(join(tmpdir(), "hiramake-git-service-"));
  try {
    const repo = makeRepo(join(dir, "repo"));
    await Effect.flatMap(Git, (git) => use(git, repo)).pipe(
      Effect.provide(Git.layer.pipe(Layer.provide(BunServices.layer))),
      Effect.runPromise,
    );
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
};

test("currentBranch is the branch's name also where a tag has the same, and none for a detached HEAD", () =>
  withGit((git, repo) =>
    Effect.gen(function* () {
      runGit(repo, "tag", "main");
      expect(yield* git.currentBranch(repo)).toBe("main");
      runGit(repo, "checkout", "-q", "--detach");
      expect(yield* git.currentBranch(repo)).toBeUndefined();
    }),
  ));

test("a conflict is in the status however many other changes there are", () =>
  withGit((git, repo) =>
    Effect.gen(function* () {
      runGit(repo, "switch", "-q", "-c", "other");
      writeFileSync(join(repo, "tracked.txt"), "theirs\n");
      writeFileSync(join(repo, "a1.txt"), "1\n");
      writeFileSync(join(repo, "a2.txt"), "2\n");
      runGit(repo, "add", ".");
      runGit(repo, "commit", "-q", "-m", "theirs");
      runGit(repo, "switch", "-q", "main");
      writeFileSync(join(repo, "tracked.txt"), "ours\n");
      runGit(repo, "commit", "-q", "-am", "ours");
      expect(() => runGit(repo, "merge", "other")).toThrow();

      const { files, totalFiles, filesTruncated } = yield* git.status(repo, { maxFiles: 2 });
      expect(files.map(({ path, unstaged }) => [path, unstaged])).toEqual([
        ["tracked.txt", "conflicted"],
        ["a1.txt", null],
      ]);
      expect([totalFiles, filesTruncated]).toEqual([3, true]);
    }),
  ));

test("diff takes a file's name as it is, and fails for a repository inside the repository", () =>
  withGit((git, repo) =>
    Effect.gen(function* () {
      const files = ["app/[id]/page.ts", "app/i/page.ts", ":notes.txt"];
      mkdirSync(join(repo, "app/[id]"), { recursive: true });
      mkdirSync(join(repo, "app/i"));
      for (const file of files) writeFileSync(join(repo, file), "one\n");
      runGit(repo, "add", "-A");
      runGit(repo, "commit", "-q", "-m", "files");
      for (const file of files) writeFileSync(join(repo, file), `changed ${file}\n`);
      for (const file of files) {
        const { patch } = yield* git.diff({ cwd: repo, file, scope: "unstaged" });
        expect(patch.match(/^\+changed .*$/gm)).toEqual([`+changed ${file}`]);
      }

      makeRepo(join(repo, "nested"));
      expect((yield* Effect.flip(git.diff({ cwd: repo, file: "nested/", scope: "untracked" })))._tag).toBe("GitError");
      writeFileSync(join(repo, "empty.txt"), "");
      expect((yield* git.diff({ cwd: repo, file: "empty.txt", scope: "untracked" })).patch).toContain("new file mode");
    }),
  ));
