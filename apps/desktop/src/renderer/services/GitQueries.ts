import { Effect, Schema } from "effect";
import { Command, Query } from "effect/ui";
import { GitBranchChanges, GitDiffScope, GitFileDiff, GitMerge, GitPush, GitStatus } from "@hiramake/protocol";
import { HiramakeClient } from "./HiramakeClient";
import { CommandError, formatApiError } from "./Commands";
import { WorktreeFileContent, WorktreeFileList } from "./FileQueries";

export class WorktreeGitStatus extends Query.Service<WorktreeGitStatus>()("hiramake/desktop/WorktreeGitStatus", {
  args: { path: Schema.String },
  success: GitStatus,
  error: CommandError,
  staleTime: "3 seconds",
}) {
  static readonly layer = this.toLayer(
    Effect.gen(function* () {
      const client = yield* HiramakeClient;
      return ({ path }) =>
        client
          .getGitStatus({ query: { path } })
          .pipe(Effect.mapError((err) => new CommandError({ message: formatApiError(err) })));
    }),
  );
}

/** What differs in a worktree from where its branch left its base branch. */
export class WorktreeGitBranchChanges extends Query.Service<WorktreeGitBranchChanges>()(
  "hiramake/desktop/WorktreeGitBranchChanges",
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
      return ({ path }) =>
        client
          .getGitBranchChanges({ query: { path } })
          .pipe(Effect.mapError((err) => new CommandError({ message: formatApiError(err) })));
    }),
  );
}

export class WorktreeGitDiff extends Query.Service<WorktreeGitDiff>()("hiramake/desktop/WorktreeGitDiff", {
  args: {
    path: Schema.String,
    file: Schema.String,
    origPath: Schema.NullOr(Schema.String),
    scope: GitDiffScope,
  },
  success: GitFileDiff,
  error: CommandError,
  staleTime: "3 seconds",
}) {
  static readonly layer = this.toLayer(
    Effect.gen(function* () {
      const client = yield* HiramakeClient;
      return ({ path, file, origPath, scope }) =>
        client
          .getGitDiff({ query: { path, file, scope, ...(origPath !== null ? { origPath } : {}) } })
          .pipe(Effect.mapError((err) => new CommandError({ message: formatApiError(err) })));
    }),
  );
}

/** Everything read of one worktree: its git status, diffs and files. */
const worktreeReads = (path: string) => [
  WorktreeGitStatus.entry({ path }),
  WorktreeGitBranchChanges.entry({ path }),
  WorktreeGitDiff,
  WorktreeFileList.entry({ path }),
  WorktreeFileContent,
];

/** The same of every worktree. */
const allWorktreeReads = [
  WorktreeGitStatus,
  WorktreeGitBranchChanges,
  WorktreeGitDiff,
  WorktreeFileList,
  WorktreeFileContent,
];

/** Pushes a worktree's branch. The repository's worktrees share what is known of the remote, so all are read again. */
export class PushBranch extends Command.Service<PushBranch>()("hiramake/desktop/PushBranch", {
  args: { path: Schema.String },
  mode: "concurrent",
  success: GitPush,
  error: CommandError,
  invalidates: () => [WorktreeGitStatus],
}) {
  static readonly layer = this.toLayer(
    Effect.gen(function* () {
      const client = yield* HiramakeClient;
      return ({ path }) =>
        client
          .pushBranch({ payload: { path } })
          .pipe(Effect.mapError((err) => new CommandError({ message: formatApiError(err) })));
    }),
  );
}

/** Merges a worktree's branch into its base branch, which changes the files of the folder that has that one checked out. */
export class MergeIntoBase extends Command.Service<MergeIntoBase>()("hiramake/desktop/MergeIntoBase", {
  args: { path: Schema.String },
  mode: "concurrent",
  success: GitMerge,
  error: CommandError,
  invalidates: () => allWorktreeReads,
}) {
  static readonly layer = this.toLayer(
    Effect.gen(function* () {
      const client = yield* HiramakeClient;
      return ({ path }) =>
        client
          .mergeIntoBase({ payload: { path } })
          .pipe(Effect.mapError((err) => new CommandError({ message: formatApiError(err) })));
    }),
  );
}

/** Merges what is new in a worktree's base branch into its own branch, which changes the files of that worktree only. */
export class MergeFromBase extends Command.Service<MergeFromBase>()("hiramake/desktop/MergeFromBase", {
  args: { path: Schema.String },
  mode: "concurrent",
  success: GitMerge,
  error: CommandError,
  invalidates: ({ path }) => worktreeReads(path),
}) {
  static readonly layer = this.toLayer(
    Effect.gen(function* () {
      const client = yield* HiramakeClient;
      return ({ path }) =>
        client
          .mergeFromBase({ payload: { path } })
          .pipe(Effect.mapError((err) => new CommandError({ message: formatApiError(err) })));
    }),
  );
}

/**
 * Asks the server to pull each project's primary branch now. What it changes comes as `GitRefsUpdated` over
 * `/events`, which reads git again; a failure is the next pull's to mend, so it shows nothing.
 */
export class PullPrimaryBranches extends Command.Service<PullPrimaryBranches>()(
  "hiramake/desktop/PullPrimaryBranches",
  {},
) {
  static readonly layer = this.toLayer(
    Effect.gen(function* () {
      const client = yield* HiramakeClient;
      return () => client.pullPrimaryBranches().pipe(Effect.ignore);
    }),
  );
}

/** Reads a worktree again. */
export class RefreshWorktreeGit extends Command.Service<RefreshWorktreeGit>()("hiramake/desktop/RefreshWorktreeGit", {
  args: { path: Schema.String },
  invalidates: ({ path }) => worktreeReads(path),
}) {
  static readonly layer = this.toLayer(() => Effect.void);
}

export class RefreshAllWorktreeGit extends Command.Service<RefreshAllWorktreeGit>()(
  "hiramake/desktop/RefreshAllWorktreeGit",
  {
    invalidates: () => allWorktreeReads,
  },
) {
  static readonly layer = this.toLayer(() => Effect.void);
}
