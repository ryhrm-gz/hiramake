import { afterAll, expect, test } from "bun:test";
import { mkdtempSync, realpathSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { Effect, Fiber, Layer, Schedule, type Scope, Stream } from "effect";
import type { PullRequestNotice, PullRequestUpdated } from "@hiramake/protocol";
import { PullRequestService } from "../src/git/PullRequestService";
import { EventStore } from "../src/store/EventStore";
import { checkRun, fakeGitHub, listed, rollup } from "./github";
import { commit, git, initRepo } from "./repo";
import { testServices } from "./server";

const dir = realpathSync(mkdtempSync(join(tmpdir(), "hiramake-pr-")));
afterAll(() => rmSync(dir, { recursive: true, force: true }));

let repos = 0;
interface Input {
  readonly repo: string;
  readonly path: string;
  readonly head: string;
  readonly github: ReturnType<typeof fakeGitHub>;
}
/** Runs `body` with a repository and a worktree on `feat`, which has a commit of its own. */
const withWorktree = <E>(
  body: (
    input: Input & PullRequestService["Service"],
  ) => Effect.Effect<void, E, PullRequestService | EventStore | Scope.Scope>,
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
    return Effect.gen(function* () {
      const store = yield* EventStore;
      yield* store.append({ _tag: "RepositoryAdded", repositoryId: "p", cwd: repo, branch: "main" });
      yield* store.append({ _tag: "WorktreeCreated", worktreeId: "w", repositoryId: "p", path, branch: "feat" });
      yield* body({ repo, path, head, github, ...(yield* PullRequestService) });
    }).pipe(Effect.scoped, Effect.provide(testServices({ gh: github.command })));
  }).pipe(Effect.runPromise);

/** Gathers what the stream gives from now on. */
const gather = Effect.fnUntraced(function* <A>(stream: Stream.Stream<A>) {
  const items: Array<A> = [];
  yield* stream.pipe(
    Stream.runForEach((item) => Effect.sync(() => void items.push(item))),
    Effect.forkScoped({ startImmediately: true }),
  );
  const settled = Effect.sleep("20 millis");
  yield* settled;
  return Effect.as(settled, items);
});

test("reads the open pull request with its checks, its reviews and how it may be merged", () =>
  withWorktree(
    Effect.fnUntraced(function* ({ path, head, github, refresh }) {
      const review = (login: string, state: string, body: string) => ({ author: { login }, state, body });
      github.has(
        listed(12, [head], {
          ...rollup(
            checkRun("test", "SUCCESS"),
            checkRun("lint", "FAILURE", 7),
            checkRun("build", ""),
            { ...checkRun("deploy", "SKIPPED"), completedAt: "2026-12-26T00:00:00Z" },
            { __typename: "StatusContext", context: "ci/other", state: "PENDING", targetUrl: null },
          ),
          latestReviews: {
            nodes: [
              review("alice", "CHANGES_REQUESTED", "<!-- bot -->\n**Rename** it"),
              review("bob", "DISMISSED", "No"),
            ],
          },
          mergeStateStatus: "BLOCKED",
        }),
      );
      const { pullRequest, problem } = yield* refresh(path);
      expect(problem).toBeNull();
      const url = (run: number) => `https://github.com/acme/app/actions/runs/${run}/job/2`;
      expect(pullRequest).toEqual({
        number: 12,
        title: "Add a thing",
        url: "https://github.com/acme/app/pull/12",
        state: "open",
        mergedAt: null,
        isDraft: false,
        branch: "feat",
        baseBranch: "main",
        headOid: head,
        localOid: head,
        ofWorktree: true,
        additions: 3,
        deletions: 1,
        changedFiles: 2,
        checks: [
          { name: "test", workflow: "CI", status: "passed", url: url(1), seconds: 65 },
          { name: "lint", workflow: "CI", status: "failed", url: url(7), seconds: 65 },
          { name: "build", workflow: "CI", status: "pending", url: url(1), seconds: null },
          { name: "deploy", workflow: "CI", status: "skipped", url: url(1), seconds: null },
          { name: "ci/other", workflow: null, status: "pending", url: null, seconds: null },
        ],
        // GitHub decides nothing where no review is required.
        review: "changesRequested",
        reviews: [{ author: "alice", verdict: "changesRequested", text: "Rename it" }],
        mergeState: "blocked",
        mergeMethods: ["merge", "squash"],
        canAutoMerge: true,
        autoMerge: false,
      });
    }),
  ));

test("takes only the last run of a check that ran more than once for the same commit", () =>
  withWorktree(
    Effect.fnUntraced(function* ({ path, head, github, refresh }) {
      const at = (hour: string, check: ReturnType<typeof checkRun>) => ({
        ...check,
        startedAt: `2026-12-27T${hour}:00:00Z`,
        completedAt: `2026-12-27T${hour}:01:00Z`,
      });
      github.has(
        listed(
          12,
          [head],
          rollup(
            at("03", checkRun("title", "SUCCESS", 2)),
            at("01", checkRun("title", "FAILURE", 1)),
            { ...checkRun("lint", "", 4), status: "QUEUED", startedAt: null },
            at("02", checkRun("lint", "FAILURE", 3)),
            at("01", checkRun("title", "FAILURE", 5, "Other")),
          ),
        ),
      );
      const { pullRequest } = yield* refresh(path);
      expect(pullRequest?.checks.map(({ name, workflow, status }) => [name, workflow, status])).toEqual([
        ["title", "CI", "passed"],
        ["lint", "CI", "pending"],
        ["title", "Other", "failed"],
      ]);
    }),
  ));

test("takes only a pull request for the branch's that has its commits", () =>
  withWorktree(
    Effect.fnUntraced(function* ({ repo, path, head, github, refresh }) {
      const numberOf = (at: string) => Effect.map(refresh(at), ({ pullRequest }) => pullRequest?.number ?? null);
      const merged = (number: number, ...oids: ReadonlyArray<string>) => listed(number, oids, { state: "MERGED" });

      // A fork's branch of the same name.
      github.has(listed(3, ["0ther"]));
      expect(yield* numberOf(path)).toBeNull();
      github.has(merged(3, "0ld"), merged(2, head, "upd4ted"));
      expect(yield* numberOf(path)).toBe(2);
      github.has(merged(5, head), listed(4, [head]));
      expect(yield* numberOf(path)).toBe(4);

      // Made since the merge, or not pushed yet.
      commit(path, "three");
      expect(yield* numberOf(path)).toBe(4);
      github.has(merged(5, head));
      expect(yield* numberOf(path)).toBeNull();

      // Removing the repository's own folder takes no branch along.
      git(repo, "switch", "-q", "-c", "other");
      github.has(listed(6, [git(repo, "rev-parse", "HEAD")], { headRefName: "other" }));
      expect((yield* refresh(repo)).pullRequest).toMatchObject({ number: 6, ofWorktree: false });
      expect(github.reads().at(-1)).toEqual(["other"]);
    }),
  ));

test("says why GitHub tells nothing, and keeps what it told last", () =>
  withWorktree(
    Effect.fnUntraced(function* ({ path, head, github, refresh }) {
      const problemOf = (stderr: string, exitCode = 1) => {
        github.fails(stderr, { exitCode });
        return refresh(path);
      };
      expect(yield* problemOf("no git remotes found")).toEqual({ pullRequest: null, problem: "noRemote" });
      expect(yield* problemOf("To get started, please run: gh auth login", 4)).toMatchObject({ problem: "loggedOut" });
      github.has(listed(12, [head]));
      expect(yield* refresh(path)).toMatchObject({ pullRequest: { number: 12 }, problem: null });
      expect(yield* problemOf("error connecting to api.github.com")).toMatchObject({
        pullRequest: { number: 12 },
        problem: "unreachable",
      });
      expect(yield* problemOf("gh: Bad credentials (HTTP 401)")).toMatchObject({ problem: "loggedOut" });
      github.tell({ stdout: "not JSON" });
      expect(yield* refresh(path)).toMatchObject({ pullRequest: { number: 12 }, problem: "unreachable" });

      // What was known is of another branch.
      git(path, "switch", "-q", "-c", "other");
      expect(yield* refresh(path)).toEqual({ pullRequest: null, problem: "unreachable" });
      git(path, "switch", "-q", "--detach");
      expect(yield* refresh(path)).toEqual({ pullRequest: null, problem: null });
      expect(yield* Effect.flip(refresh(join(dir, "nowhere")))).toMatchObject({ _tag: "WorktreeNotFound" });
    }),
  ));

test("says that gh is not installed", () =>
  Effect.gen(function* () {
    const repo = join(dir, "no-gh");
    initRepo(repo);
    commit(repo, "one");
    yield* EventStore.use((store) =>
      store.append({ _tag: "RepositoryAdded", repositoryId: "p", cwd: repo, branch: "main" }),
    );
    const { refresh } = yield* PullRequestService;
    expect(yield* refresh(repo)).toEqual({ pullRequest: null, problem: "notInstalled" });
  }).pipe(Effect.scoped, Effect.provide(testServices()), Effect.runPromise));

test("asks GitHub once for what is known, and tells of what changes", () =>
  withWorktree(
    Effect.fnUntraced(function* ({ path, head, github, get, refresh, refreshDue, updates }) {
      const updated = yield* gather<PullRequestUpdated>(updates);
      github.has(listed(12, [head]));
      yield* Effect.all([get(path), get(path)], { concurrency: "unbounded" });
      yield* get(path);
      expect(github.reads()).toHaveLength(1);
      yield* refresh(path);
      expect(yield* updated).toEqual([{ _tag: "PullRequestUpdated", path }]);
      github.has(listed(12, [head], { title: "Another" }));
      yield* refresh(path);
      expect(yield* updated).toHaveLength(2);

      // Only the repository's own folder was never read.
      const before = github.reads().length;
      yield* refreshDue;
      expect(github.reads().slice(before)).toEqual([["main"]]);
    }),
  ));

test("asks for all worktrees at once, and one that GitHub fails to answer for does not harm the others", () =>
  withWorktree(
    Effect.fnUntraced(function* ({ repo, path, head, github, get, refresh, refreshDue }) {
      const store = yield* EventStore;
      const others = Array.from({ length: 3 }, (_, i) => ({ branch: `more-${i}`, path: `${path}-${i}` }));
      for (const { branch, path } of others) {
        git(repo, "worktree", "add", "-q", "-b", branch, path);
        yield* store.append({ _tag: "WorktreeCreated", worktreeId: branch, repositoryId: "p", path, branch });
      }
      const inMore = git(repo, "rev-parse", "HEAD");
      github.tell({
        pullRequests: [listed(12, [head]), listed(13, [inMore], { headRefName: "more-1" })],
        broken: ["more-2"],
      });
      yield* refreshDue;
      expect(github.reads()).toEqual([["feat", "main", "more-0", "more-1", "more-2"]]);
      expect(yield* get(path)).toMatchObject({ pullRequest: { number: 12 }, problem: null });
      expect(yield* get(`${path}-0`)).toEqual({ pullRequest: null, problem: null });
      expect(yield* get(`${path}-1`)).toMatchObject({ pullRequest: { number: 13 }, problem: null });
      expect(yield* get(`${path}-2`)).toEqual({ pullRequest: null, problem: "unreachable" });

      yield* Effect.all([refresh(path), refresh(repo)], { concurrency: "unbounded" });
      expect(github.reads().slice(1)).toEqual([["feat", "main"]]);
    }),
  ));

test("leaves the last of the hourly limit to the user", () =>
  withWorktree(
    Effect.fnUntraced(function* ({ repo, path, head, github, peek, refresh, refreshDue }) {
      const reset = Math.floor(Date.now() / 1000) + 600;
      const limited = { pullRequest: null, problem: "rateLimited", retryAt: reset * 1000 } as const;
      const left = (remaining: number) => ({
        "X-Ratelimit-Limit": 5000,
        "X-Ratelimit-Remaining": remaining,
        "X-Ratelimit-Reset": reset,
      });
      const pullRequests = [listed(12, [head])];
      github.tell({ pullRequests, headers: left(499) });
      expect(yield* refresh(path)).toMatchObject({ pullRequest: { number: 12 }, problem: null });
      yield* refreshDue;
      expect(yield* peek(repo)).toEqual(limited);
      expect(github.reads()).toEqual([["feat"]]);

      // The user may still ask, and learns whether there is more again.
      github.tell({ pullRequests, headers: left(5000) });
      expect(yield* refresh(repo)).toEqual({ pullRequest: null, problem: null });

      github.fails("gh: API rate limit exceeded for user ID 1. (HTTP 403)", { headers: left(0) });
      expect(yield* refresh(path)).toMatchObject({ ...limited, pullRequest: { number: 12 } });
      github.fails("gh: You have exceeded a secondary rate limit. (HTTP 403)", { headers: { "Retry-After": 90 } });
      const { retryAt = 0 } = yield* refresh(path);
      expect(Math.round((retryAt - Date.now()) / 10_000)).toBe(9);
      github.fails("gh: You have exceeded a secondary rate limit. (HTTP 403)");
      expect((yield* refresh(path)).retryAt).toBeGreaterThan(Date.now() + 200_000);
    }),
  ));

test("tells once how the checks went", () =>
  withWorktree(
    Effect.fnUntraced(function* ({ path, head, github, refresh, notices }) {
      const noticed = yield* gather<PullRequestNotice>(notices);
      const see = Effect.fnUntraced(function* (...checks: ReadonlyArray<object>) {
        github.has(listed(12, [head], rollup(...checks)));
        yield* refresh(path);
        return (yield* noticed).splice(0).map(({ kind, text }) => `${kind}: ${text}`);
      });
      const [passed, failed, running] = [checkRun("test", "SUCCESS"), checkRun("lint", "FAILURE"), checkRun("e2e", "")];
      // Over before the server started.
      expect(yield* see(passed)).toEqual([]);
      expect(yield* see(passed)).toEqual([]);
      expect(yield* see(passed, running)).toEqual([]);
      // The next job may only be about to start.
      expect(yield* see(passed)).toEqual([]);
      expect(yield* see(passed, running)).toEqual([]);
      expect(yield* see(passed)).toEqual([]);
      expect(yield* see(passed)).toEqual(["checksPassed: 1 check passed"]);
      expect(yield* see(passed)).toEqual([]);

      expect(yield* see(passed, running)).toEqual([]);
      expect(yield* see(passed, failed, running)).toEqual(["checksFailed: lint"]);
      expect(yield* see(passed, failed)).toEqual([]);

      github.has(listed(12, [head, "n3w"], rollup(failed)));
      yield* refresh(path);
      expect(yield* noticed).toMatchObject([{ path, title: "#12 Add a thing", place: "repo · feat" }]);
    }),
  ));

test("acts on the pull request that is meant, and reads what came of it", () =>
  withWorktree(
    Effect.fnUntraced(function* ({ path, head, github, get, merge, cancelAutoMerge, markReady, rerunFailedChecks }) {
      const url = "https://github.com/acme/app/pull/12";
      const target = { path, number: 12 };
      github.has(
        listed(
          12,
          [head],
          rollup(checkRun("a", "FAILURE", 7), checkRun("b", "TIMED_OUT", 7), checkRun("c", "SUCCESS", 8)),
        ),
      );
      yield* rerunFailedChecks(target);
      yield* markReady(target);
      yield* cancelAutoMerge(target);
      expect(yield* merge({ ...target, headOid: head, method: "squash", auto: true })).toEqual({ merged: false });
      github.refuse("X Pull request is not mergeable");
      expect(yield* Effect.flip(merge({ ...target, headOid: head, method: "merge", auto: false }))).toMatchObject({
        _tag: "GitHubFailed",
        message: "X Pull request is not mergeable",
      });
      expect(github.done()).toEqual([
        "run rerun 7 --failed --repo=github.com/acme/app",
        `pr ready ${url}`,
        `pr merge ${url} --disable-auto`,
        `pr merge ${url} --squash --match-head-commit=${head} --auto`,
        `pr merge ${url} --merge --match-head-commit=${head}`,
      ]);

      expect(yield* Effect.flip(markReady({ path, number: 11 }))).toMatchObject({ _tag: "PullRequestNotFound" });
      github.has(listed(12, [head], { state: "MERGED" }));
      yield* Effect.flip(markReady(target));
      expect((yield* get(path)).pullRequest?.state).toBe("merged");
      expect(yield* Effect.flip(markReady(target))).toMatchObject({ _tag: "PullRequestNotFound", number: 12 });
      expect(github.done()).toHaveLength(6);
    }),
  ));

test("looks again when a turn in the worktree is over", () =>
  withWorktree(
    Effect.fnUntraced(function* ({ path, head, github, get }) {
      const store = yield* EventStore;
      const watching = yield* Layer.launch(PullRequestService.watch).pipe(
        Effect.forkScoped({ startImmediately: true }),
      );
      const until = (number: number | undefined) =>
        get(path).pipe(
          Effect.repeat({
            until: ({ pullRequest }) => pullRequest?.number === number && github.reads().flat().length >= 2,
            schedule: Schedule.spaced("5 millis"),
          }),
          Effect.timeout("10 seconds"),
        );
      yield* until(undefined);
      github.has(listed(12, [head]));
      yield* store.append({
        _tag: "ThreadStarted",
        threadId: "t",
        repositoryId: "p",
        worktreeId: "w",
        provider: "claude",
        cwd: path,
      });
      yield* store.append({ _tag: "TurnStarted", threadId: "t", turnId: "1", text: "Open a pull request" });
      yield* store.append({ _tag: "TurnCompleted", threadId: "t", turnId: "1", status: "completed" });
      yield* until(12);
      yield* Fiber.interrupt(watching);
    }),
  ));
