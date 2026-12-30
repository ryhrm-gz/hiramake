import { Context, Effect, Layer, Semaphore, Stream } from "effect";
import {
  GitCommandFailed,
  type GitFileDiff,
  type GitTurnChanges,
  type RewindOutlook,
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

/** `<thread>`: what the thread's folder was right before it was last put back, should that have been a mistake. */
const REWOUND_REFS = "refs/hiramake/rewound";

/** The thread that a ref below `prefix` is of. */
const threadOf = (ref: string, prefix: string) => ref.slice(prefix.length + 1).split("/", 1)[0]!;

type Moment = "start" | "end";

const turnRef = (threadId: string, turnId: string, moment: Moment) => `${TURN_REFS}/${threadId}/${turnId}/${moment}`;

/** Whether `part` can be one part of a ref's name. The ids are the server's own, but they come back from outside. */
const isRefPart = (part: string) => /^[A-Za-z0-9][A-Za-z0-9_-]*$/.test(part);

type TurnError = ThreadNotFound | TurnNotRecorded | GitCommandFailed;

interface TurnOfThread {
  readonly threadId: string;
  readonly turnId: string;
}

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
    /** What `restore` would do to the thread's folder. */
    outlook(turn: TurnOfThread): Effect.Effect<RewindOutlook, ThreadNotFound | GitCommandFailed>;
    /**
     * Puts the thread's folder back to what it was when the turn began, whoever changed it since. Ignored files, the
     * index and every branch stay as they are. False where nothing was kept of the folder then, which is left alone.
     */
    restore(turn: TurnOfThread): Effect.Effect<boolean, ThreadNotFound | GitCommandFailed>;
    /** Drops the checkpoints of the thread's turns but those of `turnIds`. */
    keepOnly(threadId: string, turnIds: ReadonlySet<string>): Effect.Effect<void>;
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

      /** Drops the checkpoints of threads that are gone, in every repository. */
      const prune = Effect.gen(function* () {
        const { repositories, threads } = yield* store.workspace;
        for (const { cwd } of repositories.values()) {
          yield* Effect.gen(function* () {
            const gone = yield* Effect.forEach([TURN_REFS, REWOUND_REFS], (prefix) =>
              Effect.map(git.listRefs(cwd, `${prefix}/`), (refs) =>
                refs.filter((ref) => !threads.has(threadOf(ref, prefix))),
              ),
            );
            yield* git.deleteRefs(cwd, gone.flat());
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
        }).pipe(
          Effect.catchTag("GitError", (err) => Effect.fail(new GitCommandFailed({ path: cwd, message: err.message }))),
        );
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

      const failedIn = (cwd: string) => (err: { readonly message: string }) =>
        new GitCommandFailed({ path: cwd, message: err.message });

      /** The thread's folder, and the checkpoint of the turn's start if there is one. */
      const startOf = Effect.fnUntraced(function* ({ threadId, turnId }: TurnOfThread) {
        const thread = (yield* store.workspace).threads.get(threadId);
        if (thread === undefined) return yield* new ThreadNotFound({ threadId });
        const { cwd } = thread;
        if (!isRefPart(threadId) || !isRefPart(turnId) || !(yield* git.isRepository(cwd))) {
          return { cwd, start: undefined };
        }
        const start = yield* git
          .resolveRef(cwd, turnRef(threadId, turnId, "start"))
          .pipe(Effect.mapError(failedIn(cwd)));
        return { cwd, start };
      });

      const outlook = Effect.fn("TurnCheckpoints.outlook")(function* (turn: TurnOfThread) {
        const { cwd, start } = yield* startOf(turn);
        if (start === undefined) return { changedFiles: null } satisfies RewindOutlook;
        return yield* Effect.gen(function* () {
          const now = yield* git.checkpoint(cwd);
          return { changedFiles: (yield* git.changesBetween(cwd, now, start)).length } satisfies RewindOutlook;
        }).pipe(Effect.mapError(failedIn(cwd)));
      });

      const restore = (turn: TurnOfThread) =>
        Effect.gen(function* () {
          const { cwd, start } = yield* startOf(turn);
          if (start === undefined) return false;
          yield* Effect.gen(function* () {
            const before = yield* git.restoreCheckpoint(cwd, start);
            yield* git.setRef(cwd, `${REWOUND_REFS}/${turn.threadId}`, before);
          }).pipe(Effect.mapError(failedIn(cwd)));
          return true;
        }).pipe(withThreadLock(turn.threadId), Effect.withSpan("TurnCheckpoints.restore"));

      const keepOnly = (threadId: string, turnIds: ReadonlySet<string>) =>
        Effect.gen(function* () {
          const thread = (yield* store.workspace).threads.get(threadId);
          if (thread === undefined || !isRefPart(threadId)) return;
          const refs = yield* git.listRefs(thread.cwd, `${TURN_REFS}/${threadId}/`);
          yield* git.deleteRefs(
            thread.cwd,
            refs.filter((ref) => !turnIds.has(ref.split("/").at(-2)!)),
          );
        }).pipe(
          Effect.catch((err) => Effect.logWarning(`Kept the checkpoints of turns that are gone: ${err.message}`)),
          withThreadLock(threadId),
          Effect.withSpan("TurnCheckpoints.keepOnly"),
        );

      return TurnCheckpoints.of({ changes, diff, outlook, restore, keepOnly });
    }),
  );
}
