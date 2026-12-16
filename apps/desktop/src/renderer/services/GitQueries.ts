import { Effect, Schema } from "effect"
import { Command, Query } from "effect/ui"
import { GitBranchChanges, GitDiffScope, GitFileDiff, GitStatus } from "@ade/protocol"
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

/** Reads a worktree again: its git status, diffs and files. */
export class RefreshWorktreeGit extends Command.Service<RefreshWorktreeGit>()("ade/desktop/RefreshWorktreeGit", {
  args: { path: Schema.String },
  invalidates: ({ path }) => [
    WorktreeGitStatus.entry({ path }),
    WorktreeGitBranchChanges.entry({ path }),
    WorktreeGitDiff,
    WorktreeFileList.entry({ path }),
    WorktreeFileContent,
  ],
}) {
  static readonly layer = this.toLayer(() => Effect.void)
}

export class RefreshAllWorktreeGit extends Command.Service<RefreshAllWorktreeGit>()(
  "ade/desktop/RefreshAllWorktreeGit",
  {
    invalidates: () => [
      WorktreeGitStatus,
      WorktreeGitBranchChanges,
      WorktreeGitDiff,
      WorktreeFileList,
      WorktreeFileContent,
    ],
  },
) {
  static readonly layer = this.toLayer(() => Effect.void)
}
