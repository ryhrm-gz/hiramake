import { Context, Effect, Layer, Semaphore, Stream } from "effect";
import {
  GitCommandFailed,
  type GitFileDiff,
  type GitTurnChanges,
  type StoredEvent,
  ThreadNotFound,
  TurnNotRecorded,
} from "@hiramake/protocol";
import { EventStore } from "../store/EventStore";
import { Git, MAX_STATUS_FILES } from "./Git";

/**
 * Where the checkpoints are named: `<thread>/<turn>/start` and `…/end`. Refs that git shows nowhere and pushes nowhere,
 * but keeps the commits of, and that all worktrees of a repository share.
 */
const TURN_REFS = "refs/hiramake/turns";

/** The thread that a ref below `prefix` is of. */
const threadOf = (ref: string, prefix: string) => ref.slice(prefix.length + 1).split("/", 1)[0]!;

type Moment = "start" | "end";

const turnRef = (threadId: string, turnId: string, moment: Moment) => `${TURN_REFS}/${threadId}/${turnId}/${moment}`;

/** Whether `part` can be one part of a ref's name. The ids are the server's own, but they come back from outside. */
const isRefPart = (part: string) => /^[A-Za-z0-9][A-Za-z0-9_-]*$/.test(part);

type TurnError = ThreadNotFound | TurnNotRecorded | GitCommandFailed;

/**
 * Keeps what each thread's folder is when a turn starts and when it ends, as checkpoints in the folder's repository,
 * and tells from them what changed during a turn. It is all that changed there meanwhile: what another thread in the
 * same folder or the user did is not told apart from what the agent did.
 */
export class TurnCheckpoints extends Context.Service<
  TurnCheckpoints,
  {
    /** What changed during a turn, the thread's last one if none is named. */
    changes(input: {
      readonly threadId: string;
      readonly turnId?: string | undefined;
    }): Effect.Effect<GitTurnChanges, TurnError>;
    diff(input: {
      readonly threadId: string;
      readonly turnId: string;
      readonly file: string;
      readonly origPath?: string | undefined;
    }): Effect.Effect<GitFileDiff, TurnError>;
  }
>()("hiramake/server/TurnCheckpoints") {
  static readonly layer = Layer.effect(
    TurnCheckpoints,
    Effect.gen(function* () {
      const store = yield* EventStore;
      const git = yield* Git;
      const scope = yield* Effect.scope;

      // A thread's checkpoints are taken in the order of its turns.
      const locks = new Map<string, Semaphore.Semaphore>();
      const withThreadLock = (threadId: string) => {
        let lock = locks.get(threadId);
        if (!lock) {
          lock = Semaphore.makeUnsafe(1);
          locks.set(threadId, lock);
        }
        return Semaphore.withPermits(lock, 1);
      };

      const keep = Effect.fnUntraced(function* (cwd: string, ref: string) {
        const commit = yield* git.checkpoint(cwd);
        yield* git.setRef(cwd, ref, commit);
        return commit;
      });

      /**
       * The checkpoint of a turn's start is taken as the agent gets the message, which is well before it changes a file.
       * That of its end tells what changed, if anything did.
       */
      const record = Effect.fnUntraced(
        function* (event: Extract<StoredEvent["event"], { readonly _tag: "TurnStarted" | "TurnCompleted" }>) {
          const { threadId, turnId } = event;
          const thread = (yield* store.workspace).threads.get(threadId);
          if (thread === undefined || !(yield* git.isRepository(thread.cwd))) return;
          const { cwd } = thread;
          if (event._tag === "TurnStarted") {
            yield* keep(cwd, turnRef(threadId, turnId, "start"));
            return;
          }
          const start = yield* git.resolveRef(cwd, turnRef(threadId, turnId, "start"));
          if (start === undefined) return;
          const end = yield* keep(cwd, turnRef(threadId, turnId, "end"));
          const files = yield* git.changesBetween(cwd, start, end);
          if (files.length === 0) return;
          yield* store.append({
            _tag: "TurnFilesChanged",
            threadId,
            turnId,
            files: files.length,
            additions: files.reduce((sum, file) => sum + (file.additions ?? 0), 0),
            deletions: files.reduce((sum, file) => sum + (file.deletions ?? 0), 0),
          });
        },
        Effect.catch((err) => Effect.logWarning(`No checkpoint of the turn: ${err.message}`)),
      );

      /** Drops the checkpoints of threads that are gone, in every project's repository. */
      const prune = Effect.gen(function* () {
        const { projects, threads } = yield* store.workspace;
        for (const { cwd } of projects.values()) {
          yield* Effect.gen(function* () {
            const refs = yield* git.listRefs(cwd, `${TURN_REFS}/`);
            yield* git.deleteRefs(
              cwd,
              refs.filter((ref) => !threads.has(threadOf(ref, TURN_REFS))),
            );
          }).pipe(Effect.ignore);
        }
      }).pipe(Semaphore.withPermits(Semaphore.makeUnsafe(1), 1));

      yield* store.live.pipe(
        Stream.runForEach(({ event }) => {
          if (event._tag === "TurnStarted" || event._tag === "TurnCompleted") {
            return record(event).pipe(withThreadLock(event.threadId), Effect.forkIn(scope), Effect.asVoid);
          }
          if (event._tag === "ThreadDeleted") {
            locks.delete(event.threadId);
            return prune.pipe(Effect.forkIn(scope), Effect.asVoid);
          }
          return Effect.void;
        }),
        Effect.forkScoped({ startImmediately: true }),
      );
      yield* Effect.forkScoped(prune);

      /**
       * The folder and the two checkpoints of a turn. One that has no end, as it still runs or was cut short with the
       * server, is compared with the folder as it is.
       */
      const turnOf = Effect.fnUntraced(function* (threadId: string, named: string | undefined) {
        const thread = (yield* store.workspace).threads.get(threadId);
        if (thread === undefined) return yield* new ThreadNotFound({ threadId });
        const { cwd } = thread;
        const none = new TurnNotRecorded({ threadId });
        if (!isRefPart(threadId) || (named !== undefined && !isRefPart(named))) return yield* none;
        return yield* Effect.gen(function* () {
          const last = (yield* git.listRefs(cwd, `${TURN_REFS}/${threadId}/`)).find((ref) => ref.endsWith("/start"));
          const turnId = named ?? last?.split("/").at(-2);
          if (turnId === undefined) return yield* none;
          const start = yield* git.resolveRef(cwd, turnRef(threadId, turnId, "start"));
          if (start === undefined) return yield* none;
          const end = yield* git.resolveRef(cwd, turnRef(threadId, turnId, "end"));
          return {
            cwd,
            turnId,
            start,
            end: end ?? (yield* git.checkpoint(cwd)),
            running: thread.activeTurnId === turnId,
          };
        }).pipe(Effect.catchTag("GitError", (err) => Effect.fail(new GitCommandFailed({ path: cwd, message: err.message }))));
      });

      const changes = Effect.fn("TurnCheckpoints.changes")(function* (input: {
        readonly threadId: string;
        readonly turnId?: string | undefined;
      }) {
        const { cwd, turnId, start, end, running } = yield* turnOf(input.threadId, input.turnId);
        const all = yield* git
          .changesBetween(cwd, start, end)
          .pipe(Effect.mapError((err) => new GitCommandFailed({ path: cwd, message: err.message })));
        const files = all.slice(0, MAX_STATUS_FILES);
        return {
          threadId: input.threadId,
          turnId,
          running,
          files,
          totalFiles: all.length,
          filesTruncated: all.length > files.length,
        } satisfies GitTurnChanges;
      });

      const diff = Effect.fn("TurnCheckpoints.diff")(function* (input: {
        readonly threadId: string;
        readonly turnId: string;
        readonly file: string;
        readonly origPath?: string | undefined;
      }) {
        const { cwd, start, end } = yield* turnOf(input.threadId, input.turnId);
        const { file, origPath } = input;
        const patch = yield* git
          .diff({ cwd, file, origPath, scope: { since: start, until: end } })
          .pipe(Effect.mapError((err) => new GitCommandFailed({ path: cwd, message: err.message })));
        return { ...patch, scope: "turn" } satisfies GitFileDiff;
      });

      return TurnCheckpoints.of({ changes, diff });
    }),
  );
}
