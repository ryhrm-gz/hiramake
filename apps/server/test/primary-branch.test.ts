import { afterAll, expect, test } from "bun:test";
import { chmodSync, existsSync, mkdirSync, mkdtempSync, realpathSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { BunServices } from "@effect/platform-bun";
import { Effect, Layer, type Scope, Stream } from "effect";
import * as Database from "../src/store/Database";
import { EventStore } from "../src/store/EventStore";
import { Git } from "../src/git/Git";
import { PrimaryBranchSync } from "../src/git/PrimaryBranchSync";
import { ProjectService } from "../src/projects/ProjectService";
import { TerminalService } from "../src/host/TerminalService";
import { tempAttachmentsLayer } from "./attachments";

const dir = realpathSync(mkdtempSync(join(tmpdir(), "hiramake-primary-")));
afterAll(() => rmSync(dir, { recursive: true, force: true }));

const git = (cwd: string, ...args: ReadonlyArray<string>) => {
  const result = Bun.spawnSync(["git", ...args], { cwd, stdout: "pipe", stderr: "pipe" });
  if (result.exitCode !== 0) throw new Error(`git ${args.join(" ")} failed: ${result.stderr.toString()}`);
  return result.stdout.toString().trim();
};
const commit = (cwd: string, message: string, file?: string) => {
  if (file !== undefined) {
    writeFileSync(join(cwd, file), `${message}\n`);
    git(cwd, "add", file);
  }
  git(
    cwd,
    "-c",
    "user.email=test@example.com",
    "-c",
    "user.name=test",
    "-c",
    "commit.gpgsign=false",
    "commit",
    "-q",
    "--allow-empty",
    "-m",
    message,
  );
};

let repos = 0;
/** A remote with one commit on main, the project cloned from it, and another clone to push from. */
const makeRepos = () => {
  const name = `repo-${++repos}`;
  const bare = join(dir, `${name}.git`);
  const seed = join(dir, `${name}-seed`);
  git(dir, "init", "-q", "--bare", "-b", "main", bare);
  git(dir, "clone", "-q", bare, seed);
  commit(seed, "one", "a.txt");
  git(seed, "push", "-q", "origin", "main");
  const project = join(dir, name);
  git(dir, "clone", "-q", bare, project);
  /** Pushes a new commit to the remote's main, as someone else would. */
  const pushUpstream = (message: string, file = "a.txt") => {
    git(seed, "pull", "-q", "--ff-only");
    commit(seed, message, file);
    git(seed, "push", "-q", "origin", "main");
    return git(seed, "rev-parse", "HEAD");
  };
  return { project, pushUpstream };
};

const run = <A, E>(project: string, effect: Effect.Effect<A, E, PrimaryBranchSync | EventStore | Scope.Scope>) =>
  Effect.gen(function* () {
    yield* (yield* ProjectService).addProject(project);
    return yield* effect;
  }).pipe(
    Effect.scoped,
    Effect.provide(
      Layer.mergeAll(ProjectService.layer, PrimaryBranchSync.layer).pipe(
        Layer.provideMerge(TerminalService.layer),
        Layer.provideMerge(EventStore.layer),
        Layer.provideMerge(tempAttachmentsLayer),
        Layer.provideMerge(Database.layer(":memory:")),
        Layer.provideMerge(Git.layer),
        Layer.provideMerge(BunServices.layer),
      ),
    ),
    Effect.runPromise,
  );

/** Pulls `times` times, and gives the `GitRefsUpdated` that came of it. */
const pullTimes = (times: number, between: () => void = () => {}) =>
  Effect.gen(function* () {
    const sync = yield* PrimaryBranchSync;
    const received: Array<string> = [];
    yield* sync.updates.pipe(
      Stream.runForEach((update) => Effect.sync(() => received.push(update._tag))),
      Effect.forkScoped,
    );
    yield* Effect.sleep("10 millis");
    for (let i = 0; i < times; i++) {
      if (i > 0) between();
      yield* sync.pull;
    }
    yield* Effect.sleep("10 millis");
    return received;
  });

test("fast-forwards the checked-out primary branch to the remote's, and tells of it", async () => {
  const { project, pushUpstream } = makeRepos();
  const head = pushUpstream("two");
  expect(await run(project, pullTimes(1))).toEqual(["GitRefsUpdated"]);
  expect(git(project, "rev-parse", "main")).toBe(head);
  expect(git(project, "status", "--porcelain")).toBe("");
});

test("tells nothing when the remote has nothing new", async () => {
  const { project } = makeRepos();
  const before = git(project, "rev-parse", "main");
  expect(await run(project, pullTimes(1))).toEqual([]);
  expect(git(project, "rev-parse", "main")).toBe(before);
});

test("leaves a primary branch with commits of its own as it is", async () => {
  const { project, pushUpstream } = makeRepos();
  pushUpstream("two");
  commit(project, "mine");
  const mine = git(project, "rev-parse", "HEAD");
  // What it knows of the remote changed all the same.
  expect(await run(project, pullTimes(1))).toEqual(["GitRefsUpdated"]);
  expect(git(project, "rev-parse", "main")).toBe(mine);
  expect(git(project, "rev-list", "--count", "main..origin/main")).toBe("1");
});

test("moves the primary branch where no folder has it checked out", async () => {
  const { project, pushUpstream } = makeRepos();
  git(project, "switch", "-q", "-c", "feature");
  const head = pushUpstream("two");
  await run(project, pullTimes(1));
  expect(git(project, "rev-parse", "main")).toBe(head);
  expect(git(project, "branch", "--show-current")).toBe("feature");
});

test("leaves a checked-out primary branch with uncommitted changes as it is, even ones the pull would keep", async () => {
  const { project, pushUpstream } = makeRepos();
  const before = git(project, "rev-parse", "HEAD");
  pushUpstream("two", "c.txt");
  writeFileSync(join(project, "a.txt"), "edited\n");
  // What it knows of the remote changed all the same.
  expect(await run(project, pullTimes(1))).toEqual(["GitRefsUpdated"]);
  expect(git(project, "rev-parse", "main")).toBe(before);
  expect(git(project, "diff", "--name-only")).toBe("a.txt");
});

test("leaves a checked-out primary branch with untracked files as it is", async () => {
  const { project, pushUpstream } = makeRepos();
  const before = git(project, "rev-parse", "HEAD");
  pushUpstream("two");
  writeFileSync(join(project, "new.txt"), "new\n");
  await run(project, pullTimes(1));
  expect(git(project, "rev-parse", "main")).toBe(before);
});

test("does nothing while the setting is off", async () => {
  const { project, pushUpstream } = makeRepos();
  const before = git(project, "rev-parse", "HEAD");
  pushUpstream("two");
  const received = await run(
    project,
    Effect.gen(function* () {
      yield* (yield* EventStore).append({ _tag: "SettingsUpdated", pullPrimaryBranch: false });
      return yield* pullTimes(1);
    }),
  );
  expect(received).toEqual([]);
  expect(git(project, "rev-parse", "main")).toBe(before);
  // Not even fetched.
  expect(git(project, "rev-list", "--count", "main..origin/main")).toBe("0");
});

test("leaves out a pull asked for right after another", async () => {
  const { project, pushUpstream } = makeRepos();
  const first = pushUpstream("two");
  const received = await run(
    project,
    pullTimes(2, () => pushUpstream("three")),
  );
  expect(received).toEqual(["GitRefsUpdated"]);
  expect(git(project, "rev-parse", "main")).toBe(first);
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
    }).pipe(Effect.provide(Git.layer.pipe(Layer.provide(BunServices.layer))), Effect.runPromise);
    expect(err.message).toContain("terminal prompts disabled");
    expect(existsSync(asked)).toBe(false);
  } finally {
    server.stop(true);
  }
});
