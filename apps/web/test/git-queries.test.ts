import { expect, test } from "bun:test";
import { AsyncResult } from "effect/reactivity";
import { Effect, Layer, Queue, Ref, Stream } from "effect";
import { HttpClient, HttpClientResponse } from "effect/http";
import { Query } from "effect/ui";
import {
  WorktreeGitChanges,
  WorktreeGitComparison,
  WorktreeGitStatus,
  WorktreePastFile,
} from "../src/services/GitQueries";
import { GIT_COMPARISON_READS, GIT_READS, GIT_STATUS_READS, GitReads } from "../src/services/GitReads";
import { makeGitStatus } from "../src/fixtures/git";
import { HiramakeClient } from "../src/services/HiramakeClient";
import { ShownWorktree } from "../src/services/ShownWorktree";
import { workbenchConnection } from "../src/fixtures/connection";

/**
 * A server that answers a request only when told to. `open` has the paths of the worktrees that it is asked for now, and
 * the request's own where that names none.
 */
const heldServer = Effect.gen(function* () {
  const open: Array<string> = [];
  const answers = yield* Queue.unbounded<void>();
  const layer = HiramakeClient.layer.pipe(
    Layer.provide([
      workbenchConnection,
      Layer.succeed(
        HttpClient.HttpClient,
        HttpClient.make((req, url) => {
          const path = url.searchParams.get("path") ?? url.pathname;
          return Effect.sync(() => open.push(path)).pipe(
            Effect.andThen(Queue.take(answers)),
            Effect.as(HttpClientResponse.fromWeb(req, Response.json(makeGitStatus(path)))),
            Effect.ensuring(Effect.sync(() => open.splice(open.indexOf(path), 1))),
          );
        }),
      ),
    ]),
  );
  const answer = Queue.offer(answers, undefined).pipe(Effect.andThen(settled));
  return { open, answer: (times: number) => Effect.repeat(answer, { times: times - 1 }), layer };
});

/** Enough turns of the event loop for all that can go on without an answer, however long each takes. */
const settled = Effect.sleep("1 millis").pipe(Effect.repeat({ times: 9 }), Effect.asVoid);

const paths = Array.from({ length: GIT_STATUS_READS * 2 }, (_, i) => `/wt/${i}`);

/** Watches the status of each worktree in `paths`, as the sidebar does, and tells which have been read. */
const watchStatuses = Effect.gen(function* () {
  const read = new Set<string>();
  yield* Effect.forEach(paths, (path) =>
    WorktreeGitStatus.changes({ path }).pipe(
      Stream.runForEach((status) =>
        Effect.sync(() => (AsyncResult.isSuccess(status) && !status.waiting ? read.add(path) : read.delete(path))),
      ),
      Effect.forkChild,
    ),
  );
  yield* settled;
  return read;
});

const queries = Layer.mergeAll(
  WorktreeGitStatus.layer,
  WorktreeGitChanges.layer,
  WorktreeGitComparison.layer,
  WorktreePastFile.layer,
);

const run = (
  body: (
    server: Effect.Success<typeof heldServer>,
  ) => Effect.Effect<void, never, Layer.Success<typeof queries> | ShownWorktree | Query.Cache>,
) =>
  Effect.gen(function* () {
    const server = yield* heldServer;
    yield* body(server).pipe(
      Effect.provide(
        queries.pipe(
          Layer.provide([server.layer, GitReads.layer]),
          Layer.provideMerge(ShownWorktree.layer),
          Layer.merge(Query.layer()),
        ),
      ),
    );
  }).pipe(Effect.runPromise);

test("the statuses of many worktrees are read a few at a time, and what is shown doesn't wait for them", () =>
  run(({ open, answer }) =>
    Effect.gen(function* () {
      const read = yield* watchStatuses;
      expect(open).toEqual(paths.slice(0, GIT_STATUS_READS));

      yield* WorktreeGitChanges.prefetch({ path: "/wt/shown" });
      yield* settled;
      expect(open).toEqual([...paths.slice(0, GIT_STATUS_READS), "/wt/shown"]);

      yield* answer(1);
      expect(open).toHaveLength(GIT_STATUS_READS + 1);
      yield* answer(paths.length);
      expect(open).toEqual([]);
      expect(read.size).toBe(paths.length);
    }),
  ));

test("all that is read of git together leaves a connection for what the user does", () =>
  run(({ open, answer }) =>
    Effect.gen(function* () {
      const [from, to] = ["a".repeat(40), "b".repeat(40)] as const;
      for (const file of ["1", "2", "3"]) {
        yield* WorktreeGitComparison.prefetch({ path: "/wt/shown", from, to, files: [{ path: file, origPath: null }] });
        yield* WorktreePastFile.prefetch({ path: "/wt/shown", at: from, file });
      }
      yield* settled;
      expect(open).toHaveLength(GIT_COMPARISON_READS);

      yield* watchStatuses;
      yield* WorktreeGitChanges.prefetch({ path: "/wt/shown" });
      yield* settled;
      const reads = 6 + paths.length + 1;
      for (let left = reads; left > 0; left--) {
        expect(open).toHaveLength(Math.min(GIT_READS, left));
        yield* answer(1);
      }
      expect(open).toEqual([]);
    }),
  ));

test("a status read that is cancelled to be read again gives its place back", () =>
  run(({ open, answer }) =>
    Effect.gen(function* () {
      const read = yield* watchStatuses;
      // Those on their way and those still waiting, over and over, as while agents work.
      yield* Effect.repeat(WorktreeGitStatus.invalidate().pipe(Effect.andThen(settled)), { times: 4 });
      expect(open).toHaveLength(GIT_STATUS_READS);

      yield* answer(paths.length);
      expect(open).toEqual([]);
      expect(read.size).toBe(paths.length);
    }),
  ));

test("the shown worktree's status is read first, and at once while others are read", () =>
  run(({ open, answer }) =>
    Effect.gen(function* () {
      yield* watchStatuses;
      yield* answer(paths.length);
      const last = paths.at(-1)!;
      yield* ShownWorktree.use((shown) => Ref.set(shown, last));

      yield* WorktreeGitStatus.invalidate();
      yield* settled;
      expect(open).toEqual([last, ...paths.slice(0, GIT_STATUS_READS)]);

      yield* answer(1);
      expect(open).toEqual(paths.slice(0, GIT_STATUS_READS));
      yield* WorktreeGitStatus.invalidate({ path: last });
      yield* settled;
      expect(open).toEqual([...paths.slice(0, GIT_STATUS_READS), last]);
    }),
  ));
