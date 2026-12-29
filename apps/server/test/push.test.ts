import { afterAll, expect, test } from "bun:test";
import { chmodSync, mkdirSync, mkdtempSync, realpathSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { Effect } from "effect";
import { GitService } from "../src/git/GitService";
import { RepositoryService } from "../src/repositories/RepositoryService";
import { commit, git, initRepo } from "./repo";
import { testServices } from "./server";

const dir = realpathSync(mkdtempSync(join(tmpdir(), "hiramake-push-")));
afterAll(() => rmSync(dir, { recursive: true, force: true }));

let repos = 0;
/** A repository with one commit on main, and an empty bare one to push to. */
const makeRepo = () => {
  const path = join(dir, `repo-${++repos}`);
  const bare = `${path}.git`;
  git(dir, "init", "-q", "--bare", "-b", "main", bare);
  initRepo(path);
  commit(path, "one");
  return { path, bare };
};

const run = <A, E>(path: string, effect: Effect.Effect<A, E, GitService>) =>
  Effect.gen(function* () {
    yield* (yield* RepositoryService).addRepository(path);
    return yield* effect;
  }).pipe(Effect.scoped, Effect.provide(testServices()), Effect.runPromise);

test("pushes a branch to its name on the remote, which becomes the upstream", async () => {
  const { path, bare } = makeRepo();
  await run(
    path,
    Effect.gen(function* () {
      const { getStatus, push } = yield* GitService;
      expect((yield* getStatus(path)).push).toBeNull();
      expect(yield* Effect.flip(push(path))).toMatchObject({ _tag: "NothingToPush" });

      git(path, "remote", "add", "origin", bare);
      expect((yield* getStatus(path)).push).toEqual({ remote: "origin", ahead: 1, behind: 0 });
      expect(yield* push(path)).toEqual({ remote: "origin", branch: "main" });
      expect(git(bare, "rev-parse", "main")).toBe(git(path, "rev-parse", "HEAD"));
      expect(yield* getStatus(path)).toMatchObject({
        upstream: "origin/main",
        push: { remote: "origin", ahead: 0, behind: 0 },
      });
      expect(yield* Effect.flip(push(path))).toMatchObject({ _tag: "NothingToPush" });

      // Only its own commits count for a branch the remote doesn't have.
      git(path, "switch", "-q", "-c", "feat/日本語");
      expect((yield* getStatus(path)).push).toEqual({ remote: "origin", ahead: 0, behind: 0 });
      commit(path, "two");
      commit(path, "three");
      expect((yield* getStatus(path)).push).toEqual({ remote: "origin", ahead: 2, behind: 0 });
      expect(yield* push(path)).toEqual({ remote: "origin", branch: "feat/日本語" });
      expect(git(bare, "log", "--format=%s", "feat/日本語")).toBe("three\ntwo\none");

      git(path, "switch", "-q", "--detach");
      commit(path, "four");
      expect((yield* getStatus(path)).push).toBeNull();
    }),
  );
});

test("never pushes to a branch of another name, even when that is the upstream", async () => {
  const { path, bare } = makeRepo();
  git(path, "remote", "add", "origin", bare);
  git(path, "push", "-q", "origin", "main");
  git(path, "switch", "-q", "-c", "feat", "--track", "origin/main");
  commit(path, "two");
  await run(
    path,
    Effect.gen(function* () {
      const { push } = yield* GitService;
      expect(yield* push(path)).toEqual({ remote: "origin", branch: "feat" });
      expect(git(bare, "log", "--format=%s", "main")).toBe("one");
      expect(git(bare, "log", "--format=%s", "feat")).toBe("two\none");
      // The upstream the user chose stays.
      expect(git(path, "rev-parse", "--abbrev-ref", "feat@{upstream}")).toBe("origin/main");

      // Nor to the local branch that one tracks
      git(path, "switch", "-q", "-c", "local", "--track", "main");
      commit(path, "three");
      expect(yield* push(path)).toEqual({ remote: "origin", branch: "local" });
      expect(git(path, "log", "--format=%s", "main")).toBe("one");
    }),
  );
});

test("picks the configured remote, then origin, then the only one", async () => {
  const { path, bare } = makeRepo();
  await run(
    path,
    Effect.gen(function* () {
      const { getStatus } = yield* GitService;
      const remote = Effect.map(getStatus(path), ({ push }) => push?.remote);
      git(path, "remote", "add", "fork", bare);
      expect(yield* remote).toBe("fork");
      git(path, "remote", "add", "other", bare);
      expect(yield* remote).toBeUndefined();
      git(path, "remote", "add", "origin", bare);
      expect(yield* remote).toBe("origin");
      git(path, "config", "remote.pushDefault", "fork");
      expect(yield* remote).toBe("fork");
      // A URL instead of a remote has no branches to compare with.
      git(path, "config", "branch.main.pushRemote", bare);
      expect(yield* remote).toBeUndefined();
    }),
  );
});

test("tells a remote that has moved on from one that refuses, and overwrites neither", async () => {
  const { path, bare } = makeRepo();
  git(path, "remote", "add", "origin", bare);
  git(path, "push", "-q", "-u", "origin", "main");
  const other = `${path}-other`;
  git(dir, "clone", "-q", bare, other);
  commit(other, "theirs");
  git(other, "push", "-q");
  commit(path, "ours");
  await run(
    path,
    Effect.gen(function* () {
      const { getStatus, push } = yield* GitService;
      // Not fetched yet, so only the push finds out.
      expect((yield* getStatus(path)).push).toEqual({ remote: "origin", ahead: 1, behind: 0 });
      expect(yield* Effect.flip(push(path))).toMatchObject({ _tag: "PushRejected", path });
      expect(git(bare, "log", "-1", "--format=%s", "main")).toBe("theirs");
      git(path, "fetch", "-q");
      expect((yield* getStatus(path)).push).toEqual({ remote: "origin", ahead: 1, behind: 1 });

      const hook = join(bare, "hooks/pre-receive");
      mkdirSync(join(bare, "hooks"), { recursive: true });
      writeFileSync(hook, "#!/bin/sh\necho 'protected branch' >&2\nexit 1\n");
      chmodSync(hook, 0o755);
      git(path, "reset", "-q", "--hard", "origin/main");
      commit(path, "ours again");
      expect(yield* Effect.flip(push(path))).toMatchObject({
        _tag: "GitCommandFailed",
        message: expect.stringContaining("protected branch"),
      });

      git(path, "remote", "set-url", "origin", join(dir, "missing.git"));
      expect(yield* Effect.flip(push(path))).toMatchObject({ _tag: "GitCommandFailed" });
    }),
  );
});
