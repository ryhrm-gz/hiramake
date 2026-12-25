import { afterAll, expect, test } from "bun:test";
import { existsSync, mkdtempSync, readFileSync, realpathSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { Effect } from "effect";
import { EventStore } from "../src/store/EventStore";
import { GitService } from "../src/git/GitService";
import { GitHubCommand } from "../src/git/mergedPullRequest";
import { commit, git, initRepo } from "./repo";
import { testServices } from "./server";

const dir = realpathSync(mkdtempSync(join(tmpdir(), "hiramake-merged-pr-")));
afterAll(() => rmSync(dir, { recursive: true, force: true }));

let repos = 0;
/** Runs `body` with a project and a worktree on `feat`, which has a commit, and a `gh` that answers what it is told to. */
const withWorktree = <E>(
  body: (input: {
    readonly repo: string;
    readonly path: string;
    readonly head: string;
    /** What `gh` prints, and how it exits. */
    readonly answer: (stdout: string, exitCode?: number) => void;
    /** What `gh` was run with, or null if it was not. */
    readonly asked: () => string | null;
    readonly read: (path: string) => ReturnType<GitService["Service"]["getMergedPullRequest"]>;
  }) => Effect.Effect<void, E, GitService>,
) =>
  Effect.gen(function* () {
    const base = join(dir, `${++repos}`);
    const repo = join(base, "repo");
    const path = join(base, "feat");
    initRepo(repo);
    commit(repo, "one");
    git(repo, "worktree", "add", "-q", "-b", "feat", path);
    commit(path, "two");
    const head = git(path, "rev-parse", "HEAD");

    const store = yield* EventStore;
    yield* store.append({ _tag: "ProjectAdded", projectId: "p", cwd: repo, branch: "main" });
    yield* store.append({ _tag: "WorktreeCreated", worktreeId: "w", projectId: "p", path, branch: "feat" });

    const gh = join(base, "gh");
    const log = join(base, "asked");
    const answer = (stdout: string, exitCode = 0) => {
      writeFileSync(join(base, "answer"), stdout);
      writeFileSync(gh, `#!/bin/sh\necho "$@" > '${log}'\ncat '${join(base, "answer")}'\nexit ${exitCode}\n`, {
        mode: 0o755,
      });
    };
    const { getMergedPullRequest } = yield* GitService;
    yield* body({
      repo,
      path,
      head,
      answer,
      asked: () => (existsSync(log) ? readFileSync(log, "utf8").trim() : null),
      read: (path) => getMergedPullRequest(path).pipe(Effect.provideService(GitHubCommand, gh)),
    });
  }).pipe(Effect.scoped, Effect.provide(testServices()), Effect.runPromise);

const pullRequest = (number: number, ...oids: ReadonlyArray<string>) => ({
  number,
  headRefOid: oids.at(-1),
  commits: oids.map((oid) => ({ oid })),
});

test("finds the merged pull request that has the worktree's last commit", () =>
  withWorktree(
    Effect.fnUntraced(function* ({ path, head, answer, asked, read }) {
      answer(JSON.stringify([pullRequest(3, "0ld"), pullRequest(12, head)]));
      expect(yield* read(path)).toEqual({ number: 12, headOid: head });
      expect(asked()).toBe("pr list --head=feat --state=merged --limit=5 --json=number,headRefOid,commits");

      // GitHub added a commit before the merge, which was never fetched.
      answer(JSON.stringify([pullRequest(12, head, "upd4ted")]));
      expect(yield* read(path)).toEqual({ number: 12, headOid: head });

      // Made since the merge.
      commit(path, "three");
      expect(yield* read(path)).toBeNull();
    }),
  ));

test("finds nothing merged where GitHub can't tell", () =>
  withWorktree(
    Effect.fnUntraced(function* ({ path, answer, read }) {
      // Not installed.
      expect(yield* read(path)).toBeNull();
      answer("[]");
      expect(yield* read(path)).toBeNull();
      answer("no git remotes found", 1);
      expect(yield* read(path)).toBeNull();
      answer("not JSON");
      expect(yield* read(path)).toBeNull();
    }),
  ));

test("asks only about the worktree's own branch, which goes with it", () =>
  withWorktree(
    Effect.fnUntraced(function* ({ repo, path, head, answer, asked, read }) {
      answer(JSON.stringify([pullRequest(12, head)]));
      expect(yield* read(repo)).toBeNull();
      git(path, "switch", "-q", "-c", "other");
      expect(yield* read(path)).toBeNull();
      expect(asked()).toBeNull();
      expect(yield* Effect.flip(read(join(dir, "nowhere")))).toMatchObject({ _tag: "WorktreeNotFound" });
    }),
  ));
