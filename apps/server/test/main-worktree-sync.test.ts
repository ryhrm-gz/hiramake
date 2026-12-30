import { afterAll, expect, test } from "bun:test";
import {
  chmodSync,
  existsSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  realpathSync,
  rmSync,
  writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { Clock, Effect, Schedule, type Scope, Stream } from "effect";
import { EventStore } from "../src/store/EventStore";
import { Git } from "../src/git/Git";
import { MainWorktreeSync } from "../src/git/MainWorktreeSync";
import { RepositoryService } from "../src/repositories/RepositoryService";
import { isRunning } from "./processes";
import { commit, commitFile, git, setUser } from "./repo";
import { testServices } from "./server";

const dir = realpathSync(mkdtempSync(join(tmpdir(), "hiramake-main-worktree-")));
afterAll(() => rmSync(dir, { recursive: true, force: true }));

let repos = 0;
/** A remote with one commit on main, the repository cloned from it, and another clone to push from. */
const makeRepos = () => {
  const name = `repo-${++repos}`;
  const bare = join(dir, `${name}.git`);
  const seed = join(dir, `${name}-seed`);
  git(dir, "init", "-q", "--bare", "-b", "main", bare);
  git(dir, "clone", "-q", bare, seed);
  setUser(seed);
  commitFile(seed, "a.txt", "one");
  git(seed, "push", "-q", "origin", "main");
  const repository = join(dir, name);
  git(dir, "clone", "-q", bare, repository);
  setUser(repository);
  /** Pushes a new commit to the remote's main, as someone else would. */
  const pushUpstream = (message: string, file = "a.txt") => {
    git(seed, "pull", "-q", "--ff-only");
    commitFile(seed, file, message);
    git(seed, "push", "-q", "origin", "main");
    return git(seed, "rev-parse", "HEAD");
  };
  /** Has the repository reach the remote through an ssh that says nothing until `answer`. */
  const holdRemote = () => {
    const asked = join(dir, `${name}-asked`);
    const answered = join(dir, `${name}-answered`);
    const ssh = join(dir, `${name}-ssh.sh`);
    writeFileSync(asked, "");
    writeFileSync(
      ssh,
      `#!/bin/sh\necho $$ >> '${asked}'\nwhile [ ! -e '${answered}' ]; do sleep 0.02; done\nfor last; do :; done\nexec sh -c "$last"\n`,
    );
    chmodSync(ssh, 0o755);
    git(repository, "remote", "set-url", "origin", `ssh://test${bare}`);
    git(repository, "config", "ssh.variant", "ssh");
    git(repository, "config", "core.sshCommand", ssh);
    return {
      /** The processes of the ssh so far, one for each fetch. */
      asked: () => readFileSync(asked, "utf8").split("\n").filter(Boolean).map(Number),
      answer: () => writeFileSync(answered, ""),
    };
  };
  return { repository, pushUpstream, holdRemote };
};

/** Waits until `condition` holds; the test's own timeout ends a wait for nothing. */
const until = (condition: () => boolean) =>
  Effect.sync(condition).pipe(Effect.repeat({ until: (holds) => holds, schedule: Schedule.spaced("10 millis") }));

const run = <A, E>(repository: string, effect: Effect.Effect<A, E, MainWorktreeSync | EventStore | Scope.Scope>) =>
  Effect.gen(function* () {
    yield* (yield* RepositoryService).addRepository(repository);
    return yield* effect;
  }).pipe(Effect.scoped, Effect.provide(testServices()), Effect.runPromise);

/** Pulls `times` times, and gives the `GitRefsUpdated` that came of it. */
const pullTimes = (times: number, between: () => void = () => {}) =>
  Effect.gen(function* () {
    const sync = yield* MainWorktreeSync;
    const received: Array<string> = [];
    yield* sync.updates.pipe(
      Stream.runForEach((update) => Effect.sync(() => received.push(update._tag))),
      Effect.forkScoped({ startImmediately: true }),
    );
    for (let i = 0; i < times; i++) {
      if (i > 0) between();
      yield* sync.pull;
    }
    yield* Effect.sleep("20 millis");
    return received;
  });

test("fast-forwards the main worktree to the remote's, and tells of it", async () => {
  const { repository, pushUpstream } = makeRepos();
  const head = pushUpstream("two");
  expect(await run(repository, pullTimes(1))).toEqual(["GitRefsUpdated"]);
  expect(git(repository, "rev-parse", "main")).toBe(head);
  expect(git(repository, "status", "--porcelain")).toBe("");
});

test("tells nothing when the remote has nothing new", async () => {
  const { repository } = makeRepos();
  const before = git(repository, "rev-parse", "main");
  expect(await run(repository, pullTimes(1))).toEqual([]);
  expect(git(repository, "rev-parse", "main")).toBe(before);
});

test("leaves a branch with commits of its own as it is", async () => {
  const { repository, pushUpstream } = makeRepos();
  pushUpstream("two");
  commit(repository, "mine");
  const mine = git(repository, "rev-parse", "HEAD");
  // What it knows of the remote changed all the same.
  expect(await run(repository, pullTimes(1))).toEqual(["GitRefsUpdated"]);
  expect(git(repository, "rev-parse", "main")).toBe(mine);
  expect(git(repository, "rev-list", "--count", "main..origin/main")).toBe("1");
});

test("pulls the branch that is checked out, whichever it is, and no other", async () => {
  const { repository, pushUpstream } = makeRepos();
  git(repository, "switch", "-q", "-c", "feature");
  git(repository, "push", "-q", "-u", "origin", "feature");
  commitFile(repository, "b.txt", "feature");
  git(repository, "push", "-q");
  const head = git(repository, "rev-parse", "HEAD");
  git(repository, "reset", "-q", "--hard", "HEAD~1");
  const main = git(repository, "rev-parse", "main");
  pushUpstream("two");
  await run(repository, pullTimes(1));
  expect(git(repository, "rev-parse", "HEAD")).toBe(head);
  expect(git(repository, "branch", "--show-current")).toBe("feature");
  expect(git(repository, "rev-parse", "main")).toBe(main);
});

test("pulls the remote's branch of the same name without an upstream", async () => {
  const { repository, pushUpstream } = makeRepos();
  git(repository, "branch", "--unset-upstream");
  const head = pushUpstream("two");
  await run(repository, pullTimes(1));
  expect(git(repository, "rev-parse", "main")).toBe(head);
});

test.each([
  ["a detached HEAD", ["--detach"]],
  ["a branch the remote doesn't have", ["-c", "local"]],
  ["a branch that follows a local one", ["-c", "local", "--track=direct", "main"]],
] as const)("only fetches for %s", async (_, args) => {
  const { repository, pushUpstream } = makeRepos();
  git(repository, "switch", "-q", ...args);
  const before = git(repository, "rev-parse", "HEAD");
  const head = pushUpstream("two");
  expect(await run(repository, pullTimes(1))).toEqual(["GitRefsUpdated"]);
  expect(git(repository, "rev-parse", "HEAD")).toBe(before);
  expect(git(repository, "rev-parse", "main")).toBe(before);
  expect(git(repository, "rev-parse", "origin/main")).toBe(head);
});

test("leaves a main worktree with uncommitted changes as it is, even ones the pull would keep", async () => {
  const { repository, pushUpstream } = makeRepos();
  const before = git(repository, "rev-parse", "HEAD");
  pushUpstream("two", "c.txt");
  writeFileSync(join(repository, "a.txt"), "edited\n");
  // What it knows of the remote changed all the same.
  expect(await run(repository, pullTimes(1))).toEqual(["GitRefsUpdated"]);
  expect(git(repository, "rev-parse", "main")).toBe(before);
  expect(git(repository, "diff", "--name-only")).toBe("a.txt");
});

test("leaves a main worktree with untracked files as it is", async () => {
  const { repository, pushUpstream } = makeRepos();
  const before = git(repository, "rev-parse", "HEAD");
  pushUpstream("two");
  writeFileSync(join(repository, "new.txt"), "new\n");
  await run(repository, pullTimes(1));
  expect(git(repository, "rev-parse", "main")).toBe(before);
});

test("does nothing while the setting is off", async () => {
  const { repository, pushUpstream } = makeRepos();
  const before = git(repository, "rev-parse", "HEAD");
  pushUpstream("two");
  const received = await run(
    repository,
    Effect.gen(function* () {
      yield* (yield* EventStore).append({ _tag: "SettingsUpdated", pullMainWorktree: false });
      return yield* pullTimes(1);
    }),
  );
  expect(received).toEqual([]);
  expect(git(repository, "rev-parse", "main")).toBe(before);
  // Not even fetched.
  expect(git(repository, "rev-list", "--count", "main..origin/main")).toBe("0");
});

test("leaves out a pull asked for right after another", async () => {
  const { repository, pushUpstream } = makeRepos();
  const first = pushUpstream("two");
  const received = await run(
    repository,
    pullTimes(2, () => pushUpstream("three")),
  );
  expect(received).toEqual(["GitRefsUpdated"]);
  expect(git(repository, "rev-parse", "main")).toBe(first);
});

test("startPull does not wait for a remote that does not answer, and begins no other pull meanwhile", async () => {
  const { repository, pushUpstream, holdRemote } = makeRepos();
  const head = pushUpstream("two");
  const remote = holdRemote();
  const received = await run(
    repository,
    Effect.gen(function* () {
      const sync = yield* MainWorktreeSync;
      const received: Array<string> = [];
      yield* sync.updates.pipe(
        Stream.runForEach((update) => Effect.sync(() => received.push(update._tag))),
        Effect.forkScoped({ startImmediately: true }),
      );
      yield* sync.startPull;
      yield* until(() => remote.asked().length === 1);

      // Late enough that it would pull again, had it waited for the one that runs.
      const clock = yield* Clock.Clock;
      const later: Clock.Clock = Object.create(clock, {
        currentTimeMillis: { value: Effect.map(clock.currentTimeMillis, (now) => now + 60_000) },
      });
      yield* sync.startPull.pipe(Effect.provideService(Clock.Clock, later));
      yield* Effect.sleep("10 millis");

      remote.answer();
      yield* until(() => received.length > 0);
      yield* Effect.sleep("100 millis");
      return received;
    }),
  );
  expect(received).toEqual(["GitRefsUpdated"]);
  expect(remote.asked()).toHaveLength(1);
  expect(git(repository, "rev-parse", "main")).toBe(head);
});

test("ends a started pull with the server", async () => {
  const { repository, holdRemote } = makeRepos();
  const remote = holdRemote();
  await run(
    repository,
    Effect.gen(function* () {
      yield* (yield* MainWorktreeSync).startPull;
      yield* until(() => remote.asked().length === 1);
    }),
  );
  await Effect.runPromise(until(() => !remote.asked().some(isRunning)));
});

test("fetches without asking for a password, even where an askpass program would", async () => {
  const server = Bun.serve({
    port: 0,
    hostname: "127.0.0.1",
    fetch: () => new Response("", { status: 401, headers: { "www-authenticate": 'Basic realm="test"' } }),
  });
  try {
    const repo = join(dir, `auth-${++repos}`);
    mkdirSync(repo);
    git(repo, "init", "-q", "-b", "main");
    git(repo, "remote", "add", "origin", `http://127.0.0.1:${server.port}/repo.git`);
    const asked = join(repo, "asked");
    const askpass = join(dir, `askpass-${repos}.sh`);
    writeFileSync(askpass, `#!/bin/sh\ntouch '${asked}'\necho secret\n`);
    chmodSync(askpass, 0o755);
    git(repo, "config", "core.askPass", askpass);
    git(repo, "config", "credential.helper", "");

    const err = await Effect.gen(function* () {
      return yield* Effect.flip((yield* Git).fetch(repo, "origin"));
    }).pipe(Effect.scoped, Effect.provide(testServices()), Effect.runPromise);
    expect(err.message).toContain("terminal prompts disabled");
    expect(existsSync(asked)).toBe(false);
  } finally {
    await server.stop(true);
  }
});
