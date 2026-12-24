import { afterAll, expect, test } from "bun:test";
import { mkdirSync, mkdtempSync, realpathSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import type { query, SDKUserMessage } from "@anthropic-ai/claude-agent-sdk";
import { BunHttpServer, BunServices } from "@effect/platform-bun";
import { Effect, Layer, type Scope } from "effect";
import { HttpRouter } from "effect/http";
import { HttpApiClient } from "effect/http-api";
import { Api, defaultSettings, type GitAction, GitActions } from "@hiramake/protocol";
import * as Database from "../src/store/Database";
import { EventStore } from "../src/store/EventStore";
import { Git } from "../src/git/Git";
import { GitActionService } from "../src/git/GitActionService";
import { GitService } from "../src/git/GitService";
import { PrimaryBranchSync } from "../src/git/PrimaryBranchSync";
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

/** A Claude whose sessions take messages and never answer. */
const makeClaude = () => {
  const sessions: Array<Session> = [];
  const queryFn = (({ prompt, options }: any) => {
    sessions.push({ cwd: options.cwd, model: options.model, effort: options.effort });
    const gen = (async function* () {
      for await (const _ of prompt as AsyncIterable<SDKUserMessage>) {
        yield { type: "system", subtype: "init", model: "fake", permissionMode: "default", session_id: "s" };
      }
    })();
    return Object.assign(gen, {
      interrupt: async () => {},
      setPermissionMode: async () => {},
      close: () => void gen.return(undefined),
    });
  }) as unknown as typeof query;
  return { sessions, queryFn };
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
  const start = (action: GitAction) => client.startGitAction({ payload: { path, action } });
  /** Starts the action, and gives the thread's first events. */
  const startedBy = Effect.fnUntraced(function* (action: GitAction) {
    const { threadId } = yield* start(action);
    const { events } = yield* client.getThreadEvents({ params: { threadId }, query: { after: 0 } });
    const [started, turn] = events.map(({ event }) => event);
    if (started?._tag !== "ThreadStarted" || turn?._tag !== "TurnStarted") throw new Error("No turn was started");
    return { started, prompt: turn.text };
  });
  return { ...client, path, branch, start, startedBy };
});

test("starts a thread in the worktree with the action's prompt and the model the settings have for it", async () => {
  const { sessions, queryFn } = makeClaude();
  await run(
    queryFn,
    Effect.gen(function* () {
      const { path, startedBy, updateSettings } = yield* openWorktree(makeRepo());
      const { settings } = yield* updateSettings({
        payload: { gitActions: { commit: { provider: "claude", model: " sonnet ", effort: "low" } } },
      });
      // The other actions keep theirs.
      expect(settings.gitActions).toEqual({
        ...defaultSettings.gitActions,
        commit: { provider: "claude", model: "sonnet", effort: "low" },
      });
      const unsupported = updateSettings({
        payload: { gitActions: { createPullRequest: { provider: "antigravity", model: null, effort: "max" } } },
      });
      expect(yield* Effect.flip(unsupported)).toMatchObject({ _tag: "InvalidSettings" });

      writeFileSync(join(path, "b.txt"), "new\n");
      const commit = yield* startedBy("commit");
      expect(commit.started).toMatchObject({
        provider: "claude",
        cwd: path,
        model: "sonnet",
        effort: "low",
        gitAction: "commit",
      });
      expect(commit.prompt).toStartWith("# コミット\n\n## 目的\n");
      expect(commit.prompt).not.toContain("git push -");
      expect(sessions).toEqual([{ cwd: path, model: "sonnet", effort: "low" }]);

      const both = yield* startedBy("commitAndPush");
      expect(both.started.model).toBeUndefined();
      expect(both.prompt).toContain("`origin`");
      // Only the agent touches the repository.
      expect(git(path, "status", "--porcelain")).toBe("?? b.txt");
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
        yield* Effect.flip(startGitAction({ payload: { path: repo, action: "createPullRequest" } })),
      ).toMatchObject({
        _tag: "GitActionUnavailable",
      });
      const unknown = startGitAction({ payload: { path: makeRepo(), action: "commit" } });
      expect(yield* Effect.flip(unknown)).toMatchObject({ _tag: "WorktreeNotFound" });
      expect(sessions).toEqual([]);
    }),
  );
});
