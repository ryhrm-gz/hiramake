import { expect, test } from "bun:test";
import {
  chmodSync,
  existsSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  rmSync,
  statSync,
  symlinkSync,
  writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { BunServices } from "@effect/platform-bun";
import { Effect, Layer, Schedule } from "effect";
import { HttpClient } from "effect/http";
import { HttpApiClient } from "effect/http-api";
import { Api } from "@hiramake/protocol";
import { decodeTruncated, Git, parseChangesZ, parseNumstatZ, parsePorcelainV2Status } from "../src/git/Git";
import { MAX_FILE_BYTES, MAX_IMAGE_BYTES } from "../src/git/GitService";
import { WorktreeNameGenerator } from "../src/repositories/WorktreeService";
import { git as runGit, initRepo, setUser } from "./repo";
import { testServer } from "./server";

const makeRepo = (path: string) => {
  initRepo(path);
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
      },
      {
        path: "new name.ts",
        origPath: "old name.ts",
        staged: "renamed",
        unstaged: null,
      },
      {
        path: "conflict file.ts",
        origPath: null,
        staged: null,
        unstaged: "conflicted",
      },
      {
        path: "untracked with spaces.txt",
        origPath: null,
        staged: null,
        unstaged: "untracked",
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

test("parseChangesZ joins how files changed with the lines of each", () => {
  expect(parseChangesZ("")).toEqual([]);
  const raw = (status: string) => `:100644 100644 abc1234 def5678 ${status}`;
  const changes = [raw("M"), "src/a b.ts", raw("R087"), "old.ts", "new.ts", raw("D"), "gone.png", raw("T"), "link"];
  const lines = ["12\t3\tsrc/a b.ts", "1\t0\t", "old.ts", "new.ts", "-\t-\tgone.png", ""];
  expect(parseChangesZ([...changes, ...lines].join("\0"))).toEqual([
    { path: "src/a b.ts", origPath: null, kind: "modified", additions: 12, deletions: 3, binary: false },
    { path: "new.ts", origPath: "old.ts", kind: "renamed", additions: 1, deletions: 0, binary: false },
    { path: "gone.png", origPath: null, kind: "deleted", additions: null, deletions: null, binary: true },
    { path: "link", origPath: null, kind: "typechange", additions: null, deletions: null, binary: false },
  ]);
});

test("decodeTruncated preserves UTF-8 boundaries and full lines", () => {
  const small = "line1\nline2\n";
  expect(decodeTruncated(Buffer.from(small), 1024)).toEqual({ text: small, truncated: false });

  // Each "あ" is 3 bytes in UTF-8. Total: "a\n" (2) + "ああああ\n" (13) = 15 bytes.
  const multi = "a\nああああ\nbbbb\n";
  const cut = decodeTruncated(Buffer.from(multi), 9);
  expect(cut.truncated).toBe(true);
  expect(cut.text).toBe("a\n");

  // Single long line with multi-byte UTF-8 chars and no trailing newline before limit
  const singleLine = "あいうえお";
  const cutLine = decodeTruncated(Buffer.from(singleLine), 7);
  expect(cutLine.truncated).toBe(true);
  expect(cutLine.text).toBe("あい");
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
    runGit(dir, "init", "--bare", "-q", "-b", "main", remoteDir);
    runGit(repo, "remote", "add", "origin", remoteDir);
    runGit(repo, "push", "-q", "-u", "origin", "main");

    await Effect.gen(function* () {
      const client = yield* HttpApiClient.make(Api);

      const notFound = yield* Effect.flip(client.getGitStatus({ query: { path: repo } }));
      expect(notFound._tag).toBe("WorktreeNotFound");

      yield* client.addRepository({ payload: { cwd: repo } });

      const clean = yield* client.getGitStatus({ query: { path: repo } });
      expect(clean).toEqual({
        path: repo,
        branch: "main",
        headOid: expect.stringMatching(/^[0-9a-f]{40}$/),
        detached: false,
        upstream: "origin/main",
        ahead: 0,
        behind: 0,
        baseBranch: null,
        commitsAheadOfBase: 0,
        commitsBehindBase: 0,
        conflictsWithBase: false,
        push: { remote: "origin", ahead: 0, behind: 0 },
        files: [],
        totalFiles: 0,
        filesTruncated: false,
      });

      // Create worktree and advance it by 2 commits vs main
      const wt = yield* client.createWorktree({ payload: { repositoryCwd: repo } });
      const wtRemoved = yield* client.createWorktree({ payload: { repositoryCwd: repo } });
      yield* client.removeWorktree({ query: { path: wtRemoved.path } });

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

      // Of what is staged and what is not alike
      const uncommittedDiff = yield* client.getGitDiff({
        query: { path: wt.path, file: "tracked.txt", scope: "uncommitted" },
      });
      expect(uncommittedDiff.binary).toBe(false);
      expect(uncommittedDiff.truncated).toBe(false);
      expect(uncommittedDiff.patch).toContain("+staged-edit");
      expect(uncommittedDiff.patch).toContain("+unstaged-edit");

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

      // Upstream ahead/behind on repository root: push one commit from another clone, commit locally
      const peerClone = join(dir, "peer");
      runGit(dir, "clone", "-q", remoteDir, peerClone);
      setUser(peerClone);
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
    }).pipe(
      Effect.scoped,
      Effect.provide(
        testServer({ worktreeRoot }).pipe(Layer.provide(Layer.succeed(WorktreeNameGenerator, worktreeNames))),
      ),
      Effect.runPromise,
    );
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
      yield* client.addRepository({ payload: { cwd: repo } });
      const { path, branch } = yield* client.createWorktree({ payload: { repositoryCwd: repo } });
      const query = { path };
      expect(runGit(repo, "config", "--get", `branch.${branch}.hiramake-base`)).toBe("develop");

      // Neither what the repository has checked out, nor commits made there since, changes the comparison.
      writeFileSync(join(repo, "only-on-develop.txt"), "x\n");
      runGit(repo, "add", ".");
      runGit(repo, "commit", "-q", "-m", "develop moves on");
      runGit(repo, "switch", "-q", "main");
      // The record follows a rename of the branch.
      runGit(path, "branch", "-m", "feat/renamed");

      expect(yield* client.getGitBranchChanges({ query })).toEqual({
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

      // Neither a repository's own folder nor a worktree made from a detached HEAD has a base branch.
      runGit(repo, "switch", "-q", "--detach");
      const detached = yield* client.createWorktree({ payload: { repositoryCwd: repo } });
      for (const cwd of [repo, detached.path]) {
        expect((yield* client.getGitStatus({ query: { path: cwd } })).baseBranch).toBeNull();
        expect((yield* Effect.flip(client.getGitBranchChanges({ query: { path: cwd } })))._tag).toBe(
          "BaseBranchNotFound",
        );
      }
    }).pipe(Effect.scoped, Effect.provide(testServer({ worktreeRoot: join(dir, "worktrees") })), Effect.runPromise);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test("Git.status truncates file entries when exceeding maxFiles", async () => {
  const dir = mkdtempSync(join(tmpdir(), "hiramake-git-limit-"));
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

      yield* client.addRepository({ payload: { cwd: repo } });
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
    }).pipe(Effect.scoped, Effect.provide(testServer({ worktreeRoot: join(dir, "worktrees") })), Effect.runPromise);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test("the env files that git ignores are among the files and found, and all else that it ignores is outside", async () => {
  const dir = mkdtempSync(join(tmpdir(), "hiramake-git-env-"));
  const repo = makeRepo(join(dir, "repo"));
  writeFileSync(join(repo, ".gitignore"), "node_modules\n.env*\n.dev.vars*\n*.log\n");
  const envFiles = [".dev.vars", ".env", ".env.local", "apps/api/.dev.vars.staging", "apps/web/.env"];
  for (const file of [...envFiles, ".envoy", "debug.log", "node_modules/pkg/.env", "apps/venv/.env/bin/python"]) {
    mkdirSync(dirname(join(repo, file)), { recursive: true });
    writeFileSync(join(repo, file), "A=1\n");
  }

  try {
    await Effect.gen(function* () {
      const client = yield* HttpApiClient.make(Api);
      yield* client.addRepository({ payload: { cwd: repo } });

      const { files, outside } = yield* client.listFiles({ query: { path: repo } });
      expect([...files].sort()).toEqual(
        [...envFiles, ".gitignore", "delete-me.txt", "rename-src.txt", "tracked.txt"].sort(),
      );
      expect(outside).toEqual(expect.arrayContaining([".envoy", "apps/venv/.env/", "debug.log", "node_modules/"]));
      // What is in an ignored folder is not gone through
      expect(outside.filter((path) => path.startsWith("node_modules/"))).toEqual(["node_modules/"]);
      // A folder is not outside for having only ignored files in it, if an env file is among them
      expect(outside.filter((path) => [...envFiles, "apps/", "apps/api/", "apps/web/"].includes(path))).toEqual([]);
      const { entries } = yield* client.searchFiles({ query: { path: repo, query: ".dev.vars" } });
      expect(entries.map((entry) => entry.path)).toEqual([".dev.vars", "apps/api/.dev.vars.staging"]);
      expect((yield* client.readFile({ query: { path: repo, file: "apps/web/.env" } })).content).toBe("A=1\n");
    }).pipe(Effect.scoped, Effect.provide(testServer({ worktreeRoot: join(dir, "worktrees") })), Effect.runPromise);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test("GET /git/folder lists what is right in a folder that git ignores, and nothing outside the worktree", async () => {
  const dir = mkdtempSync(join(tmpdir(), "hiramake-git-folder-"));
  const repo = makeRepo(join(dir, "repo"));
  writeFileSync(join(repo, ".gitignore"), "node_modules\n");
  mkdirSync(join(repo, "node_modules/effect/src"), { recursive: true });
  mkdirSync(join(repo, "node_modules/empty"));
  writeFileSync(join(repo, "node_modules/effect/package.json"), "{}\n");
  symlinkSync(join(repo, "node_modules/effect"), join(repo, "node_modules/linked"));
  symlinkSync(join(repo, "gone"), join(repo, "node_modules/broken"));
  symlinkSync(dir, join(repo, "node_modules/escape"));
  symlinkSync(repo, join(repo, "node_modules/root"));
  makeRepo(join(repo, "nested"));

  try {
    await Effect.gen(function* () {
      const client = yield* HttpApiClient.make(Api);
      const list = (folder: string) =>
        client
          .listFolder({ query: { path: repo, folder } })
          .pipe(Effect.map(({ entries }) => entries.map(({ kind, path }) => `${kind} ${path}`).sort()));
      const refused = (folder: string) => Effect.map(Effect.flip(list(folder)), (err) => err._tag);
      expect(yield* refused("node_modules")).toBe("WorktreeNotFound");

      yield* client.addRepository({ payload: { cwd: repo } });
      expect(yield* list("node_modules")).toEqual([
        "directory node_modules/effect",
        "directory node_modules/empty",
        "directory node_modules/escape",
        "directory node_modules/linked",
        "directory node_modules/root",
        "file node_modules/broken",
      ]);
      // A linked folder keeps the path that the user took to it
      expect(yield* list("node_modules/linked/")).toEqual([
        "directory node_modules/linked/src",
        "file node_modules/linked/package.json",
      ]);
      expect(yield* list("node_modules/empty")).toEqual([]);
      expect(yield* list("nested")).toEqual([
        "file nested/delete-me.txt",
        "file nested/rename-src.txt",
        "file nested/tracked.txt",
      ]);

      expect(yield* refused("node_modules/gone")).toBe("FileNotFound");
      expect(yield* refused("node_modules/effect/package.json")).toBe("FileReadFailed");
      for (const folder of [".", "..", dir, "node_modules/escape", "node_modules/root", "node_modules/../.."]) {
        expect(yield* refused(folder)).toBe("InvalidGitFilePath");
      }
    }).pipe(Effect.scoped, Effect.provide(testServer({ worktreeRoot: join(dir, "worktrees") })), Effect.runPromise);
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
  writeFileSync(join(repo, "logo.PNG"), Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x00]));
  writeFileSync(join(repo, "pointer.png"), "version 1\n");
  writeFileSync(join(repo, "large.png"), Buffer.alloc(MAX_IMAGE_BYTES + 1));
  writeFileSync(join(repo, "big.txt"), "あいう\n".repeat(80_000));
  writeFileSync(join(dir, "secret.txt"), "top-secret\n");
  symlinkSync(join(dir, "secret.txt"), join(repo, "escape-link.txt"));

  try {
    await Effect.gen(function* () {
      const client = yield* HttpApiClient.make(Api);
      const read = (file: string) => client.readFile({ query: { path: repo, file } });
      expect((yield* Effect.flip(client.listFiles({ query: { path: repo } })))._tag).toBe("WorktreeNotFound");
      expect((yield* Effect.flip(read("tracked.txt")))._tag).toBe("WorktreeNotFound");

      yield* client.addRepository({ payload: { cwd: repo } });
      const { files, outside } = yield* client.listFiles({ query: { path: repo } });
      // The other repository is no file of this one
      expect([...outside].sort()).toEqual(["ignored.txt", "nested/"]);
      expect([...files].sort()).toEqual([
        ".gitignore",
        "big.txt",
        "blob.bin",
        "escape-link.txt",
        "large.png",
        "logo.PNG",
        "pointer.png",
        "rename-src.txt",
        "tracked.txt",
        "日本語.md",
      ]);

      expect(yield* read("日本語.md")).toEqual({
        file: "日本語.md",
        content: "# 見出し\n",
        binary: false,
        truncated: false,
        image: null,
      });
      expect(yield* read("blob.bin")).toMatchObject({ content: "", binary: true, truncated: false, image: null });
      expect(yield* read("logo.PNG")).toMatchObject({
        content: "",
        binary: true,
        image: "data:image/png;base64,iVBORwA=",
      });
      // What git-lfs leaves in the place of an image is text.
      expect(yield* read("pointer.png")).toMatchObject({ content: "version 1\n", binary: false, image: null });
      expect(yield* read("large.png")).toMatchObject({ binary: true, image: null });

      const big = yield* read("big.txt");
      expect(big.truncated).toBe(true);
      expect(Buffer.byteLength(big.content)).toBeLessThanOrEqual(MAX_FILE_BYTES);
      expect(big.content.endsWith("あいう\n")).toBe(true);

      // Medium raster images skip base64 inlining and report imageSize + imageVersion for `/git/file-raw`.
      const mediumPng = Buffer.alloc(40 * 1024);
      Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x00]).copy(mediumPng);
      writeFileSync(join(repo, "medium.png"), mediumPng);
      const medium = yield* read("medium.png");
      expect(medium).toEqual({
        file: "medium.png",
        content: "",
        binary: true,
        truncated: false,
        image: null,
        imageSize: mediumPng.length,
        imageVersion: expect.stringMatching(new RegExp(`^${mediumPng.length}-\\d+$`)),
      });
      const http = yield* HttpClient.HttpClient;
      const rawRes = yield* http.get(
        `/git/file-raw?path=${encodeURIComponent(repo)}&file=${encodeURIComponent("medium.png")}&v=${encodeURIComponent(medium.imageVersion!)}`,
      );
      expect(rawRes.status).toBe(200);
      expect(rawRes.headers["content-type"]).toBe("image/png");
      expect(new Uint8Array(yield* rawRes.arrayBuffer)).toEqual(new Uint8Array(mediumPng));

      expect((yield* Effect.flip(read("delete-me.txt")))._tag).toBe("FileNotFound");
      expect((yield* Effect.flip(read("nested")))._tag).toBe("FileReadFailed");
      for (const file of ["../secret.txt", join(dir, "secret.txt"), "escape-link.txt"]) {
        expect((yield* Effect.flip(read(file)))._tag).toBe("InvalidGitFilePath");
      }
    }).pipe(Effect.scoped, Effect.provide(testServer({ worktreeRoot: join(dir, "worktrees") })), Effect.runPromise);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test("POST /git/pull-main-worktrees answers before the remote does", async () => {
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
      yield* client.addRepository({ payload: { cwd: repo } });
      // More than the connections a page has.
      for (let i = 0; i < 10; i++) yield* client.pullMainWorktrees();
    }).pipe(Effect.scoped, Effect.provide(testServer({ worktreeRoot: join(dir, "worktrees") })), Effect.runPromise);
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

test("whether a working tree differs from a commit is known without the files", () =>
  withGit(
    Effect.fnUntraced(function* (git, repo) {
      const start = yield* git.head(repo);
      const isChanged = git.hasChangesSince(repo, start);
      expect(yield* isChanged).toBe(false);
      // Written anew with what it had.
      writeFileSync(join(repo, "tracked.txt"), "line1\nline2\n");
      expect(yield* isChanged).toBe(false);
      writeFileSync(join(repo, "new.txt"), "new\n");
      expect(yield* isChanged).toBe(true);
      runGit(repo, "add", ".");
      expect(yield* isChanged).toBe(true);
      runGit(repo, "commit", "-q", "-m", "new");
      expect(yield* isChanged).toBe(true);
      // That undoes the commit, though it is not committed.
      rmSync(join(repo, "new.txt"));
      expect(yield* isChanged).toBe(false);
      expect((yield* Effect.flip(git.hasChangesSince(repo, "nowhere")))._tag).toBe("GitError");
    }),
  ));

test("what a worktree only took in was not committed in it, whichever way it came", () =>
  withGit((git, repo) =>
    Effect.gen(function* () {
      const path = join(repo, "..", "worktree");
      const later = () => runGit(repo, "commit", "-q", "--allow-empty", "-m", "later");
      yield* git.addWorktree({ repoCwd: repo, path, branch: "feat", baseBranch: "main" });
      later();
      runGit(path, "merge", "-q", "main");
      later();
      runGit(path, "rebase", "-q", "main");
      later();
      runGit(path, "reset", "-q", "--hard", "main");
      yield* git.renameBranch(repo, "feat", "feat/login");
      expect(yield* git.hasCommitted(path)).toBe(false);

      runGit(path, "commit", "-q", "--allow-empty", "-m", "work");
      expect(yield* git.hasCommitted(path)).toBe(true);
      runGit(repo, "merge", "-q", "feat/login");
      expect(yield* git.hasCommitted(path)).toBe(true);
    }),
  ));

test("currentBranch is the branch's name also where a tag has the same, and none for a detached HEAD", () =>
  withGit((git, repo) =>
    Effect.gen(function* () {
      runGit(repo, "tag", "main");
      expect(yield* git.currentBranch(repo)).toBe("main");
      runGit(repo, "checkout", "-q", "--detach");
      expect(yield* git.currentBranch(repo)).toBeUndefined();
    }),
  ));

test("the index of a new worktree is soon newer than its files, so that git need not read them each time", () =>
  withGit(
    Effect.fnUntraced(function* (git, repo) {
      const cwd = join(repo, "..", "worktree");
      yield* git.addWorktree({ repoCwd: repo, path: cwd, branch: "feat", baseBranch: "main" });
      const index = join(yield* git.gitDir(cwd), "index");
      const second = (file: string) => Math.floor(statSync(file).mtimeMs / 1000);
      const isNewer = Effect.sync(() => second(index) > second(join(cwd, "tracked.txt")));
      yield* isNewer.pipe(
        Effect.repeat({ until: (value) => value, schedule: Schedule.spaced("50 millis") }),
        Effect.timeout("5 seconds"),
      );
      expect((yield* git.status(cwd)).files).toEqual([]);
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
        const { patch } = yield* git.diff({ cwd: repo, file, scope: { since: "HEAD" } });
        expect(patch.match(/^\+changed .*$/gm)).toEqual([`+changed ${file}`]);
      }

      makeRepo(join(repo, "nested"));
      expect((yield* Effect.flip(git.diff({ cwd: repo, file: "nested/", scope: "untracked" })))._tag).toBe("GitError");
      writeFileSync(join(repo, "empty.txt"), "");
      expect((yield* git.diff({ cwd: repo, file: "empty.txt", scope: "untracked" })).patch).toContain("new file mode");
    }),
  ));

/** Goes back to the checkpoint, and gives that of before. */
const restored = Effect.fnUntraced(function* (git: Git["Service"], repo: string, commit: string) {
  let before = "";
  yield* git.restoreCheckpoint(repo, commit, (kept) => Effect.sync(() => void (before = kept)));
  return before;
});

test("a checkpoint has the untracked files too, changes nothing, and can be gone back to", () =>
  withGit((git, repo) =>
    Effect.gen(function* () {
      writeFileSync(join(repo, ".gitignore"), "ignored.txt\n");
      writeFileSync(join(repo, "tracked.txt"), "line1\nmine\n");
      writeFileSync(join(repo, "notes.txt"), "old\n");
      writeFileSync(join(repo, "ignored.txt"), "kept\n");
      runGit(repo, "add", "tracked.txt");
      const status = runGit(repo, "status", "--porcelain");
      const before = yield* git.checkpoint(repo);
      expect(runGit(repo, "status", "--porcelain")).toBe(status);
      expect(runGit(repo, "ls-tree", "-r", "--name-only", before).split("\n")).toEqual([
        ".gitignore",
        "delete-me.txt",
        "notes.txt",
        "rename-src.txt",
        "tracked.txt",
      ]);
      expect(yield* git.changesBetween(repo, before, yield* git.checkpoint(repo))).toEqual([]);

      writeFileSync(join(repo, "tracked.txt"), "line1\nmine\ntheirs\n");
      writeFileSync(join(repo, "notes.txt"), "new\n");
      rmSync(join(repo, "delete-me.txt"));
      mkdirSync(join(repo, "made"));
      writeFileSync(join(repo, "made/new.txt"), "new\n");
      writeFileSync(join(repo, "ignored.txt"), "changed\n");
      runGit(repo, "add", "notes.txt");
      runGit(repo, "commit", "-q", "-m", "theirs", "--", "notes.txt");
      const after = yield* git.checkpoint(repo);
      const changes = yield* git.changesBetween(repo, before, after);
      expect(changes.map(({ kind, path, additions, deletions }) => [kind, path, additions, deletions])).toEqual([
        ["deleted", "delete-me.txt", 0, 1],
        ["added", "made/new.txt", 1, 0],
        ["modified", "notes.txt", 1, 1],
        ["modified", "tracked.txt", 1, 0],
      ]);
      const notes = { path: "notes.txt", origPath: null };
      const { files } = yield* git.compare({ cwd: repo, from: before, to: after, files: [notes] });
      expect(files.map(({ patch }) => patch)).toEqual([expect.stringContaining("-old\n+new")]);

      const head = runGit(repo, "rev-parse", "HEAD");
      const staged = runGit(repo, "diff", "--cached", "--name-only");
      const undone = yield* restored(git, repo, before);
      expect(yield* git.changesBetween(repo, after, undone)).toEqual([]);
      expect(readFileSync(join(repo, "tracked.txt"), "utf8")).toBe("line1\nmine\n");
      expect(readFileSync(join(repo, "notes.txt"), "utf8")).toBe("old\n");
      expect(readFileSync(join(repo, "delete-me.txt"), "utf8")).toBe("bye\n");
      expect(existsSync(join(repo, "made/new.txt"))).toBe(false);
      expect(readFileSync(join(repo, "ignored.txt"), "utf8")).toBe("changed\n");
      // Neither the commits nor what is staged went with it.
      expect(runGit(repo, "rev-parse", "HEAD")).toBe(head);
      expect(runGit(repo, "diff", "--cached", "--name-only")).toBe(staged);
      expect(yield* git.changesBetween(repo, before, yield* git.checkpoint(repo))).toEqual([]);
    }),
  ));

test("what git has come to ignore is in the checkpoint of before where going back takes its place", () =>
  withGit((git, repo) =>
    Effect.gen(function* () {
      const write = (file: string, text: string) => writeFileSync(join(repo, file), text);
      const read = (file: string) => readFileSync(join(repo, file), "utf8");
      write("[mine].local", "old\n");
      write("plain", "old\n");
      mkdirSync(join(repo, "folder"));
      write("folder/a.txt", "old\n");
      write("same.local", "same\n");
      const start = yield* git.checkpoint(repo);

      write(".gitignore", "*.local\n*.log\n/folder\n");
      write("[mine].local", "new\n");
      // A folder with an ignored file in it, and an ignored file, each where the other was.
      rmSync(join(repo, "plain"));
      mkdirSync(join(repo, "plain"));
      write("plain/mine.log", "new\n");
      rmSync(join(repo, "folder"), { recursive: true });
      write("folder", "new\n");
      write("other.log", "new\n");
      const before = yield* restored(git, repo, start);
      expect([read("[mine].local"), read("plain"), read("folder/a.txt")]).toEqual(["old\n", "old\n", "old\n"]);
      for (const file of ["[mine].local", "plain/mine.log", "folder"]) {
        expect([file, yield* git.fileAt(repo, before, file)]).toEqual([file, "new\n"]);
      }
      // What is in nobody's way stays where it is, and is nobody else's to keep.
      expect(read("other.log")).toBe("new\n");
      expect(yield* git.fileAt(repo, before, "other.log")).toBeUndefined();
    }),
  ));

test("refs keep checkpoints, the newest first, until they are deleted", () =>
  withGit((git, repo) =>
    Effect.gen(function* () {
      const first = yield* git.checkpoint(repo);
      yield* git.setRef(repo, "refs/hiramake/turns/t1/a/start", first);
      yield* git.setRef(repo, "refs/hiramake/turns/t2/b/start", first);
      expect(yield* git.resolveRef(repo, "refs/hiramake/turns/t1/a/start")).toBe(first);
      expect(yield* git.resolveRef(repo, "refs/hiramake/turns/t1/a/end")).toBeUndefined();
      expect([...(yield* git.listRefs(repo, "refs/hiramake/turns/t1/"))]).toEqual(["refs/hiramake/turns/t1/a/start"]);
      // No branch or tag is made, so nothing of it is pushed or listed.
      expect(runGit(repo, "branch", "--list")).toBe("* main");
      yield* git.deleteRefs(repo, yield* git.listRefs(repo, "refs/hiramake/turns/"));
      expect(yield* git.listRefs(repo, "refs/hiramake/")).toEqual([]);
    }),
  ));

test("a snapshot tells what was changed since, whatever was uncommitted or untracked before, and changes nothing", () =>
  withGit((git, repo) =>
    Effect.gen(function* () {
      writeFileSync(join(repo, "tracked.txt"), "line1\nmine\n");
      writeFileSync(join(repo, "old-notes.txt"), "old\n");
      const status = runGit(repo, "status", "--porcelain");
      const before = yield* git.snapshot(repo);
      expect(runGit(repo, "status", "--porcelain")).toBe(status);
      expect(runGit(repo, "stash", "list")).toBe("");
      expect(yield* git.changesSinceSnapshot(repo, before)).toEqual([]);

      writeFileSync(join(repo, "tracked.txt"), "line1\nmine\ntheirs\n");
      rmSync(join(repo, "delete-me.txt"));
      writeFileSync(join(repo, "new.txt"), "new\n");
      writeFileSync(join(repo, "committed.txt"), "c\n");
      runGit(repo, "add", "committed.txt");
      runGit(repo, "commit", "-q", "-m", "theirs", "--", "committed.txt");
      const changes = yield* git.changesSinceSnapshot(repo, before);
      expect(changes.map(({ kind, path, additions, deletions }) => [kind, path, additions, deletions])).toEqual([
        ["added", "committed.txt", 1, 0],
        ["deleted", "delete-me.txt", 0, 1],
        ["modified", "tracked.txt", 1, 0],
        ["untracked", "new.txt", null, null],
      ]);

      // Nothing differs from the commit, so the commit is the snapshot.
      runGit(repo, "add", ".");
      runGit(repo, "commit", "-q", "-m", "all");
      expect((yield* git.snapshot(repo)).commit).toBe(yield* git.head(repo));
    }),
  ));

test("a new worktree starts from the newest main branch, be it here or on the remote, and has none of it as its own", () => {
  const base = mkdtempSync(join(tmpdir(), "hiramake-git-newest-"));
  const repo = makeRepo(join(base, "repo"));
  const commitIn = (cwd: string, file: string) => {
    writeFileSync(join(cwd, file), `${file}\n`);
    runGit(cwd, "add", file);
    runGit(cwd, "commit", "-q", "-m", file);
    return runGit(cwd, "rev-parse", "HEAD");
  };
  return Effect.gen(function* () {
    const git = yield* Git;
    expect(yield* git.newestMain(repo)).toBeUndefined();
    runGit(base, "clone", "-q", "--bare", repo, "origin.git");
    runGit(repo, "remote", "add", "origin", join(base, "origin.git"));
    // The user works on another branch here, which is not where new work starts.
    runGit(repo, "checkout", "-q", "-b", "other");
    commitIn(repo, "other.txt");
    const clone = join(base, "clone");
    runGit(base, "clone", "-q", "origin.git", "clone");
    setUser(clone);
    const pushed = commitIn(clone, "pushed.txt");
    runGit(clone, "push", "-q", "origin", "main");
    expect(yield* git.newestMain(repo)).toEqual({ branch: "main", commit: pushed });

    const worktree = join(base, "worktree");
    runGit(repo, "worktree", "add", "-q", "-b", "feat", worktree, pushed);
    commitIn(worktree, "own.txt");
    expect(yield* git.mergeBase(worktree, "main")).toBe(pushed);
    expect((yield* git.status(worktree, { baseBranch: "main" })).commitsAheadOfBase).toBe(1);

    // What was merged here is not on the remote yet.
    runGit(repo, "checkout", "-q", "main");
    runGit(repo, "merge", "-q", "--ff-only", "feat");
    const merged = runGit(repo, "rev-parse", "HEAD");
    expect(yield* git.newestMain(repo)).toEqual({ branch: "main", commit: merged });
    expect(yield* git.mergeBase(worktree, "main")).toBe(merged);
  }).pipe(
    Effect.ensuring(Effect.sync(() => rmSync(base, { recursive: true, force: true }))),
    Effect.provide(Git.layer.pipe(Layer.provideMerge(BunServices.layer))),
    Effect.runPromise,
  );
});

/** Runs `use` with `path` as the PATH, and a Git that looked for its executable there. */
const withPath = <A, E>(path: string, use: Effect.Effect<A, E, Git>) => {
  const before = process.env.PATH;
  return Effect.sync(() => {
    process.env.PATH = path;
  }).pipe(
    Effect.andThen(use),
    Effect.ensuring(
      Effect.sync(() => {
        process.env.PATH = before;
      }),
    ),
    Effect.provide(Git.layer.pipe(Layer.provide(BunServices.layer))),
    Effect.runPromise,
  );
};

test("a git that comes first on the PATH is the one that runs", () => {
  const dir = mkdtempSync(join(tmpdir(), "hiramake-git-path-"));
  writeFileSync(join(dir, "git"), "#!/bin/sh\necho own git: $*\n");
  chmodSync(join(dir, "git"), 0o755);
  return withPath(
    `${dir}:${process.env.PATH}`,
    Effect.gen(function* () {
      const git = yield* Git;
      expect((yield* git.run(dir, ["status"])).stdout).toBe("own git: status\n");
    }).pipe(Effect.ensuring(Effect.sync(() => rmSync(dir, { recursive: true, force: true })))),
  );
});

// `/usr/bin/git` of macOS gives an SDKROOT to the git it starts.
test.skipIf(process.platform !== "darwin" || process.env.SDKROOT !== undefined)(
  "git starts without the stand-in of macOS",
  () =>
    withPath(
      "/usr/bin:/bin",
      Effect.gen(function* () {
        const git = yield* Git;
        const sdk = yield* git.run(tmpdir(), ["-c", "alias.sdk=!echo sdk=$SDKROOT", "sdk"]);
        expect(sdk).toMatchObject({ exitCode: 0, stdout: "sdk=\n" });
      }),
    ),
);
