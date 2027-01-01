import { afterAll, expect, test } from "bun:test";
import { mkdtempSync, realpathSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { Effect, Schedule } from "effect";
import { type AppEvent, MAX_TURN_FILES, placeAt } from "@hiramake/protocol";
import { TurnCheckpoints } from "../src/git/TurnCheckpoints";
import { RepositoryService } from "../src/repositories/RepositoryService";
import { EventStore } from "../src/store/EventStore";
import { commitFile, git, initRepo } from "./repo";
import { testServices } from "./server";

const dir = realpathSync(mkdtempSync(join(tmpdir(), "hiramake-turn-checkpoints-")));
afterAll(() => rmSync(dir, { recursive: true, force: true }));

const TURN_REFS = "refs/hiramake/turns/";
const refs = (repo: string) => git(repo, "for-each-ref", "--format=%(refname)", TURN_REFS).split("\n").filter(Boolean);

/** Waits until `found` gives something. */
const eventually = <A>(found: Effect.Effect<A | undefined>) =>
  found.pipe(
    Effect.flatMap((value) => (value === undefined ? Effect.fail("not yet" as const) : Effect.succeed(value))),
    Effect.retry({ times: 250, schedule: Schedule.spaced("20 millis") }),
    Effect.orDie,
  );

/** A repository with a thread in its folder, which no agent runs. */
const startThread = Effect.fnUntraced(function* (name: string) {
  const repo = join(dir, name);
  initRepo(repo);
  commitFile(repo, "a.txt", "one\n");
  const store = yield* EventStore;
  yield* (yield* RepositoryService).addRepository(repo);
  const { repositoryId } = placeAt(yield* store.workspace, repo)!.repository;
  const threadId = `thread-${name}`;
  yield* store.append({ _tag: "ThreadStarted", threadId, repositoryId, provider: "claude", cwd: repo });
  const said = <E extends AppEvent>(is: (event: AppEvent) => event is E) =>
    eventually(Effect.map(store.threadEvents(threadId, 0), (events) => events.map(({ event }) => event).findLast(is)));
  const started = (turnId: string) =>
    store
      .append({ _tag: "TurnStarted", threadId, turnId, text: "go" })
      .pipe(Effect.andThen(eventually(Effect.sync(() => refs(repo).find((ref) => ref.endsWith(`${turnId}/start`))))));
  const completed = (turnId: string) =>
    store
      .append({ _tag: "TurnCompleted", threadId, turnId, status: "completed" })
      .pipe(Effect.andThen(eventually(Effect.sync(() => refs(repo).find((ref) => ref.endsWith(`${turnId}/end`))))));
  return { repo, store, threadId, said, started, completed };
});

const run = (test: Effect.Effect<void, unknown, EventStore | RepositoryService | TurnCheckpoints>) =>
  test.pipe(Effect.scoped, Effect.provide(testServices()), Effect.runPromise);

test("a turn's checkpoints say how the folder was at its start and at its end", () =>
  run(
    Effect.gen(function* () {
      const turns = yield* TurnCheckpoints;
      const { repo, threadId, said, started, completed } = yield* startThread("changes");
      // The user's, before the turn.
      writeFileSync(join(repo, "mine.txt"), "mine\n");
      yield* started("turn-1");
      expect((yield* turns.kept(repo)).get(threadId)?.get("turn-1")?.end).toBeUndefined();
      writeFileSync(join(repo, "a.txt"), "one\ntwo\n");
      writeFileSync(join(repo, "new.txt"), "new\n");
      yield* completed("turn-1");
      const recorded = yield* said((event) => event._tag === "TurnFilesChanged");
      expect(recorded).toMatchObject({ turnId: "turn-1", files: 2, additions: 2, deletions: 0 });
      expect(recorded.list).toEqual([
        { path: "a.txt", origPath: null, kind: "modified", additions: 1, deletions: 0, binary: false },
        { path: "new.txt", origPath: null, kind: "added", additions: 1, deletions: 0, binary: false },
      ]);

      const { start, end } = (yield* turns.kept(repo)).get(threadId)!.get("turn-1")!;
      expect(git(repo, "diff", "--name-status", start, end!).split("\n")).toEqual(["M\ta.txt", "A\tnew.txt"]);
      expect(git(repo, "status", "--porcelain").split("\n").sort()).toEqual([" M a.txt", "?? mine.txt", "?? new.txt"]);
    }),
  ));

test("a turn that changed very many files names only the first of them, and counts all", () =>
  run(
    Effect.gen(function* () {
      const { repo, said, started, completed } = yield* startThread("many");
      yield* started("turn-1");
      for (let i = 0; i < MAX_TURN_FILES + 5; i++) {
        writeFileSync(join(repo, `new-${String(i).padStart(3, "0")}.txt`), "new\n");
      }
      yield* completed("turn-1");
      const recorded = yield* said((event) => event._tag === "TurnFilesChanged");
      expect(recorded).toMatchObject({ files: MAX_TURN_FILES + 5, additions: MAX_TURN_FILES + 5 });
      expect(recorded.list).toHaveLength(MAX_TURN_FILES);
      expect(recorded.list?.at(-1)?.path).toBe(`new-${String(MAX_TURN_FILES - 1).padStart(3, "0")}.txt`);
    }),
  ));

test("a turn that changed nothing says nothing", () =>
  run(
    Effect.gen(function* () {
      const { store, threadId, started, completed } = yield* startThread("nothing");
      yield* started("turn-1");
      yield* completed("turn-1");
      const events = (yield* store.threadEvents(threadId, 0)).map(({ event }) => event._tag);
      expect(events).not.toContain("TurnFilesChanged");
    }),
  ));

test("the checkpoints of a thread go with it", () =>
  run(
    Effect.gen(function* () {
      const { repo, store, threadId, started, completed } = yield* startThread("deleted");
      yield* started("turn-1");
      yield* completed("turn-1");
      expect(refs(repo)).toHaveLength(2);
      yield* store.append({ _tag: "ThreadDeleted", threadId });
      yield* eventually(Effect.sync(() => (refs(repo).length === 0 ? true : undefined)));
    }),
  ));
