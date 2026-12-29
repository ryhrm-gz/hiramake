import { Effect, Option, Ref, Schema, Semaphore } from "effect";
import { Command, Query } from "effect/ui";
import {
  GitBranchChanges,
  GitDiffScope,
  GitFileDiff,
  GitMerge,
  GitPush,
  GitStatus,
  GitTurnChanges,
} from "@hiramake/protocol";
import { HiramakeClient } from "./HiramakeClient";
import { CommandError, orCommandError } from "./Commands";
import { WorktreeFileContent, WorktreeFileList } from "./FileQueries";
import { ShownWorktree } from "./ShownWorktree";

/**
 * How many worktrees' statuses are read at once. Often all of them are read again together, and the page has only five
 * connections besides that of `/events`: what the user does meanwhile, and the reads of the shown worktree's changes,
 * need one that is free. The shown worktree's own status waits for no other.
 */
export const GIT_STATUS_READS = 3;

export class WorktreeGitStatus extends Query.Service<WorktreeGitStatus>()("hiramake/web/WorktreeGitStatus", {
  args: { path: Schema.String },
  success: GitStatus,
  error: CommandError,
  staleTime: "3 seconds",
}) {
  static readonly layer = this.toLayer(
    Effect.gen(function* () {
      const client = yield* HiramakeClient;
      const shown = yield* ShownWorktree;
      const reads = yield* Semaphore.make(GIT_STATUS_READS);
      return Effect.fnUntraced(function* ({ path }) {
        const read = client.getGitStatus({ query: { path } }).pipe(orCommandError);
        if ((yield* Ref.get(shown)) !== path) {
          // When all are read again, the shown one takes its place first.
          yield* Effect.yieldNow;
          return yield* reads.withPermit(read);
        }
        const status = yield* reads.withPermitsIfAvailable(1)(read);
        return Option.isSome(status) ? status.value : yield* read;
      });
    }),
  );
}

/** What differs in a worktree from where its branch left its base branch. */
export class WorktreeGitBranchChanges extends Query.Service<WorktreeGitBranchChanges>()(
  "hiramake/web/WorktreeGitBranchChanges",
  {
    args: { path: Schema.String },
    success: GitBranchChanges,
    error: CommandError,
    staleTime: "3 seconds",
  },
) {
  static readonly layer = this.toLayer(
    Effect.gen(function* () {
      const client = yield* HiramakeClient;
      return ({ path }) => client.getGitBranchChanges({ query: { path } }).pipe(orCommandError);
    }),
  );
}

/**
 * What changed in a thread's folder during its last turn, until now while that runs. Null where nothing was kept of the
 * folder at the turn's start: before the thread's first turn, and outside a repository.
 */
export class ThreadTurnChanges extends Query.Service<ThreadTurnChanges>()("hiramake/web/ThreadTurnChanges", {
  args: { threadId: Schema.String },
  success: Schema.NullOr(GitTurnChanges),
  error: CommandError,
  staleTime: "3 seconds",
}) {
  static readonly layer = this.toLayer(
    Effect.gen(function* () {
      const client = yield* HiramakeClient;
      return ({ threadId }) =>
        client.getGitTurnChanges({ query: { threadId } }).pipe(
          Effect.catchTag("TurnNotRecorded", () => Effect.succeed(null)),
          orCommandError,
        );
    }),
  );
}

/** A turn of a thread. */
export const TurnRef = Schema.Struct({ threadId: Schema.String, turnId: Schema.String });
export type TurnRef = typeof TurnRef.Type;

export class WorktreeGitDiff extends Query.Service<WorktreeGitDiff>()("hiramake/web/WorktreeGitDiff", {
  args: {
    path: Schema.String,
    file: Schema.String,
    origPath: Schema.NullOr(Schema.String),
    scope: GitDiffScope,
    /** The turn whose changes the file is among, for `turn`. */
    turn: Schema.NullOr(TurnRef),
  },
  success: GitFileDiff,
  error: CommandError,
  staleTime: "3 seconds",
}) {
  static readonly layer = this.toLayer(
    Effect.gen(function* () {
      const client = yield* HiramakeClient;
      return ({ path, file, origPath, scope, turn }) =>
        client
          .getGitDiff({ query: { path, file, scope, ...(origPath !== null ? { origPath } : {}), ...turn } })
          .pipe(orCommandError);
    }),
  );
}

/** Everything read of one worktree: its git status, diffs and files. A turn's changes are read by its thread. */
const worktreeReads = (path: string) => [
  WorktreeGitStatus.entry({ path }),
  WorktreeGitBranchChanges.entry({ path }),
  ThreadTurnChanges,
  WorktreeGitDiff,
  WorktreeFileList.entry({ path }),
  WorktreeFileContent,
];

/** The same of every worktree. */
export const allWorktreeReads = [
  WorktreeGitStatus,
  WorktreeGitBranchChanges,
  ThreadTurnChanges,
  WorktreeGitDiff,
  WorktreeFileList,
  WorktreeFileContent,
];

/** Pushes a worktree's branch. The repository's worktrees share what is known of the remote, so all are read again. */
export class PushBranch extends Command.Service<PushBranch>()("hiramake/web/PushBranch", {
  args: { path: Schema.String },
  mode: "concurrent",
  success: GitPush,
  error: CommandError,
  invalidates: () => [WorktreeGitStatus],
}) {
  static readonly layer = this.toLayer(
    Effect.gen(function* () {
      const client = yield* HiramakeClient;
      return ({ path }) => client.pushBranch({ payload: { path } }).pipe(orCommandError);
    }),
  );
}

/** Merges a worktree's branch into its base branch, which changes the files of the folder that has that one checked out. */
export class MergeIntoBase extends Command.Service<MergeIntoBase>()("hiramake/web/MergeIntoBase", {
  args: { path: Schema.String },
  mode: "concurrent",
  success: GitMerge,
  error: CommandError,
  invalidates: () => allWorktreeReads,
}) {
  static readonly layer = this.toLayer(
    Effect.gen(function* () {
      const client = yield* HiramakeClient;
      return ({ path }) => client.mergeIntoBase({ payload: { path } }).pipe(orCommandError);
    }),
  );
}

/** Merges what is new in a worktree's base branch into its own branch, which changes the files of that worktree only. */
export class MergeFromBase extends Command.Service<MergeFromBase>()("hiramake/web/MergeFromBase", {
  args: { path: Schema.String },
  mode: "concurrent",
  success: GitMerge,
  error: CommandError,
  invalidates: ({ path }) => worktreeReads(path),
}) {
  static readonly layer = this.toLayer(
    Effect.gen(function* () {
      const client = yield* HiramakeClient;
      return ({ path }) => client.mergeFromBase({ payload: { path } }).pipe(orCommandError);
    }),
  );
}

/**
 * Asks the server to pull each repository's main worktree now. What it changes comes as `GitRefsUpdated` over
 * `/events`, which reads git again; a failure is the next pull's to mend, so it shows nothing.
 */
export class PullMainWorktrees extends Command.Service<PullMainWorktrees>()("hiramake/web/PullMainWorktrees", {}) {
  static readonly layer = this.toLayer(
    Effect.gen(function* () {
      const client = yield* HiramakeClient;
      return () => client.pullMainWorktrees().pipe(Effect.ignore);
    }),
  );
}

/** Reads a worktree again. */
export class RefreshWorktreeGit extends Command.Service<RefreshWorktreeGit>()("hiramake/web/RefreshWorktreeGit", {
  args: { path: Schema.String },
  invalidates: ({ path }) => worktreeReads(path),
}) {
  static readonly layer = this.toLayer(() => Effect.void);
}

/** Reads every worktree again. */
export class RefreshAllWorktreeGit extends Command.Service<RefreshAllWorktreeGit>()(
  "hiramake/web/RefreshAllWorktreeGit",
  {
    invalidates: () => allWorktreeReads,
  },
) {
  static readonly layer = this.toLayer(() => Effect.void);
}
