import { Effect, Schema } from "effect"
import { Command, Query } from "effect/ui"
import { GitBranchChanges, GitCommit, GitDiffScope, GitFileDiff, GitMerge, GitPush, GitStatus } from "@ade/protocol"
import { AdeClient } from "./AdeClient"
import { CommandError, formatApiError } from "./Commands"
import { WorktreeFileContent, WorktreeFileList } from "./FileQueries"

export class WorktreeGitStatus extends Query.Service<WorktreeGitStatus>()("ade/desktop/WorktreeGitStatus", {
  args: { path: Schema.String },
  success: GitStatus,
  error: CommandError,
  staleTime: "3 seconds",
}) {
  static readonly layer = this.toLayer(
    Effect.gen(function*() {
      const client = yield* AdeClient
      return ({ path }) =>
        client.getGitStatus({ query: { path } }).pipe(
          Effect.mapError((err) => new CommandError({ message: formatApiError(err) })),
        )
    }),
  )
}

/** What differs in a worktree from where its branch left its base branch. */
export class WorktreeGitBranchChanges extends Query.Service<WorktreeGitBranchChanges>()(
  "ade/desktop/WorktreeGitBranchChanges",
  {
    args: { path: Schema.String },
    success: GitBranchChanges,
    error: CommandError,
    staleTime: "3 seconds",
  },
) {
  static readonly layer = this.toLayer(
    Effect.gen(function*() {
      const client = yield* AdeClient
      return ({ path }) =>
        client.getGitBranchChanges({ query: { path } }).pipe(
          Effect.mapError((err) => new CommandError({ message: formatApiError(err) })),
        )
    }),
  )
}

export class WorktreeGitDiff extends Query.Service<WorktreeGitDiff>()("ade/desktop/WorktreeGitDiff", {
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
    Effect.gen(function*() {
      const client = yield* AdeClient
      return ({ path, file, origPath, scope }) =>
        client.getGitDiff({ query: { path, file, scope, ...(origPath !== null ? { origPath } : {}) } }).pipe(
          Effect.mapError((err) => new CommandError({ message: formatApiError(err) })),
        )
    }),
  )
}

/** Everything read of one worktree: its git status, diffs and files. */
const worktreeReads = (path: string) => [
  WorktreeGitStatus.entry({ path }),
  WorktreeGitBranchChanges.entry({ path }),
  WorktreeGitDiff,
  WorktreeFileList.entry({ path }),
  WorktreeFileContent,
]

/** The same of every worktree. */
const allWorktreeReads = [
  WorktreeGitStatus,
  WorktreeGitBranchChanges,
  WorktreeGitDiff,
  WorktreeFileList,
  WorktreeFileContent,
]

/** Commits a worktree's changes with a message the server has a model write. The repository's hooks may change files. */
export class CommitChanges extends Command.Service<CommitChanges>()("ade/desktop/CommitChanges", {
  args: { path: Schema.String },
  mode: "concurrent",
  success: GitCommit,
  error: CommandError,
  invalidates: ({ path }) => worktreeReads(path),
}) {
  static readonly layer = this.toLayer(
    Effect.gen(function*() {
      const client = yield* AdeClient
      return ({ path }) =>
        client.commitChanges({ payload: { path } }).pipe(
          Effect.mapError((err) => new CommandError({ message: formatApiError(err) })),
        )
    }),
  )
}

/** Pushes a worktree's branch. The repository's worktrees share what is known of the remote, so all are read again. */
export class PushBranch extends Command.Service<PushBranch>()("ade/desktop/PushBranch", {
  args: { path: Schema.String },
  mode: "concurrent",
  success: GitPush,
  error: CommandError,
  invalidates: () => [WorktreeGitStatus],
}) {
  static readonly layer = this.toLayer(
    Effect.gen(function*() {
      const client = yield* AdeClient
      return ({ path }) =>
        client.pushBranch({ payload: { path } }).pipe(
          Effect.mapError((err) => new CommandError({ message: formatApiError(err) })),
        )
    }),
  )
}

/** Merges a worktree's branch into its base branch, which changes the files of the folder that has that one checked out. */
export class MergeIntoBase extends Command.Service<MergeIntoBase>()("ade/desktop/MergeIntoBase", {
  args: { path: Schema.String },
  mode: "concurrent",
  success: GitMerge,
  error: CommandError,
  invalidates: () => allWorktreeReads,
}) {
  static readonly layer = this.toLayer(
    Effect.gen(function*() {
      const client = yield* AdeClient
      return ({ path }) =>
        client.mergeIntoBase({ payload: { path } }).pipe(
          Effect.mapError((err) => new CommandError({ message: formatApiError(err) })),
        )
    }),
  )
}

/** Reads a worktree again. */
export class RefreshWorktreeGit extends Command.Service<RefreshWorktreeGit>()("ade/desktop/RefreshWorktreeGit", {
  args: { path: Schema.String },
  invalidates: ({ path }) => worktreeReads(path),
}) {
  static readonly layer = this.toLayer(() => Effect.void)
}

export class RefreshAllWorktreeGit extends Command.Service<RefreshAllWorktreeGit>()(
  "ade/desktop/RefreshAllWorktreeGit",
  {
    invalidates: () => allWorktreeReads,
  },
) {
  static readonly layer = this.toLayer(() => Effect.void)
}
