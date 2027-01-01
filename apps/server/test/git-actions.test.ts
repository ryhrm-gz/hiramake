import { afterAll, expect, test } from "bun:test";
import { mkdtempSync, realpathSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import type { query, SDKUserMessage } from "@anthropic-ai/claude-agent-sdk";
import { Effect, type Layer, Schedule, type Scope } from "effect";
import { HttpApiClient } from "effect/http-api";
import { Api, type GitAction, GitActions, type StoredEvent } from "@hiramake/protocol";
import { checkRun, fakeGitHub, listed, rollup } from "./github";
import { commitFile, git, initRepo } from "./repo";
import { testServer } from "./server";

const dir = realpathSync(mkdtempSync(join(tmpdir(), "hiramake-git-actions-")));
afterAll(() => rmSync(dir, { recursive: true, force: true }));

let repos = 0;
/** A repository with one commit on main, and an empty bare one as its origin. */
const makeRepo = () => {
  const path = join(dir, `repo-${++repos}`);
  git(dir, "init", "-q", "--bare", "-b", "main", `${path}.git`);
  initRepo(path);
  commitFile(path, "a.txt", "one");
  git(path, "remote", "add", "origin", `${path}.git`);
  git(path, "push", "-q", "-u", "origin", "main");
  return path;
};

interface Session {
  readonly cwd: string;
  readonly model: string | undefined;
  readonly effort: string | undefined;
}

/** A Claude whose sessions take messages and never answer, until told to `finish` the turn. */
const makeClaude = () => {
  const sessions: Array<Session> = [];
  let turn = Promise.withResolvers<void>();
  const finish = () => {
    turn.resolve();
    turn = Promise.withResolvers<void>();
  };
  const queryFn = (({ prompt, options }: any) => {
    sessions.push({ cwd: options.cwd, model: options.model, effort: options.effort });
    const gen = (async function* () {
      for await (const { uuid } of prompt as AsyncIterable<SDKUserMessage>) {
        const { promise } = turn;
        yield { type: "system", subtype: "init", model: "fake", permissionMode: "default", session_id: "s" };
        await promise;
        yield { type: "result", subtype: "success", is_error: false, duration_ms: 1, user_message_uuids: [uuid] };
      }
    })();
    return Object.assign(gen, {
      interrupt: async () => {},
      setPermissionMode: async () => {},
      close: () => void gen.return(undefined),
    });
  }) as unknown as typeof query;
  return { sessions, queryFn, finish };
};

const run = <A, E>(
  queryFn: typeof query,
  effect: Effect.Effect<A, E, Layer.Success<ReturnType<typeof testServer>> | Scope.Scope>,
  gh?: string,
) =>
  effect.pipe(
    Effect.scoped,
    Effect.provide(
      testServer({ query: queryFn, worktreeRoot: join(dir, "worktrees"), ...(gh !== undefined ? { gh } : {}) }),
    ),
    Effect.runPromise,
  );

/** A client of a server that has `repo` as a repository, and a worktree made from it. */
const openWorktree = Effect.fnUntraced(function* (repo: string) {
  const client = yield* HttpApiClient.make(Api);
  yield* client.addRepository({ payload: { cwd: repo } });
  const { path, branch } = yield* client.createWorktree({ payload: { repositoryCwd: repo } });
  const start = (action: GitAction) => client.startGitAction({ payload: { path, action, provider: "claude" } });
  const eventsOf = (threadId: string) =>
    client
      .getThreadEvents({ params: { threadId }, query: { after: 0 } })
      .pipe(Effect.map(({ events }) => events.map(({ event }) => event)));
  /** The thread's events, once they have `count` of `tag`. */
  const eventsWith = (threadId: string, tag: StoredEvent["event"]["_tag"], count: number) =>
    eventsOf(threadId).pipe(
      Effect.repeat({
        until: (events) => events.filter(({ _tag }) => _tag === tag).length >= count,
        schedule: Schedule.spaced("5 millis"),
      }),
      Effect.timeout("10 seconds"),
    );
  /** Starts the action, and gives the thread's first events. */
  const startedBy = Effect.fnUntraced(function* (action: GitAction) {
    const { threadId } = yield* start(action);
    const [started, turn] = yield* eventsOf(threadId);
    if (started?._tag !== "ThreadStarted" || turn?._tag !== "TurnStarted") throw new Error("No turn was started");
    return { started, turn, prompt: turn.text };
  });
  return { ...client, path, branch, start, startedBy, eventsWith };
});

test("starts a thread in the worktree with the action's prompt and the model that is asked for", async () => {
  const { sessions, queryFn } = makeClaude();
  await run(
    queryFn,
    Effect.gen(function* () {
      const { path, startGitAction, getThreadEvents, startedBy } = yield* openWorktree(makeRepo());
      writeFileSync(join(path, "b.txt"), "new\n");
      const { threadId } = yield* startGitAction({
        payload: { path, action: "commit", provider: "claude", model: "sonnet", effort: "low" },
      });
      const { events } = yield* getThreadEvents({ params: { threadId }, query: { after: 0 } });
      expect(events[0]?.event).toMatchObject({ _tag: "ThreadStarted", cwd: path, model: "sonnet", effort: "low" });
      expect(events[1]?.event).toMatchObject({ _tag: "TurnStarted", gitAction: "commit" });
      expect(sessions).toEqual([{ cwd: path, model: "sonnet", effort: "low" }]);

      const commit = (yield* startedBy("commit")).prompt;
      expect(commit).toStartWith("# Commit\n\n## Goal\n");
      expect(commit).not.toContain("git push -");
      const both = yield* startedBy("commitAndPush");
      expect(both.started.model).toBeUndefined();
      expect(both.prompt).toContain("`origin`");
      // Only the agent touches the repository.
      expect(git(path, "status", "--porcelain")).toBe("?? b.txt");
    }),
  );
});

test("sends the prompt in a thread, after the running turn if there is one", async () => {
  const { sessions, queryFn, finish } = makeClaude();
  await run(
    queryFn,
    Effect.gen(function* () {
      const { path, startThread, sendGitAction, eventsWith } = yield* openWorktree(makeRepo());
      const { threadId } = yield* startThread({
        payload: { provider: "claude", cwd: path, model: "opus", initialMessage: { text: "Write b.txt" } },
      });
      const send = (action: GitAction) => sendGitAction({ params: { threadId }, payload: { action } });
      expect(yield* Effect.flip(send("commit"))).toMatchObject({ _tag: "GitActionUnavailable", path });

      writeFileSync(join(path, "b.txt"), "new\n");
      yield* send("commit");
      const waiting = yield* eventsWith(threadId, "MessageQueued", 1);
      expect(waiting.at(-1)).toMatchObject({ _tag: "MessageQueued", message: { gitAction: "commit" } });
      expect(waiting.filter(({ _tag }) => _tag === "TurnStarted")).toHaveLength(1);

      finish();
      const started = (yield* eventsWith(threadId, "TurnStarted", 2)).filter((event) => event._tag === "TurnStarted");
      expect(started[0]?.gitAction).toBeUndefined();
      expect(started[1]).toMatchObject({ gitAction: "commit", text: expect.stringMatching(/^# Commit\n/) });

      // With no turn to wait for, it starts one at once.
      finish();
      yield* eventsWith(threadId, "TurnCompleted", 2);
      yield* send("commitAndPush");
      const last = (yield* eventsWith(threadId, "TurnStarted", 3)).findLast(({ _tag }) => _tag === "TurnStarted");
      expect(last).toMatchObject({ gitAction: "commitAndPush" });
      expect(sessions).toEqual([{ cwd: path, model: "opus", effort: undefined }]);
    }),
  );
});

test("sends the prompt as the user has written it, with the variables filled in", async () => {
  await run(
    makeClaude().queryFn,
    Effect.gen(function* () {
      const { branch, path, startedBy, updateSettings } = yield* openWorktree(makeRepo());
      writeFileSync(join(path, "b.txt"), "new\n");
      const custom = {
        from: "en",
        parts: { text: "Push `{branch}` to {remote}, not @{upstream} or {base_url}." },
      } as const;
      yield* updateSettings({ payload: { prompts: { commitAndPush: { choice: "custom", custom } } } });
      expect((yield* startedBy("commitAndPush")).prompt).toBe(
        `# Commit and Push\n\nPush \`${branch}\` to origin, not @{upstream} or {base_url}.`,
      );
      // The others stay as they are.
      expect((yield* startedBy("commit")).prompt).toContain("## Goal");
      yield* updateSettings({ payload: { prompts: { commitAndPush: { choice: "ja", custom } } } });
      expect((yield* startedBy("commitAndPush")).prompt).toStartWith("# Commit and Push\n\n## 目的\n");
    }),
  );
});

test("sends nothing in a thread that is gone, or whose worktree is", async () => {
  await run(
    makeClaude().queryFn,
    Effect.gen(function* () {
      const { path, removeWorktree, sendGitAction, startThread } = yield* openWorktree(makeRepo());
      const { threadId } = yield* startThread({ payload: { provider: "claude", cwd: path } });
      yield* removeWorktree({ query: { path } });
      const send = (threadId: string) => sendGitAction({ params: { threadId }, payload: { action: "commit" } });
      expect(yield* Effect.flip(send(threadId))).toMatchObject({ _tag: "ThreadArchived", threadId });
      expect(yield* Effect.flip(send("gone"))).toMatchObject({ _tag: "ThreadNotFound" });
    }),
  );
});

test("the prompts name the branch, its base branch and the remote", async () => {
  await run(
    makeClaude().queryFn,
    Effect.gen(function* () {
      const { branch, path, startedBy } = yield* openWorktree(makeRepo());
      // Changes that aren't committed yet are enough for a pull request.
      writeFileSync(join(path, "b.txt"), "new");
      const pullRequest = (yield* startedBy("createPullRequest")).prompt;
      expect(pullRequest).toStartWith(`# Create PR\n\n## Goal\nPublish \`${branch}\` and create a pull request`);
      expect(pullRequest).toContain("git push --set-upstream origin HEAD");
      expect(pullRequest).toContain(`Upstream is \`origin/${branch}\`: \`git push\``);
      expect(pullRequest).toContain("gh pr create --base main ");
    }),
  );
});

test("has the checks and the reviews of the open pull request seen to", async () => {
  const github = fakeGitHub(join(dir, "gh"));
  await run(
    makeClaude().queryFn,
    Effect.gen(function* () {
      const { branch, path, getPullRequest, refreshPullRequest, start, startedBy } = yield* openWorktree(makeRepo());
      commitFile(path, "b.txt", "new");
      const head = git(path, "rev-parse", "HEAD");
      expect(yield* getPullRequest({ query: { path } })).toBeNull();
      yield* getPullRequest({ query: { path } }).pipe(
        Effect.repeat({ until: (known) => known !== null, schedule: Schedule.spaced("5 millis") }),
        Effect.timeout("10 seconds"),
      );
      github.has(
        listed(12, [head], {
          headRefName: branch,
          ...rollup(checkRun("test", "FAILURE")),
          latestReviews: { nodes: [{ author: { login: "alice" }, state: "COMMENTED", body: "Why?" }] },
        }),
      );
      yield* refreshPullRequest({ payload: { path } });
      const url = "https://github.com/acme/app/pull/12";
      const checks = (yield* startedBy("fixChecks")).prompt;
      expect(checks).toStartWith("# Fix CI Failures\n");
      expect(checks).toContain(`\`gh pr checks ${url}\``);
      expect(checks).toContain("git push --set-upstream origin HEAD");
      const review = (yield* startedBy("addressReview")).prompt;
      expect(review).toStartWith("# Address Review\n");
      expect(review).toContain(`\`gh pr view ${url} --json reviews,comments\``);
      // There is one already.
      expect(yield* Effect.flip(start("createPullRequest"))).toMatchObject({ _tag: "GitActionUnavailable" });

      github.has(listed(12, [head], { headRefName: branch }));
      yield* refreshPullRequest({ payload: { path } });
      expect(yield* Effect.flip(start("fixChecks"))).toMatchObject({ _tag: "GitActionUnavailable" });
      expect(yield* Effect.flip(start("addressReview"))).toMatchObject({ _tag: "GitActionUnavailable" });

      // Failed since GitHub was last asked.
      github.has(listed(12, [head], { headRefName: branch, ...rollup(checkRun("test", "FAILURE")) }));
      expect((yield* startedBy("fixChecks")).prompt).toContain(url);
    }),
    github.command,
  );
});

test("pushes and merges without an agent", async () => {
  const { sessions, queryFn } = makeClaude();
  await run(
    queryFn,
    Effect.gen(function* () {
      const repo = makeRepo();
      const { branch, mergeFromBase, mergeIntoBase, path, pushBranch } = yield* openWorktree(repo);
      commitFile(path, "b.txt", "new");
      const head = git(path, "rev-parse", "HEAD");
      expect(yield* pushBranch({ payload: { path } })).toEqual({ remote: "origin", branch });
      expect(git(`${repo}.git`, "rev-parse", branch)).toBe(head);
      expect(yield* mergeIntoBase({ payload: { path } })).toEqual({ branch, baseBranch: "main" });
      expect(git(repo, "rev-parse", "main")).toBe(head);
      commitFile(repo, "c.txt", "main");
      expect(yield* mergeFromBase({ payload: { path } })).toEqual({ branch, baseBranch: "main" });
      expect(git(path, "rev-parse", "HEAD")).toBe(git(repo, "rev-parse", "main"));
      expect(sessions).toEqual([]);
    }),
  );
});

test("takes in the base branch to resolve conflicts with it, and pushes only where there is a remote", async () => {
  await run(
    makeClaude().queryFn,
    Effect.gen(function* () {
      const repo = makeRepo();
      const { path, start, startedBy } = yield* openWorktree(repo);
      commitFile(path, "a.txt", "ours");
      expect(yield* Effect.flip(start("resolveConflicts"))).toMatchObject({
        _tag: "GitActionUnavailable",
        path,
        action: "resolveConflicts",
      });
      // Non-conflicting divergence still does not offer conflict resolution.
      commitFile(repo, "b.txt", "theirs");
      expect(yield* Effect.flip(start("resolveConflicts"))).toMatchObject({
        _tag: "GitActionUnavailable",
        path,
        action: "resolveConflicts",
      });
      // Conflicting with the local base branch makes it available.
      commitFile(repo, "a.txt", "theirs");
      const withRemote = (yield* startedBy("resolveConflicts")).prompt;
      expect(withRemote).toContain("git merge --no-edit origin/main");
      expect(withRemote).toContain("git push --set-upstream origin HEAD");
      git(repo, "remote", "remove", "origin");
      const local = (yield* startedBy("resolveConflicts")).prompt;
      expect(local).toContain("git merge --no-edit main");
      expect(local).toContain("## Finish\nDo not push.");
      expect(local).not.toContain("origin");
    }),
  );
});

test("resolves conflicts when the open pull request conflicts on GitHub", async () => {
  const github = fakeGitHub(join(dir, "gh-conflicts"));
  await run(
    makeClaude().queryFn,
    Effect.gen(function* () {
      const repo = makeRepo();
      const { branch, path, start, startedBy } = yield* openWorktree(repo);
      commitFile(path, "a.txt", "ours");
      const head = git(path, "rev-parse", "HEAD");
      github.has(listed(12, [head], { headRefName: branch }));
      expect(yield* Effect.flip(start("resolveConflicts"))).toMatchObject({
        _tag: "GitActionUnavailable",
        path,
        action: "resolveConflicts",
      });
      // A PR retargeted to another base branch resolves against the PR's base branch.
      github.has(
        listed(12, [head], {
          headRefName: branch,
          baseRefName: "release",
          mergeable: "CONFLICTING",
          mergeStateStatus: "DIRTY",
        }),
      );
      const { prompt } = yield* startedBy("resolveConflicts");
      expect(prompt).toContain("git merge --no-edit origin/release");
      expect(prompt).toContain("git push --set-upstream origin HEAD");

      // Even if the worktree's recorded base branch was deleted, the conflicting PR still resolves against its base.
      git(repo, "switch", "-q", "-c", "other");
      git(repo, "branch", "-D", "main");
      const withoutLocalBase = (yield* startedBy("resolveConflicts")).prompt;
      expect(withoutLocalBase).toContain("git merge --no-edit origin/release");
      expect(withoutLocalBase).toContain("git push --set-upstream origin HEAD");
    }),
    github.command,
  );
});

test("detects conflicts with the remote base branch even when local base is behind", async () => {
  await run(
    makeClaude().queryFn,
    Effect.gen(function* () {
      const repo = makeRepo();
      const { path, startedBy } = yield* openWorktree(repo);
      commitFile(path, "a.txt", "ours");
      // Advance origin/main without moving local main.
      const base = git(repo, "rev-parse", "main");
      commitFile(repo, "a.txt", "theirs");
      git(repo, "push", "-q", "origin", "main");
      git(repo, "reset", "-q", "--hard", base);
      const { prompt } = yield* startedBy("resolveConflicts");
      expect(prompt).toContain("git merge --no-edit origin/main");
      expect(prompt).toContain("git push --set-upstream origin HEAD");
    }),
  );
});

test("offers only the resolution while there are conflicts", async () => {
  await run(
    makeClaude().queryFn,
    Effect.gen(function* () {
      const repo = makeRepo();
      const { path, start, startedBy } = yield* openWorktree(repo);
      commitFile(repo, "a.txt", "theirs");
      commitFile(path, "a.txt", "ours");
      expect(() => git(path, "merge", "-q", "main")).toThrow();
      for (const action of ["commit", "commitAndPush", "createPullRequest"] as const) {
        expect(yield* Effect.flip(start(action))).toMatchObject({ _tag: "GitActionUnavailable", path, action });
      }
      const { prompt } = yield* startedBy("resolveConflicts");
      expect(prompt).toStartWith("# Resolve Conflicts\n");
      expect(prompt).toContain("git push --set-upstream origin HEAD");
      // The merge is under way already.
      expect(prompt).not.toContain("git merge");
    }),
  );
});

test("starts nothing where there is nothing to do, or outside the known worktrees", async () => {
  const { sessions, queryFn } = makeClaude();
  await run(
    queryFn,
    Effect.gen(function* () {
      const repo = makeRepo();
      const { path, start, startGitAction } = yield* openWorktree(repo);
      for (const action of GitActions) {
        expect(yield* Effect.flip(start(action))).toMatchObject({ _tag: "GitActionUnavailable", path, action });
      }
      // A repository's own folder has no base branch.
      commitFile(repo, "b.txt", "new");
      expect(
        yield* Effect.flip(
          startGitAction({ payload: { path: repo, action: "createPullRequest", provider: "claude" } }),
        ),
      ).toMatchObject({
        _tag: "GitActionUnavailable",
      });
      const unknown = startGitAction({ payload: { path: makeRepo(), action: "commit", provider: "claude" } });
      expect(yield* Effect.flip(unknown)).toMatchObject({ _tag: "WorktreeNotFound" });
      expect(sessions).toEqual([]);
    }),
  );
});
