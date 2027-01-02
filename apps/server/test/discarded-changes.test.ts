import { afterAll, expect, test } from "bun:test";
import {
  chmodSync,
  existsSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  realpathSync,
  rmSync,
  statSync,
  utimesSync,
  writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { Effect, Fiber } from "effect";
import { type GitFileToPutBack, type GitLineChange, type GitSpan, placeAt } from "@hiramake/protocol";
import { DiscardedChanges } from "../src/git/DiscardedChanges";
import { Git } from "../src/git/Git";
import { withLinesBack } from "../src/git/lineChange";
import { WorktreeChanges } from "../src/git/WorktreeChanges";
import { RepositoryService } from "../src/repositories/RepositoryService";
import { WorktreeService } from "../src/repositories/WorktreeService";
import { EventStore } from "../src/store/EventStore";
import { commitFile, git, initRepo } from "./repo";
import { testServices } from "./server";

const dir = realpathSync(mkdtempSync(join(tmpdir(), "hiramake-discarded-changes-")));
afterAll(() => rmSync(dir, { recursive: true, force: true }));

type Services = DiscardedChanges | EventStore | Git | RepositoryService | WorktreeChanges | WorktreeService;

const run = (test: Effect.Effect<void, unknown, Services>) =>
  test.pipe(Effect.scoped, Effect.provide(testServices({ worktreeRoot: join(dir, "worktrees") })), Effect.runPromise);

const LINES = Array.from({ length: 12 }, (_, index) => `line ${index + 1}\n`);
const linesWith = (changed: Readonly<Record<number, string>>) =>
  LINES.map((line, index) => changed[index + 1] ?? line).join("");

/** A listed repository on main, with `files` in its one commit. */
const listed = Effect.fnUntraced(function* (name: string, files: Readonly<Record<string, string>>) {
  const repo = join(dir, name);
  initRepo(repo);
  for (const [file, text] of Object.entries(files)) writeFileSync(join(repo, file), text);
  git(repo, "add", "-A");
  git(repo, "commit", "-q", "--allow-empty", "-m", "files");
  yield* (yield* RepositoryService).addRepository(repo);
  return repo;
});

const read = (folder: string, file: string) => readFileSync(join(folder, file), "utf8");
const status = (folder: string) => git(folder, "status", "--porcelain").split("\n").filter(Boolean);
const whole = (path: string, origPath: string | null = null): GitFileToPutBack => ({ path, origPath, lines: null });
const part = (path: string, from: GitLineChange["from"], to: GitLineChange["to"]): GitFileToPutBack => ({
  path,
  origPath: null,
  lines: { from, to },
});

const uncommitted = Effect.fnUntraced(function* (path: string) {
  const { from, to } = yield* (yield* WorktreeChanges).changes(path);
  return { from, to } satisfies GitSpan;
});

test("files go back to the last commit, whatever became of them, and come back as they were", () =>
  run(
    Effect.gen(function* () {
      const changes = yield* WorktreeChanges;
      const repo = yield* listed("files", {
        "changed.txt": "one\n",
        "staged.txt": "one\n",
        "gone.txt": "one\n",
        "old name.txt": linesWith({}),
        "run.sh": "echo\n",
        "kept.txt": "one\n",
      });
      writeFileSync(join(repo, "changed.txt"), "two\n");
      writeFileSync(join(repo, "staged.txt"), "two\n");
      git(repo, "add", "staged.txt");
      rmSync(join(repo, "gone.txt"));
      git(repo, "mv", "old name.txt", "新しい[名前].txt");
      chmodSync(join(repo, "run.sh"), 0o755);
      mkdirSync(join(repo, "deep/er"), { recursive: true });
      writeFileSync(join(repo, "deep/er/new.txt"), "new\n");
      writeFileSync(join(repo, "kept.txt"), "two\n");
      const before = yield* uncommitted(repo);

      const files = [
        whole("changed.txt"),
        whole("staged.txt"),
        whole("gone.txt"),
        whole("新しい[名前].txt", "old name.txt"),
        whole("run.sh"),
        whole("deep/er/new.txt"),
      ];
      const undo = yield* changes.putBack({ path: repo, ...before, files });
      expect(status(repo)).toEqual([" M kept.txt"]);
      expect(read(repo, "changed.txt")).toBe("one\n");
      expect(statSync(join(repo, "run.sh")).mode & 0o111).toBe(0);
      // Nor is there a folder left without a file.
      expect(existsSync(join(repo, "deep"))).toBe(false);

      const redo = yield* changes.putBack({ path: repo, ...undo, files: files.map(({ path }) => whole(path)) });
      // What was not asked for is as it was: where the file moved from.
      expect(existsSync(join(repo, "old name.txt"))).toBe(true);
      expect(read(repo, "deep/er/new.txt")).toBe("new\n");
      expect(redo.to).not.toBe(before.to);
      yield* changes.putBack({ path: repo, ...undo });
      expect(yield* uncommitted(repo)).toEqual(before);
      expect(read(repo, "staged.txt")).toBe("two\n");
    }),
  ));

test("a change is seen that left the file as large as it was, right after git last looked at it", () =>
  run(
    Effect.gen(function* () {
      const changes = yield* WorktreeChanges;
      const repo = yield* listed("same-size", {});
      // Only the time and the size tell git of a change here, and the time is in the second of its index.
      git(repo, "config", "core.trustctime", "false");
      const then = new Date("2026-01-01T00:00:00Z");
      const write = (text: string) => {
        writeFileSync(join(repo, "a.txt"), text);
        utimesSync(join(repo, "a.txt"), then, then);
      };
      write("one\n");
      git(repo, "add", "-A");
      git(repo, "commit", "-q", "-m", "one");
      utimesSync(join(repo, ".git/index"), then, then);
      write("two\n");
      yield* changes.putBack({ path: repo, ...(yield* uncommitted(repo)) });
      expect(read(repo, "a.txt")).toBe("one\n");
    }),
  ));

test("without files named, all goes back at once", () =>
  run(
    Effect.gen(function* () {
      const changes = yield* WorktreeChanges;
      const repo = yield* listed("all", { "a.txt": "one\n", "b.txt": linesWith({}), ".gitignore": "ignored\n" });
      writeFileSync(join(repo, "a.txt"), "two\n");
      git(repo, "mv", "b.txt", "c.txt");
      writeFileSync(join(repo, "new.txt"), "new\n");
      writeFileSync(join(repo, "ignored"), "mine\n");
      const before = yield* uncommitted(repo);
      const undo = yield* changes.putBack({ path: repo, ...before });
      expect(status(repo)).toEqual([]);
      expect(read(repo, "ignored")).toBe("mine\n");
      yield* changes.putBack({ path: repo, ...undo });
      expect(yield* uncommitted(repo)).toEqual(before);
    }),
  ));

test("in a repository without a commit, a file goes away", () =>
  run(
    Effect.gen(function* () {
      const changes = yield* WorktreeChanges;
      const repo = join(dir, "unborn");
      initRepo(repo);
      writeFileSync(join(repo, "a.txt"), "a\n");
      writeFileSync(join(repo, "b.txt"), "b\n");
      git(repo, "add", "-A");
      yield* (yield* RepositoryService).addRepository(repo);
      const undo = yield* changes.putBack({ path: repo, ...(yield* uncommitted(repo)), files: [whole("a.txt")] });
      expect(status(repo)).toEqual(["A  b.txt"]);
      yield* changes.putBack({ path: repo, ...undo, files: [whole("a.txt")] });
      expect(read(repo, "a.txt")).toBe("a\n");
    }),
  ));

test("what the branch has committed goes back to where it left its base branch, and the commits stay", () =>
  run(
    Effect.gen(function* () {
      const changes = yield* WorktreeChanges;
      const repo = yield* listed("branch", { "a.txt": "one\n" });
      const { path } = yield* (yield* WorktreeService).createWorktree(repo);
      commitFile(path, "a.txt", "two\n");
      commitFile(path, "new.txt", "new\n");
      const head = git(path, "rev-parse", "HEAD");
      const { from, to } = yield* changes.changes(path);
      yield* changes.putBack({ path, from, to, files: [whole("a.txt"), whole("new.txt")] });
      expect(git(path, "rev-parse", "HEAD")).toBe(head);
      expect(status(path)).toEqual([" M a.txt", " D new.txt"]);
      expect(read(path, "a.txt")).toBe("one\n");
    }),
  ));

test("one change in a file goes back alone, whatever has changed elsewhere in it since", () =>
  run(
    Effect.gen(function* () {
      const changes = yield* WorktreeChanges;
      const repo = yield* listed("part", { "a.txt": linesWith({}) });
      const text = linesWith({ 2: "two\nand a half\n", 6: "", 11: "eleven\n" });
      writeFileSync(join(repo, "a.txt"), text);
      const seen = yield* uncommitted(repo);
      const second = part("a.txt", { start: 2, count: 1 }, { start: 2, count: 2 });
      const undo = yield* changes.putBack({ path: repo, ...seen, files: [second] });
      expect(read(repo, "a.txt")).toBe(linesWith({ 6: "", 11: "eleven\n" }));

      // The page may not have read the changes again yet, and its numbers are those of before.
      const sixth = part("a.txt", { start: 6, count: 1 }, { start: 7, count: 0 });
      yield* changes.putBack({ path: repo, ...seen, files: [sixth] });
      expect(read(repo, "a.txt")).toBe(linesWith({ 11: "eleven\n" }));

      // Only what went with the first comes back.
      yield* changes.putBack({ path: repo, ...undo, files: [whole("a.txt")] });
      expect(read(repo, "a.txt")).toBe(linesWith({ 2: "two\nand a half\n", 11: "eleven\n" }));
    }),
  ));

test("what is new since the review goes back to what was reviewed", () =>
  run(
    Effect.gen(function* () {
      const changes = yield* WorktreeChanges;
      const repo = yield* listed("reviewed", { "a.txt": linesWith({}) });
      const reviewed = linesWith({ 2: "two\n" });
      writeFileSync(join(repo, "a.txt"), reviewed);
      yield* changes.review({ path: repo, file: "a.txt", ...(yield* uncommitted(repo)), reviewed: true });
      writeFileSync(join(repo, "a.txt"), linesWith({ 2: "two\n", 6: "six\n", 11: "eleven\n" }));
      const now = yield* changes.changes(repo);
      expect(now.reviews).toEqual([{ path: "a.txt", changed: true }]);
      const sinceReview = { from: now.reviewed, to: now.to };
      const sixth = part("a.txt", { start: 6, count: 1 }, { start: 6, count: 1 });
      yield* changes.putBack({ path: repo, ...sinceReview, files: [sixth] });
      expect(read(repo, "a.txt")).toBe(linesWith({ 2: "two\n", 11: "eleven\n" }));
      yield* changes.putBack({ path: repo, ...sinceReview, files: [whole("a.txt")] });
      expect(read(repo, "a.txt")).toBe(reviewed);
      expect((yield* changes.changes(repo)).reviews).toEqual([{ path: "a.txt", changed: false }]);
    }),
  ));

test("nothing is touched where a file is another in the same place since", () =>
  run(
    Effect.gen(function* () {
      const changes = yield* WorktreeChanges;
      const repo = yield* listed("moved-on", { "a.txt": linesWith({}), "b.txt": "one\n" });
      writeFileSync(join(repo, "a.txt"), linesWith({ 2: "two\n" }));
      writeFileSync(join(repo, "b.txt"), "two\n");
      writeFileSync(join(repo, "new.txt"), "new\n");
      const seen = yield* uncommitted(repo);
      writeFileSync(join(repo, "a.txt"), linesWith({ 2: "zwei\n" }));
      writeFileSync(join(repo, "new.txt"), "newer\n");
      const failed = yield* Effect.flip(changes.putBack({ path: repo, ...seen }));
      expect(failed).toMatchObject({ _tag: "FilesChangedSince", files: ["a.txt", "new.txt"] });
      expect(read(repo, "b.txt")).toBe("two\n");
      // Lines that are not there are another file's.
      const beyond = part("b.txt", { start: 9, count: 1 }, { start: 9, count: 1 });
      expect(yield* Effect.flip(changes.putBack({ path: repo, ...seen, files: [beyond] }))).toMatchObject({
        _tag: "FilesChangedSince",
        files: ["b.txt"],
      });
    }),
  ));

test("a file does not come back over another that is in its place, which would go without a word", () =>
  run(
    Effect.gen(function* () {
      const changes = yield* WorktreeChanges;
      const refused = Effect.fnUntraced(function* (repo: string, span: GitSpan, file: string, inTheWay: string) {
        const failed = yield* Effect.flip(changes.putBack({ path: repo, ...span, files: [whole(file)] }));
        expect(failed).toMatchObject({ _tag: "GitCommandFailed", message: expect.stringContaining(`"${inTheWay}"`) });
      });

      const folder = yield* listed("folder-now", { foo: "one\n" });
      rmSync(join(folder, "foo"));
      mkdirSync(join(folder, "foo"));
      writeFileSync(join(folder, "foo/a.txt"), "a\n");
      const span = yield* uncommitted(folder);
      yield* refused(folder, span, "foo", "foo/a.txt");
      expect(read(folder, "foo/a.txt")).toBe("a\n");
      // With what is in its place going too, it does.
      const undo = yield* changes.putBack({ path: folder, ...span });
      expect(read(folder, "foo")).toBe("one\n");
      yield* changes.putBack({ path: folder, ...undo });
      expect(read(folder, "foo/a.txt")).toBe("a\n");
      writeFileSync(join(folder, ".gitignore"), "*.log\n");
      writeFileSync(join(folder, "foo/mine.log"), "mine\n");
      yield* Effect.flip(changes.putBack({ path: folder, ...(yield* uncommitted(folder)) }));
      expect(read(folder, "foo/mine.log")).toBe("mine\n");
      expect(read(folder, "foo/a.txt")).toBe("a\n");

      const file = yield* listed("file-now", { ".gitignore": "" });
      mkdirSync(join(file, "foo"));
      commitFile(file, "foo/a.txt", "a\n");
      rmSync(join(file, "foo"), { recursive: true });
      writeFileSync(join(file, "foo"), "one\n");
      yield* refused(file, yield* uncommitted(file), "foo/a.txt", "foo");
      expect(read(file, "foo")).toBe("one\n");
      // Nor where git ignores it, and so has no copy of it anywhere.
      writeFileSync(join(file, ".gitignore"), "/foo\n");
      yield* refused(file, yield* uncommitted(file), "foo/a.txt", "foo");
      expect(read(file, "foo")).toBe("one\n");

      const ignored = yield* listed("ignored-now", { "secret.local": "theirs\n" });
      const from = git(ignored, "rev-parse", "HEAD");
      git(ignored, "rm", "-q", "secret.local");
      commitFile(ignored, ".gitignore", "secret.local\n");
      writeFileSync(join(ignored, "secret.local"), "mine\n");
      yield* refused(ignored, { from, to: (yield* uncommitted(ignored)).to }, "secret.local", "secret.local");
      expect(read(ignored, "secret.local")).toBe("mine\n");
    }),
  ));

test("a file that is changed at the last moment has nothing touched, nor taken off the stage", () =>
  run(
    Effect.gen(function* () {
      const repo = yield* listed("late", { "a.txt": "one\n", "b.txt": "one\n" });
      writeFileSync(join(repo, "a.txt"), "two\n");
      writeFileSync(join(repo, "b.txt"), "two\n");
      git(repo, "add", "-A");
      const services = yield* Git;
      const past = yield* services.treeEntries(repo, "HEAD");
      let kept = 0;
      const change = services.changeFiles(repo, {
        change: () =>
          Effect.as(
            Effect.sync(() => writeFileSync(join(repo, "b.txt"), "and three\n")),
            past,
          ),
        keep: () => Effect.sync(() => void kept++),
      });
      yield* Effect.flip(change);
      expect(status(repo)).toEqual(["M  a.txt", "MM b.txt"]);
      expect(read(repo, "b.txt")).toBe("and three\n");
      expect(kept).toBe(0);
    }),
  ));

test("it is done to the end, and the folder before is kept, also where nobody waits for it any more", () =>
  run(
    Effect.gen(function* () {
      const repo = yield* listed("left", { "a.txt": "one\n" });
      writeFileSync(join(repo, "a.txt"), "two\n");
      const span = yield* uncommitted(repo);
      const putBack = (yield* DiscardedChanges).putBack(repo, span);
      yield* Fiber.interrupt(yield* Effect.forkChild(putBack, { startImmediately: true }));
      expect(read(repo, "a.txt")).toBe("one\n");
      const [before] = git(repo, "for-each-ref", "--format=%(refname)", "refs/hiramake/discarded/").split("\n");
      expect(git(repo, "show", `${before}:a.txt`)).toBe("two");
    }),
  ));

test("a repository in the repository is not put back, and is left alone where all else is", () =>
  run(
    Effect.gen(function* () {
      const changes = yield* WorktreeChanges;
      const repo = yield* listed("outer", { "a.txt": "one\n" });
      const inner = join(repo, "inner");
      initRepo(inner);
      commitFile(inner, "b.txt", "b\n");
      const only = yield* uncommitted(repo);
      for (const files of [
        undefined,
        [whole("inner")],
        [part("inner", { start: 1, count: 0 }, { start: 1, count: 1 })],
      ]) {
        expect(yield* Effect.flip(changes.putBack({ path: repo, ...only, files }))).toMatchObject({
          _tag: "GitCommandFailed",
          message: expect.stringContaining('"inner"'),
        });
      }
      writeFileSync(join(repo, "a.txt"), "two\n");
      const undo = yield* changes.putBack({ path: repo, ...(yield* uncommitted(repo)) });
      expect(status(repo)).toEqual(["?? inner/"]);
      yield* changes.putBack({ path: repo, ...undo });
      expect(read(repo, "a.txt")).toBe("two\n");
      expect(read(inner, "b.txt")).toBe("b\n");
    }),
  ));

test("a file with conflicts is not put back, as git would take it for resolved", () =>
  run(
    Effect.gen(function* () {
      const changes = yield* WorktreeChanges;
      const repo = yield* listed("conflicts", { "a.txt": "one\n", "b.txt": "one\n" });
      git(repo, "checkout", "-q", "-b", "other");
      commitFile(repo, "a.txt", "theirs\n");
      git(repo, "checkout", "-q", "main");
      commitFile(repo, "a.txt", "ours\n");
      expect(() => git(repo, "merge", "-q", "other")).toThrow();
      writeFileSync(join(repo, "b.txt"), "two\n");
      const span = yield* uncommitted(repo);
      for (const files of [undefined, [whole("a.txt")]]) {
        expect(yield* Effect.flip(changes.putBack({ path: repo, ...span, files }))).toMatchObject({
          _tag: "GitCommandFailed",
          message: expect.stringContaining('"a.txt"'),
        });
      }
      expect(status(repo)).toEqual(["UU a.txt", " M b.txt"]);
      yield* changes.putBack({ path: repo, ...span, files: [whole("b.txt")] });
      expect(status(repo)).toEqual(["UU a.txt"]);
    }),
  ));

test("a moment is never taken for an option of git", () =>
  run(
    Effect.gen(function* () {
      const changes = yield* WorktreeChanges;
      const repo = yield* listed("options", { "a.txt": "one\n" });
      const outside = join(dir, "written-by-git");
      const span = { from: `--output=${outside}`, to: "HEAD" };
      yield* Effect.flip(changes.putBack({ path: repo, ...span }));
      yield* Effect.flip(changes.putBack({ path: repo, ...span, files: [whole("a.txt")] }));
      yield* Effect.flip(changes.compare({ path: repo, ...span }));
      expect(existsSync(outside)).toBe(false);
    }),
  ));

test(
  "only the last checkpoints are kept of a folder, and none once it is off the list",
  () =>
    run(
      Effect.gen(function* () {
        const changes = yield* WorktreeChanges;
        const repo = yield* listed("kept", { "a.txt": "one\n" });
        const refs = () => git(repo, "for-each-ref", "refs/hiramake/discarded/").split("\n").filter(Boolean);
        for (let round = 0; round < 23; round++) {
          writeFileSync(join(repo, "a.txt"), `round ${round}\n`);
          yield* changes.putBack({ path: repo, ...(yield* uncommitted(repo)) });
        }
        expect(refs()).toHaveLength(20);
      }),
    ),
  30_000,
);

test("nothing is put back while a turn runs in the folder", () =>
  run(
    Effect.gen(function* () {
      const store = yield* EventStore;
      const changes = yield* WorktreeChanges;
      const repo = yield* listed("at-work", { "a.txt": "one\n" });
      const { repositoryId } = placeAt(yield* store.workspace, repo)!.repository;
      const [threadId, turnId] = ["at-work", "turn"];
      yield* store.append({ _tag: "ThreadStarted", threadId, repositoryId, provider: "claude", cwd: repo });
      yield* store.append({ _tag: "TurnStarted", threadId, turnId, text: "Go" });
      writeFileSync(join(repo, "a.txt"), "two\n");
      const span = yield* uncommitted(repo);
      expect(yield* Effect.flip(changes.putBack({ path: repo, ...span }))).toMatchObject({ _tag: "TurnInProgress" });
      expect(read(repo, "a.txt")).toBe("two\n");
      yield* store.append({ _tag: "TurnCompleted", threadId, turnId, status: "completed" });
      yield* changes.putBack({ path: repo, ...span });
      expect(read(repo, "a.txt")).toBe("one\n");
    }),
  ));

test("lines go back as the bytes they were", () => {
  const bytes = (text: string) => Buffer.from(text, "latin1");
  const back = (now: string, past: string, from: GitLineChange["from"], to: GitLineChange["to"]) => {
    const content = withLinesBack(bytes(now), bytes(past), { from, to });
    return content && Buffer.from(content).toString("latin1");
  };
  const at = (start: number, count: number) => ({ start, count });
  expect(back("a\r\nX\nc\r\n", "a\r\n\xe9\r\nc\r\n", at(2, 1), at(2, 1))).toBe("a\r\n\xe9\r\nc\r\n");
  // Without a newline at the end, before or now.
  expect(back("a\nb\n", "a\nb", at(2, 1), at(2, 1))).toBe("a\nb");
  expect(back("a\nb", "a\n", at(2, 0), at(2, 1))).toBe("a\n");
  expect(back("a\n", "a\nb", at(2, 1), at(2, 0))).toBe("a\nb");
  expect(back("", "a\nb\n", at(1, 2), at(1, 0))).toBe("a\nb\n");
  expect(back("x\na\n", "a\n", at(1, 0), at(1, 1))).toBe("a\n");
  expect(back("a\n", "a\n", at(3, 1), at(1, 1))).toBeUndefined();
});
