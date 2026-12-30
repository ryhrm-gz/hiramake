import { afterAll, expect, test } from "bun:test";
import { mkdtempSync, realpathSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { Effect, Schedule } from "effect";
import { type AppEvent, placeAt } from "@hiramake/protocol";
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

test("a turn's changes are what the folder got between its start and its end, and no more", () =>
  run(
    Effect.gen(function* () {
      const turns = yield* TurnCheckpoints;
      const { repo, threadId, said, started, completed } = yield* startThread("changes");
      // The user's, before the turn.
      writeFileSync(join(repo, "mine.txt"), "mine\n");

      yield* started("turn-1");
      writeFileSync(join(repo, "a.txt"), "one\ntwo\n");
      writeFileSync(join(repo, "new.txt"), "new\n");
      const running = yield* turns.changes({ threadId });
      expect(running.turnId).toBe("turn-1");
      expect(running.running).toBe(true);
      expect(running.files.map(({ kind, path }) => [kind, path])).toEqual([
        ["modified", "a.txt"],
        ["added", "new.txt"],
      ]);

      yield* completed("turn-1");
      const recorded = yield* said((event) => event._tag === "TurnFilesChanged");
      expect(recorded).toMatchObject({ turnId: "turn-1", files: 2, additions: 2, deletions: 0 });
      // The user's, after it.
      writeFileSync(join(repo, "a.txt"), "one\ntwo\nthree\n");

      const done = yield* turns.changes({ threadId, turnId: "turn-1" });
      expect(done.running).toBe(false);
      expect(done.files.map(({ kind, path, additions }) => [kind, path, additions])).toEqual([
        ["modified", "a.txt", 1],
        ["added", "new.txt", 1],
      ]);
      const diff = yield* turns.diff({ threadId, turnId: "turn-1", file: "a.txt" });
      expect(diff.scope).toBe("turn");
      expect(diff.patch).toContain("+two");
      expect(diff.patch).not.toContain("three");
      expect(git(repo, "status", "--porcelain").split("\n").sort()).toEqual([" M a.txt", "?? mine.txt", "?? new.txt"]);
    }),
  ));

test("a turn that changed nothing says nothing, and a turn nobody kept is not found", () =>
  run(
    Effect.gen(function* () {
      const turns = yield* TurnCheckpoints;
      const { store, threadId, started, completed } = yield* startThread("nothing");
      expect((yield* Effect.flip(turns.changes({ threadId })))._tag).toBe("TurnNotRecorded");
      expect((yield* Effect.flip(turns.changes({ threadId: "no-such" })))._tag).toBe("ThreadNotFound");

      yield* started("turn-1");
      yield* completed("turn-1");
      expect((yield* turns.changes({ threadId })).files).toEqual([]);
      expect((yield* Effect.flip(turns.changes({ threadId, turnId: "turn-9" })))._tag).toBe("TurnNotRecorded");
      expect((yield* Effect.flip(turns.changes({ threadId, turnId: "../../heads/main" })))._tag).toBe(
        "TurnNotRecorded",
      );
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
