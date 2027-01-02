import { Cache, Context, Duration, Effect, Exit, Layer, Semaphore, Stream } from "effect";
import {
  type FileContent,
  FileNotFound,
  type FilesChangedSince,
  type GitBranchFile,
  type GitChanges,
  GitCommandFailed,
  type GitCommits,
  type GitComparison,
  type GitFileToPutBack,
  type GitReview,
  type GitSpan,
  type GitSpanTotals,
  type GitTurns,
  normalizeCwd,
  placeAt,
  type TurnInProgress,
} from "@hiramake/protocol";
import { EventStore } from "../store/EventStore";
import { DISCARDED_REFS, DiscardedChanges } from "./DiscardedChanges";
import { decodeTruncated, Git } from "./Git";
import { GitService, type GitStatusError } from "./GitService";
import { readRecord, recordOf, stillReviewed, withReview } from "./reviewRecord";
import { TurnCheckpoints } from "./TurnCheckpoints";
import { periodsOf } from "./turnPeriods";

/** The most turns, with what changed between them, and the most commits that are listed. */
const MAX_PERIODS = 100;
const MAX_COMMITS = 100;
/** The most of a past file that is given. */
const MAX_PAST_FILE_BYTES = 2 * 1024 * 1024;

/** `<worktree or repository>/files`: a tree of the files that the user has looked through (`recordOf`). */
const REVIEW_REFS = "refs/hiramake/reviewed";

/**
 * What changed in a worktree, told as what differs between two moments of its folder: since its branch left its base
 * branch, in each turn of its threads, and in each commit. The trees of the folder that it makes for that are git's to
 * drop in time. It also keeps which files the user has looked through.
 */
export class WorktreeChanges extends Context.Service<
  WorktreeChanges,
  {
    changes(path: string): Effect.Effect<GitChanges, GitStatusError>;
    turns(path: string): Effect.Effect<GitTurns, GitStatusError>;
    commits(path: string): Effect.Effect<GitCommits, GitStatusError>;
    compare(
      input: GitSpan & {
        readonly path: string;
        readonly files?: ReadonlyArray<Pick<GitBranchFile, "path" | "origPath">> | undefined;
      },
    ): Effect.Effect<GitComparison, GitStatusError>;
    /** `file` as it was in the commit or tree `at`. */
    pastFile(input: {
      readonly path: string;
      readonly at: string;
      readonly file: string;
    }): Effect.Effect<FileContent, GitStatusError | FileNotFound>;
    /** Keeps that the user has looked through how `file` differs, or no longer that they ever did. */
    review(
      input: GitSpan & { readonly path: string; readonly file: string; readonly reviewed: boolean },
    ): Effect.Effect<void, GitStatusError>;
    /** Takes changes out of the folder again (`DiscardedChanges.putBack`). */
    putBack(
      input: GitSpan & { readonly path: string; readonly files?: ReadonlyArray<GitFileToPutBack> | undefined },
    ): Effect.Effect<GitSpan, GitStatusError | TurnInProgress | FilesChangedSince>;
  }
>()("hiramake/server/WorktreeChanges") {
  static readonly layer = Layer.effect(
    WorktreeChanges,
    Effect.gen(function* () {
      const store = yield* EventStore;
      const git = yield* Git;
      const service = yield* GitService;
      const checkpoints = yield* TurnCheckpoints;
      const discarded = yield* DiscardedChanges;
      const reads = yield* Semaphore.make(4);
      const reviewLock = yield* Semaphore.make(1);

      const failedIn = (cwd: string) =>
        Effect.mapError(
          (err: { readonly message: string }) => new GitCommandFailed({ path: cwd, message: err.message }),
        );

      // The two moments never change, so neither does what is between them.
      const totals = yield* Cache.makeWith(
        ({ cwd, from, to }: GitSpan & { readonly cwd: string }) =>
          Effect.map(git.changesBetween(cwd, from, to), (files) => ({
            files: files.length,
            additions: files.reduce((sum, file) => sum + (file.additions ?? 0), 0),
            deletions: files.reduce((sum, file) => sum + (file.deletions ?? 0), 0),
          })),
        { capacity: 2000, timeToLive: (exit) => (Exit.isSuccess(exit) ? Duration.infinity : Duration.zero) },
      );
      const withTotals = <S extends GitSpan>(cwd: string, span: S) =>
        Effect.map(Cache.get(totals, { cwd, from: span.from, to: span.to }), (found): S & GitSpanTotals => ({
          ...span,
          ...found,
        }));

      /** What was looked through in the folder `cwd`, and the ref that keeps it. */
      const recordIn = Effect.fnUntraced(function* (cwd: string) {
        const place = placeAt(yield* store.workspace, cwd);
        const ref = `${REVIEW_REFS}/${place?.worktree?.worktreeId ?? place?.repository.repositoryId ?? "none"}/files`;
        const tree = yield* git.resolveTree(cwd, ref);
        const entries = tree === undefined ? undefined : yield* git.treeEntries(cwd, tree, { folders: true });
        return { ref, ...readRecord(entries ?? new Map()) };
      });

      /** The files that differ between two trees and that the user has looked through. */
      const reviewsIn = Effect.fnUntraced(function* (cwd: string, { from, to }: GitSpan) {
        const { reviewed, seen } = yield* recordIn(cwd);
        const paths = [...reviewed.keys()];
        const [before, now] = yield* Effect.all(
          [git.treeEntries(cwd, from, { paths }), git.treeEntries(cwd, to, { paths })],
          { concurrency: 2 },
        );
        const reviews = Array.from(stillReviewed(reviewed, before))
          .filter(([path]) => now.get(path) !== before.get(path))
          .map(([path, review]): GitReview => ({ path, changed: now.get(path) !== review.seen }));
        return { reviews, reviewed: seen ?? (yield* git.emptyTree(cwd)) };
      });

      const changes = Effect.fn("WorktreeChanges.changes")(function* (path: string) {
        const { cwd, baseBranch, commit } = yield* service.startOf(path);
        return yield* Effect.gen(function* () {
          const to = yield* git.workingTree(cwd);
          const from = commit ?? (yield* git.emptyTree(cwd));
          return { baseBranch, from, to, ...(yield* reviewsIn(cwd, { from, to })) } satisfies GitChanges;
        }).pipe(failedIn(cwd));
      }, reads.withPermits(1));

      const turns = Effect.fn("WorktreeChanges.turns")(function* (path: string) {
        const cwd = yield* service.folderOf(path);
        const { threads } = yield* store.workspace;
        const here = [...threads.values()].filter((thread) => normalizeCwd(thread.cwd) === cwd);
        const events = yield* store.turnEvents(here.map(({ threadId }) => threadId));
        return yield* Effect.gen(function* () {
          const periods = periodsOf(events, {
            kept: yield* checkpoints.kept(cwd),
            now: yield* git.workingTree(cwd),
            isRunning: (threadId, turnId) => threads.get(threadId)?.activeTurnId === turnId,
          });
          const shown = yield* Effect.forEach(periods.slice(0, MAX_PERIODS), (period) => withTotals(cwd, period), {
            concurrency: 4,
          });
          return { turns: shown, truncated: periods.length > shown.length } satisfies GitTurns;
        }).pipe(failedIn(cwd));
      }, reads.withPermits(1));

      const commits = Effect.fn("WorktreeChanges.commits")(function* (path: string) {
        const { cwd, baseBranch, commit } = yield* service.startOf(path);
        return yield* Effect.gen(function* () {
          const remote = baseBranch === null ? ((yield* git.pullSource(cwd))?.remote ?? null) : null;
          // Without a commit there is no HEAD to begin at.
          const made =
            commit === null
              ? []
              : yield* git.commits(
                  cwd,
                  { branch: baseBranch ?? undefined, remote: remote ?? undefined },
                  MAX_COMMITS + 1,
                );
          const last = commit === null ? yield* git.emptyTree(cwd) : yield* git.head(cwd);
          const uncommitted = yield* withTotals(cwd, { from: last, to: yield* git.workingTree(cwd) });
          const shown = yield* Effect.forEach(
            made.slice(0, MAX_COMMITS),
            ({ from, oid, subject, at }) => withTotals(cwd, { from, to: oid, oid, subject, at }),
            { concurrency: 4 },
          );
          return {
            baseBranch,
            remote,
            uncommitted,
            commits: shown,
            truncated: made.length > shown.length,
          } satisfies GitCommits;
        }).pipe(failedIn(cwd));
      }, reads.withPermits(1));

      const compare = Effect.fn("WorktreeChanges.compare")(function* ({
        path,
        from,
        to,
        files,
      }: GitSpan & {
        readonly path: string;
        readonly files?: ReadonlyArray<Pick<GitBranchFile, "path" | "origPath">> | undefined;
      }) {
        const cwd = yield* service.folderOf(path);
        const found = yield* git.compare({ cwd, from, to, files }).pipe(failedIn(cwd));
        return {
          from,
          to,
          ...found,
          filesTruncated: found.totalFiles > found.files.length,
        } satisfies GitComparison;
      }, reads.withPermits(1));

      const pastFile = Effect.fn("WorktreeChanges.pastFile")(function* ({
        path,
        at,
        file,
      }: {
        readonly path: string;
        readonly at: string;
        readonly file: string;
      }) {
        const cwd = yield* service.folderOf(path);
        const content = yield* git.fileAt(cwd, at, file).pipe(failedIn(cwd));
        if (content === undefined) return yield* new FileNotFound({ path: cwd, file });
        if (content.includes("\0")) {
          return { file, content: "", binary: true, truncated: false, image: null } satisfies FileContent;
        }
        const { text, truncated } = decodeTruncated(Buffer.from(content, "utf8"), MAX_PAST_FILE_BYTES);
        return { file, content: text, binary: false, truncated, image: null } satisfies FileContent;
      }, reads.withPermits(1));

      const review = Effect.fn("WorktreeChanges.review")(function* ({
        path,
        file,
        from,
        to,
        reviewed,
      }: GitSpan & {
        readonly path: string;
        readonly file: string;
        readonly reviewed: boolean;
      }) {
        const cwd = yield* service.folderOf(path);
        yield* Effect.gen(function* () {
          const record = yield* recordIn(cwd);
          const [before, now] = yield* Effect.all(
            [
              git.treeEntries(cwd, from, { paths: [...record.reviewed.keys(), file] }),
              git.treeEntries(cwd, to, { paths: [file] }),
            ],
            { concurrency: 2 },
          );
          const kept = withReview(
            stillReviewed(record.reviewed, before),
            file,
            reviewed ? { before: before.get(file), seen: now.get(file) } : undefined,
          );
          yield* git.setRef(cwd, record.ref, yield* git.makeTree(cwd, recordOf(kept)));
        }).pipe(failedIn(cwd));
      }, reviewLock.withPermits(1));

      const putBack = Effect.fn("WorktreeChanges.putBack")(function* ({
        path,
        ...input
      }: GitSpan & { readonly path: string; readonly files?: ReadonlyArray<GitFileToPutBack> | undefined }) {
        return yield* discarded.putBack(yield* service.folderOf(path), input);
      });

      /** Forgets what was looked through and thrown away in worktrees and repositories that are gone. */
      const prune = Effect.gen(function* () {
        const { repositories, worktrees } = yield* store.workspace;
        const isThere = (id: string) => repositories.get(id)?.removed === false || worktrees.get(id)?.removed === false;
        for (const { cwd } of repositories.values()) {
          yield* Effect.forEach([REVIEW_REFS, DISCARDED_REFS], (prefix) =>
            Effect.map(git.listRefs(cwd, `${prefix}/`), (refs) =>
              refs.filter((ref) => !isThere(ref.slice(prefix.length + 1).split("/", 1)[0]!)),
            ),
          ).pipe(
            Effect.flatMap((gone) => git.deleteRefs(cwd, gone.flat())),
            Effect.ignore,
          );
        }
      }).pipe(reviewLock.withPermits(1));

      yield* store.live.pipe(
        Stream.filter(({ event }) => event._tag === "WorktreeRemoved"),
        Stream.runForEach(() => prune),
        Effect.forkScoped({ startImmediately: true }),
      );
      yield* Effect.forkScoped(prune);

      return WorktreeChanges.of({ changes, turns, commits, compare, pastFile, review, putBack });
    }),
  );
}
