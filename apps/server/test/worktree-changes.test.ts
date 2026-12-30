import { afterAll, expect, test } from "bun:test";
import {
  chmodSync,
  mkdirSync,
  mkdtempSync,
  realpathSync,
  renameSync,
  rmSync,
  symlinkSync,
  writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { Effect } from "effect";
import { type AppEvent, type GitSpan, placeAt } from "@hiramake/protocol";
import { Git, splitPatches } from "../src/git/Git";
import { periodsOf } from "../src/git/turnPeriods";
import { WorktreeChanges } from "../src/git/WorktreeChanges";
import { RepositoryService } from "../src/repositories/RepositoryService";
import { WorktreeService } from "../src/repositories/WorktreeService";
import { EventStore, type StoredTurnEvent } from "../src/store/EventStore";
import { commitFile, git, initRepo } from "./repo";
import { testServices } from "./server";

const dir = realpathSync(mkdtempSync(join(tmpdir(), "hiramake-worktree-changes-")));
afterAll(() => rmSync(dir, { recursive: true, force: true }));

const run = (
  test: Effect.Effect<void, unknown, EventStore | Git | RepositoryService | WorktreeChanges | WorktreeService>,
) =>
  test.pipe(Effect.scoped, Effect.provide(testServices({ worktreeRoot: join(dir, "worktrees") })), Effect.runPromise);

/** A listed repository on main with one commit. */
const listed = Effect.fnUntraced(function* (name: string) {
  const repo = join(dir, name);
  initRepo(repo);
  commitFile(repo, "a.txt", "one\ntwo\nthree\n");
  yield* (yield* RepositoryService).addRepository(repo);
  return repo;
});

/** One with a worktree. */
const withWorktree = Effect.fnUntraced(function* (name: string) {
  const repo = yield* listed(name);
  const { path } = yield* (yield* WorktreeService).createWorktree(repo);
  return { repo, path };
});

const filesBetween = Effect.fnUntraced(function* (path: string, { from, to }: GitSpan) {
  const { files } = yield* (yield* WorktreeChanges).compare({ path, from, to });
  return files.map(({ kind, path, additions, deletions }) => [kind, path, additions, deletions]);
});

test("everything since the branch left its base branch is in one comparison, committed or not", () =>
  run(
    Effect.gen(function* () {
      const changes = yield* WorktreeChanges;
      const { repo, path } = yield* withWorktree("branch");
      commitFile(repo, "theirs.txt", "main moves on\n");
      commitFile(path, "a.txt", "one\n2\nthree\n");
      writeFileSync(join(path, "new.txt"), "new\n");
      const status = git(path, "status", "--porcelain");
      const all = yield* changes.changes(path);
      expect(all).toMatchObject({ baseBranch: "main", from: git(repo, "rev-parse", "HEAD~1"), reviews: [] });
      expect(yield* filesBetween(path, all)).toEqual([
        ["modified", "a.txt", 1, 1],
        ["added", "new.txt", 1, 0],
      ]);
      // As long as nothing changes, it is the same comparison, and the folder is left alone.
      expect(yield* changes.changes(path)).toEqual(all);
      expect(git(path, "status", "--porcelain")).toBe(status);
    }),
  ));

test("without a base branch it is what is not committed, and without a commit all there is", () =>
  run(
    Effect.gen(function* () {
      const changes = yield* WorktreeChanges;
      const repo = yield* listed("main-only");
      writeFileSync(join(repo, "a.txt"), "one\n");
      const all = yield* changes.changes(repo);
      expect(all).toMatchObject({ baseBranch: null, from: git(repo, "rev-parse", "HEAD") });
      expect(yield* filesBetween(repo, all)).toEqual([["modified", "a.txt", 0, 2]]);

      const unborn = join(dir, "unborn");
      initRepo(unborn);
      writeFileSync(join(unborn, "first.txt"), "first\n");
      yield* (yield* RepositoryService).addRepository(unborn);
      expect(yield* filesBetween(unborn, yield* changes.changes(unborn))).toEqual([["added", "first.txt", 1, 0]]);
      expect(yield* changes.commits(unborn)).toMatchObject({ commits: [], uncommitted: { files: 1 } });
      expect((yield* Effect.flip(changes.changes(join(dir, "nowhere"))))._tag).toBe("WorktreeNotFound");
    }),
  ));

test("a comparison gives each file its patch: links, names, modes, pictures and all", () =>
  run(
    Effect.gen(function* () {
      const changes = yield* WorktreeChanges;
      const repo = yield* listed("patches");
      writeFileSync(join(repo, "run.sh"), "echo\n");
      writeFileSync(join(repo, "old name.txt"), "the same\n");
      symlinkSync("a.txt", join(repo, "link"));
      git(repo, "add", "-A");
      git(repo, "commit", "-q", "-m", "files");
      chmodSync(join(repo, "run.sh"), 0o755);
      git(repo, "mv", "old name.txt", "新しい名前.txt");
      rmSync(join(repo, "link"));
      writeFileSync(join(repo, "link"), "a file now\n");
      writeFileSync(join(repo, "a.txt"), "one\rdiff --git a/x b/x\ntwo\nthree\n");
      writeFileSync(join(repo, "picture.bin"), Buffer.from([0, 1, 2]));
      mkdirSync(join(repo, "app/[id]"), { recursive: true });
      writeFileSync(join(repo, "app/[id]/page.ts"), "page\n");
      writeFileSync(join(repo, "large.txt"), "line\n".repeat(4000));

      const span = yield* changes.changes(repo);
      const { files, totalFiles, filesTruncated } = yield* changes.compare({ path: repo, ...span });
      expect([totalFiles, filesTruncated]).toEqual([7, false]);
      const patches = Object.fromEntries(files.map(({ path, patch }) => [path, patch]));
      expect(patches["a.txt"]).toContain("+one\rdiff --git a/x b/x\n");
      expect(patches["app/[id]/page.ts"]).toContain("+page\n");
      expect(patches["link"]).toContain("deleted file mode 120000");
      expect(patches["link"]).toContain("+a file now\n");
      expect(patches["run.sh"]).toContain("new mode 100755");
      expect(patches["新しい名前.txt"]).toContain("rename from old name.txt");
      expect(files.find(({ path }) => path === "picture.bin")).toMatchObject({ binary: true, patch: "" });
      // What is large waits until it is asked for alone.
      expect(patches["large.txt"]).toBeNull();
      const large = { path: "large.txt", origPath: null };
      const alone = yield* changes.compare({ path: repo, ...span, files: [large] });
      expect(alone.files.map(({ additions, truncated }) => [additions, truncated])).toEqual([[4000, false]]);
      expect(alone.files[0]!.patch?.match(/^\+line$/gm)).toHaveLength(4000);
      const renamed = { path: "新しい名前.txt", origPath: "old name.txt" };
      const some = yield* changes.compare({ path: repo, ...span, files: [renamed, { ...large, path: "a.txt" }] });
      expect(some.files.map(({ kind, path }) => [kind, path])).toEqual([
        ["modified", "a.txt"],
        ["renamed", "新しい名前.txt"],
      ]);
    }),
  ));

test("splitPatches keeps every line of the patches", () => {
  const one = "diff --git a/a b/a\n@@ -1 +1 @@\n-a\n+b\n";
  const two = "diff --git a/b b/b\nnew file mode 100644\n";
  expect(splitPatches("")).toEqual([]);
  expect(splitPatches(one)).toEqual([one]);
  expect(splitPatches(one + two)).toEqual([one, two]);
});

test("the commits are the branch's own, and what a merge brought is not", () =>
  run(
    Effect.gen(function* () {
      const changes = yield* WorktreeChanges;
      const { repo, path } = yield* withWorktree("commits");
      commitFile(path, "a.txt", "one\nmine\nthree\n");
      commitFile(repo, "theirs.txt", "theirs\n");
      commitFile(repo, "a.txt", "one\ntheirs\nthree\n");
      expect(() => git(path, "merge", "-q", "main")).toThrow();
      writeFileSync(join(path, "a.txt"), "one\nboth\nthree\n");
      git(path, "commit", "-q", "-a", "-m", "merge main");
      writeFileSync(join(path, "b.txt"), "b\n");

      const found = yield* changes.commits(path);
      expect(found).toMatchObject({ baseBranch: "main", remote: null, truncated: false });
      expect(yield* filesBetween(path, found.uncommitted)).toEqual([["added", "b.txt", 1, 0]]);
      expect(found.commits.map(({ subject, files }) => [subject, files])).toEqual([
        ["merge main", 1],
        ["a.txt: one mine three", 1],
      ]);
      // Only how the conflict was settled, and not the file that came with the merge.
      expect((yield* filesBetween(path, found.commits[0]!)).map(([, file]) => file)).toEqual(["a.txt"]);
      expect(found.commits[1]!.to).toBe(found.commits[1]!.oid);
      expect(yield* filesBetween(path, found.commits[1]!)).toEqual([["modified", "a.txt", 1, 1]]);
      expect(Number.isNaN(Date.parse(found.commits[0]!.at))).toBe(false);
    }),
  ));

test("without a base branch the commits are those not pushed yet", () =>
  run(
    Effect.gen(function* () {
      const changes = yield* WorktreeChanges;
      const repo = yield* listed("unpushed");
      const remote = join(dir, "unpushed.git");
      git(dir, "init", "-q", "--bare", remote);
      git(repo, "remote", "add", "origin", remote);
      expect((yield* changes.commits(repo)).commits).toHaveLength(1);
      git(repo, "push", "-q", "origin", "main");
      commitFile(repo, "b.txt", "b\n");
      const found = yield* changes.commits(repo);
      expect(found).toMatchObject({ baseBranch: null, remote: "origin" });
      expect(found.commits.map(({ subject }) => subject)).toEqual(["b.txt: b"]);
    }),
  ));

test("a past file is what it was, and one that was not there is not found", () =>
  run(
    Effect.gen(function* () {
      const changes = yield* WorktreeChanges;
      const repo = yield* listed("past");
      const at = git(repo, "rev-parse", "HEAD");
      writeFileSync(join(repo, "a.txt"), "changed\n");
      const past = (file: string) => changes.pastFile({ path: repo, at, file });
      expect(yield* past("a.txt")).toMatchObject({ content: "one\ntwo\nthree\n", binary: false, truncated: false });
      expect((yield* Effect.flip(past("b.txt")))._tag).toBe("FileNotFound");
      expect((yield* Effect.flip(past(":a.txt")))._tag).toBe("FileNotFound");
      expect((yield* Effect.flip(past("../past/a.txt")))._tag).toBe("GitCommandFailed");
    }),
  ));

test("a reviewed file counts until it changes, and then only what is new since is to be seen", () =>
  run(
    Effect.gen(function* () {
      const changes = yield* WorktreeChanges;
      const { repo, path } = yield* withWorktree("reviews");
      writeFileSync(join(path, "a.txt"), "one\n2\nthree\n");
      writeFileSync(join(path, "b.txt"), "b\n");
      const first = yield* changes.changes(path);
      const review = (file: string, { from, to }: GitSpan, reviewed = true) =>
        changes.review({ path, file, from, to, reviewed });
      yield* review("a.txt", first);
      yield* review("b.txt", first);
      expect((yield* changes.changes(path)).reviews).toEqual([
        { path: "a.txt", changed: false },
        { path: "b.txt", changed: false },
      ]);

      writeFileSync(join(path, "a.txt"), "one\n2\n3\n");
      // A commit changes no file, nor what the branch is compared from.
      git(path, "add", "-A");
      git(path, "commit", "-q", "-m", "work");
      const second = yield* changes.changes(path);
      expect(second.reviews).toEqual([
        { path: "a.txt", changed: true },
        { path: "b.txt", changed: false },
      ]);
      const since = yield* changes.compare({
        path,
        from: second.reviewed,
        to: second.to,
        files: [{ path: "a.txt", origPath: null }],
      });
      expect(since.files.map(({ patch }) => patch?.match(/^[-+]\w.*$/gm))).toEqual([["-three", "+3"]]);

      // What the user saw counts, not what the file is by now.
      yield* review("a.txt", first);
      expect((yield* changes.changes(path)).reviews).toContainEqual({ path: "a.txt", changed: true });
      yield* review("a.txt", second, false);
      expect((yield* changes.changes(path)).reviews.map(({ path }) => path)).toEqual(["b.txt"]);

      rmSync(join(path, "a.txt"));
      yield* review("a.txt", yield* changes.changes(path));
      expect((yield* changes.changes(path)).reviews).toContainEqual({ path: "a.txt", changed: false });
      writeFileSync(join(path, "a.txt"), "back\n");
      expect((yield* changes.changes(path)).reviews).toContainEqual({ path: "a.txt", changed: true });
      // One that is no longer changed has nothing to review.
      writeFileSync(join(path, "a.txt"), "one\ntwo\nthree\n");
      expect((yield* changes.changes(path)).reviews).toEqual([{ path: "b.txt", changed: false }]);

      // A folder in the place of a file that was reviewed.
      writeFileSync(join(path, "a.txt"), "1\n");
      yield* review("a.txt", yield* changes.changes(path));
      rmSync(join(path, "a.txt"));
      mkdirSync(join(path, "a.txt"));
      writeFileSync(join(path, "a.txt/c.txt"), "c\n");
      const third = yield* changes.changes(path);
      expect(third.reviews).toContainEqual({ path: "a.txt", changed: true });
      yield* review("a.txt/c.txt", third);
      expect((yield* changes.changes(path)).reviews).toEqual([
        { path: "a.txt/c.txt", changed: false },
        { path: "b.txt", changed: false },
      ]);
      // The repository's own folder has reviews of its own.
      expect((yield* changes.changes(repo)).reviews).toEqual([]);
      expect(git(repo, "for-each-ref", "refs/hiramake/reviewed/")).not.toBe("");
    }),
  ));

test("a review is over once what was reviewed is committed in the repository's own folder", () =>
  run(
    Effect.gen(function* () {
      const changes = yield* WorktreeChanges;
      const repo = yield* listed("reviews-committed");
      const reviewsOf = Effect.map(changes.changes(repo), ({ reviews }) => reviews);
      const review = Effect.fnUntraced(function* (file: string) {
        yield* changes.review({ ...(yield* changes.changes(repo)), path: repo, file, reviewed: true });
      });
      writeFileSync(join(repo, "a.txt"), "one\n2\nthree\n");
      writeFileSync(join(repo, "b.txt"), "b\n");
      yield* review("a.txt");
      yield* review("b.txt");
      git(repo, "commit", "-q", "-m", "work", "a.txt");
      expect(yield* reviewsOf).toEqual([{ path: "b.txt", changed: false }]);
      writeFileSync(join(repo, "a.txt"), "one\n2\n3\n");
      expect(yield* reviewsOf).toEqual([{ path: "b.txt", changed: false }]);

      // What is over is not kept for good.
      yield* review("a.txt");
      git(repo, "add", "-A");
      git(repo, "commit", "-q", "-m", "more");
      writeFileSync(join(repo, "c.txt"), "c\n");
      yield* review("c.txt");
      const [ref] = git(repo, "for-each-ref", "--format=%(refname)", "refs/hiramake/reviewed/").split("\n");
      expect(git(repo, "ls-tree", "-r", "--name-only", ref!)).toBe("seen/c.txt");
    }),
  ));

test("a review is over once the base branch brings other changes to the file", () =>
  run(
    Effect.gen(function* () {
      const changes = yield* WorktreeChanges;
      const { repo, path } = yield* withWorktree("reviews-base");
      commitFile(path, "a.txt", "one\ntwo\n3\n");
      commitFile(path, "b.txt", "b\n");
      const first = yield* changes.changes(path);
      for (const file of ["a.txt", "b.txt"]) yield* changes.review({ ...first, path, file, reviewed: true });
      commitFile(repo, "a.txt", "1\none\ntwo\nthree\n");
      expect((yield* changes.changes(path)).reviews).toHaveLength(2);
      git(path, "merge", "-q", "--no-edit", "main");
      expect((yield* changes.changes(path)).reviews).toEqual([{ path: "b.txt", changed: false }]);
    }),
  ));

test("what git failed to compare once is compared the next time", () =>
  run(
    Effect.gen(function* () {
      const changes = yield* WorktreeChanges;
      const { repo, path } = yield* withWorktree("fails-once");
      commitFile(path, "b.txt", "b\n");
      commitFile(path, "c.txt", "c\n");
      const tree = git(path, "rev-parse", "HEAD~1^{tree}");
      const object = join(repo, ".git/objects", tree.slice(0, 2), tree.slice(2));
      renameSync(object, `${object}-away`);
      expect((yield* Effect.flip(changes.commits(path)))._tag).toBe("GitCommandFailed");
      renameSync(`${object}-away`, object);
      expect((yield* changes.commits(path)).commits).toHaveLength(2);
    }),
  ));

const started = (threadId: string, turnId: string, more: object = {}): StoredTurnEvent => ({
  seq: 1,
  at: `at-${turnId}`,
  event: { _tag: "TurnStarted", threadId, turnId, text: `do\n${turnId}`, ...more },
});
const completed = (threadId: string, turnId: string): StoredTurnEvent => ({
  seq: 1,
  at: "",
  event: { _tag: "TurnCompleted", threadId, turnId, status: "completed" },
});

/** The periods as `<turn or ->: <from>-<to>`, where each turn is kept as `[start, end]`. */
const periods = (
  events: ReadonlyArray<StoredTurnEvent>,
  trees: Record<string, readonly [string, string?]>,
  now: string,
) =>
  periodsOf(events, {
    kept: new Map(
      [...new Set(events.map(({ event }) => event.threadId))].map((threadId) => [
        threadId,
        new Map(Object.entries(trees).map(([turnId, [start, end]]) => [turnId, { start, end }])),
      ]),
    ),
    now,
    isRunning: (_, turnId) => turnId === "running",
  }).map((period) => `${period._tag === "Turn" ? period.turnId : "-"}: ${period.from}-${period.to}`);

test("the turns come newest first, with what changed between them", () => {
  const events = [started("t", "1"), completed("t", "1"), started("t", "2"), completed("t", "2")];
  expect(periods(events, { 1: ["a", "b"], 2: ["b", "c"] }, "c")).toEqual(["2: b-c", "1: a-b"]);
  expect(periods(events, { 1: ["a", "b"], 2: ["c", "d"] }, "e")).toEqual(["-: d-e", "2: c-d", "-: b-c", "1: a-b"]);
  // A turn that changed nothing is left out.
  expect(periods(events, { 1: ["a", "a"], 2: ["a", "b"] }, "b")).toEqual(["2: a-b"]);
  // Of a turn that nothing was kept of, nobody can tell what is not its own.
  expect(periods(events, { 1: ["a", "b"] }, "e")).toEqual(["1: a-b"]);
});

test("a turn that runs goes until now, and one that was cut short until the next", () => {
  const running = [started("t", "1"), completed("t", "1"), started("t", "running")];
  expect(periods(running, { 1: ["a", "b"], running: ["b"] }, "c")).toEqual(["running: b-c", "1: a-b"]);
  const cut = [started("t", "1"), started("t", "2"), completed("t", "2")];
  expect(periods(cut, { 1: ["a"], 2: ["b", "c"] }, "c")).toEqual(["2: b-c", "1: a-b"]);
});

test("while another thread's turn runs, nothing is between the turns", () => {
  const events = [started("t", "1"), started("u", "2"), completed("t", "1"), started("t", "3"), completed("t", "3")];
  const trees = { 1: ["a", "c"], 2: ["b", "e"], 3: ["d", "e"] } as const;
  expect(periods([...events, completed("u", "2")], trees, "f")).toEqual(["-: e-f", "3: d-e", "2: b-e", "1: a-c"]);
});

test("a turn goes by its message, unless the server wrote that", () => {
  const titles = (more: object) =>
    periodsOf([started("t", "running", more)], {
      kept: new Map([["t", new Map([["running", { start: "a", end: undefined }]])]]),
      now: "b",
      isRunning: () => true,
    }).map((period) => (period._tag === "Turn" ? [period.title, period.gitAction, period.running] : []));
  expect(titles({})).toEqual([["do running", null, true]]);
  expect(titles({ gitAction: "commit" })).toEqual([[null, "commit", true]]);
  expect(titles({ usage: { _tag: "Resumed" } })).toEqual([[null, null, true]]);
});

test("the turns of all threads in the folder are listed, with how much each changed", () =>
  run(
    Effect.gen(function* () {
      const changes = yield* WorktreeChanges;
      const store = yield* EventStore;
      const repo = yield* listed("turns");
      const { repositoryId } = placeAt(yield* store.workspace, repo)!.repository;
      const start = (threadId: string) =>
        store.append({ _tag: "ThreadStarted", threadId, repositoryId, provider: "claude", cwd: repo });
      const kept = (ref: string) =>
        Effect.gen(function* () {
          while (git(repo, "for-each-ref", `refs/hiramake/turns/${ref}`) === "") yield* Effect.sleep("20 millis");
        });
      const turn = Effect.fnUntraced(function* (threadId: string, turnId: string, change: () => void) {
        const say = (event: AppEvent) => store.append(event);
        yield* say({ _tag: "TurnStarted", threadId, turnId, text: `Do ${turnId}` });
        yield* kept(`${threadId}/${turnId}/start`);
        change();
        yield* say({ _tag: "TurnCompleted", threadId, turnId, status: "completed" });
        yield* kept(`${threadId}/${turnId}/end`);
      });
      yield* start("one");
      yield* start("two");
      yield* turn("one", "turn-1", () => writeFileSync(join(repo, "a.txt"), "one\n"));
      writeFileSync(join(repo, "mine.txt"), "mine\n");
      yield* turn("two", "turn-2", () => writeFileSync(join(repo, "b.txt"), "b\nb\n"));

      const { turns, truncated } = yield* changes.turns(repo);
      expect(truncated).toBe(false);
      expect(turns).toMatchObject([
        { _tag: "Turn", threadId: "two", title: "Do turn-2", running: false, files: 1, additions: 2, deletions: 0 },
        { _tag: "Between", files: 1, additions: 1, deletions: 0 },
        { _tag: "Turn", threadId: "one", title: "Do turn-1", files: 1, additions: 0, deletions: 2 },
      ]);
      expect(yield* filesBetween(repo, turns[1]!)).toEqual([["added", "mine.txt", 1, 0]]);
    }),
  ));
