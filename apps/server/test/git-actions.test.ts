import { afterAll, expect, test } from "bun:test";
import { mkdirSync, mkdtempSync, realpathSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import type { query, SDKUserMessage } from "@anthropic-ai/claude-agent-sdk";
import { BunHttpServer, BunServices } from "@effect/platform-bun";
import { Effect, Layer, Schedule, type Scope } from "effect";
import { HttpRouter } from "effect/http";
import { HttpApiClient } from "effect/http-api";
import { Api, type GitAction, GitActions, type StoredEvent } from "@hiramake/protocol";
import * as Database from "../src/store/Database";
import { EventStore } from "../src/store/EventStore";
import { Git } from "../src/git/Git";
import { GitActionService } from "../src/git/GitActionService";
import { GitService } from "../src/git/GitService";
import { PrimaryBranchSync } from "../src/git/PrimaryBranchSync";
import { EventStreams } from "../src/http/EventStreams";
import { HttpLive } from "../src/http/Http";
import { ProjectService } from "../src/projects/ProjectService";
import { ProviderService } from "../src/providers/ProviderService";
import { UsageService } from "../src/providers/UsageService";
import { AcpError } from "../src/providers/AcpClient";
import { AntigravityAdapter } from "../src/providers/AntigravityAdapter";
import { ClaudeAdapter } from "../src/providers/ClaudeAdapter";
import { TerminalService } from "../src/host/TerminalService";
import { WorktreeService } from "../src/projects/WorktreeService";
import { WorktreeSetupService } from "../src/projects/WorktreeSetupService";
import { tempAttachmentsLayer } from "./attachments";
import { hostLayer } from "./host";

const dir = realpathSync(mkdtempSync(join(tmpdir(), "hiramake-git-actions-")));
afterAll(() => rmSync(dir, { recursive: true, force: true }));

const git = (cwd: string, ...args: ReadonlyArray<string>) => {
  const result = Bun.spawnSync(["git", ...args], { cwd, stdout: "pipe", stderr: "pipe" });
  if (result.exitCode !== 0) throw new Error(`git ${args.join(" ")} failed: ${result.stderr.toString()}`);
  return result.stdout.toString().trimEnd();
};
const commitFile = (cwd: string, file: string, text: string) => {
  writeFileSync(join(cwd, file), text);
  git(cwd, "add", file);
  git(cwd, "commit", "-q", "-m", `${file}: ${text}`);
};

let repos = 0;
/** A repository with one commit on main, and an empty bare one as its origin. */
const makeRepo = () => {
  const path = join(dir, `repo-${++repos}`);
  git(dir, "init", "-q", "--bare", "-b", "main", `${path}.git`);
  mkdirSync(path);
  git(path, "init", "-q", "-b", "main");
  git(path, "config", "user.email", "test@example.com");
  git(path, "config", "user.name", "Test");
  git(path, "config", "commit.gpgsign", "false");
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

const makeLive = (queryFn: typeof query) =>
  HttpRouter.serve(HttpLive, { disableLogger: true, disableListenLog: true }).pipe(
    Layer.provide(
      Layer.mergeAll(
        ProjectService.layer,
        WorktreeService.layer({ defaultRoot: join(dir, "worktrees") }),
        GitActionService.layer.pipe(Layer.provideMerge(GitService.layer)),
        PrimaryBranchSync.layer,
      ).pipe(
        Layer.provideMerge(Layer.mergeAll(ProviderService.layer, UsageService.layer)),
        Layer.provideMerge(TerminalService.layer),
        Layer.provideMerge(WorktreeSetupService.layer),
        Layer.provideMerge(ClaudeAdapter.layerWith(queryFn)),
        Layer.provideMerge(AntigravityAdapter.layerWith(() => Effect.fail(new AcpError({ message: "unused" })))),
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

const run = <A, E>(
  queryFn: typeof query,
  effect: Effect.Effect<A, E, Layer.Success<ReturnType<typeof makeLive>> | Scope.Scope>,
) => effect.pipe(Effect.scoped, Effect.provide(makeLive(queryFn)), Effect.runPromise);

/** A client of a server that has `repo` as a project, and a worktree made from it. */
const openWorktree = Effect.fnUntraced(function* (repo: string) {
  const client = yield* HttpApiClient.make(Api);
  yield* client.addProject({ payload: { cwd: repo } });
  const { path, branch } = yield* client.createWorktree({ payload: { projectCwd: repo } });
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
      Effect.timeout("3 seconds"),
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
      expect(commit).toStartWith("# コミット\n\n## 目的\n");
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
      expect(started[1]).toMatchObject({ gitAction: "commit", text: expect.stringMatching(/^# コミット\n/) });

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

test("sends nothing in a thread that is gone, or whose worktree is", async () => {
  await run(
    makeClaude().queryFn,
    Effect.gen(function* () {
      const { path, removeWorktree, sendGitAction, startThread, updateSettings } = yield* openWorktree(makeRepo());
      yield* updateSettings({ payload: { deleteThreadsWithWorktree: false } });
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
      expect(pullRequest).toStartWith(`# PR を作成\n\n## 目的\n\`${branch}\` を公開し、\`main\` への`);
      expect(pullRequest).toContain("git push --set-upstream origin HEAD");
      expect(pullRequest).toContain(`upstream が \`origin/${branch}\`: \`git push\``);
      expect(pullRequest).toContain("gh pr create --base main ");
      expect(pullRequest).toContain("\n   ## 概要\n");
    }),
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
      const { path, startedBy } = yield* openWorktree(repo);
      commitFile(path, "a.txt", "ours");
      const withRemote = (yield* startedBy("resolveConflicts")).prompt;
      expect(withRemote).toContain("git merge --no-edit origin/main");
      expect(withRemote).toContain("git push --set-upstream origin HEAD");
      git(repo, "remote", "remove", "origin");
      const local = (yield* startedBy("resolveConflicts")).prompt;
      expect(local).toContain("git merge --no-edit main");
      expect(local).toContain("- プッシュはしない。");
      expect(local).not.toContain("origin");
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
      expect(prompt).toStartWith("# 競合を解決\n");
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
      // A project's own folder has no base branch.
      commitFile(repo, "b.txt", "new");
      expect(
        yield* Effect.flip(startGitAction({ payload: { path: repo, action: "createPullRequest", provider: "claude" } })),
      ).toMatchObject({
        _tag: "GitActionUnavailable",
      });
      const unknown = startGitAction({ payload: { path: makeRepo(), action: "commit", provider: "claude" } });
      expect(yield* Effect.flip(unknown)).toMatchObject({ _tag: "WorktreeNotFound" });
      expect(sessions).toEqual([]);
    }),
  );
});
