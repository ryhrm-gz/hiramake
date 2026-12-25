import { Effect, Option, Ref, Schema, Semaphore } from "effect";
import { Command, Query } from "effect/ui";
import {
  GitBranchChanges,
  GitDiffScope,
  GitFileDiff,
  GitMerge,
  GitPush,
  GitStatus,
  MergedPullRequest,
} from "@hiramake/protocol";
import { HiramakeClient } from "./HiramakeClient";
import { CommandError, formatApiError } from "./Commands";
import { WorktreeFileContent, WorktreeFileList } from "./FileQueries";
import { ShownWorktree } from "./ShownWorktree";

/**
 * How many worktrees' statuses are read at once. Often all of them are read again together, and the page has only five
 * connections besides that of `/events`: what the user does meanwhile, and the reads of the shown worktree's changes,
 * need one that is free. The shown worktree's own status waits for no other.
 */
export const GIT_STATUS_READS = 3;

export class WorktreeGitStatus extends Query.Service<WorktreeGitStatus>()("hiramake/ui/WorktreeGitStatus", {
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
        const read = client
          .getGitStatus({ query: { path } })
          .pipe(Effect.mapError((err) => new CommandError({ message: formatApiError(err) })));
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

/**
 * The merged pull request that has all of a worktree's branch, if there is one. The server asks GitHub for it, which
 * tells nothing by itself, so it is asked again now and then while the worktree is shown.
 */
export class WorktreeMergedPullRequest extends Query.Service<WorktreeMergedPullRequest>()(
  "hiramake/ui/WorktreeMergedPullRequest",
  {
    args: { path: Schema.String },
    success: Schema.NullOr(MergedPullRequest),
    error: CommandError,
    staleTime: "30 seconds",
    refetchInterval: "1 minute",
  },
) {
  static readonly layer = this.toLayer(
    Effect.gen(function* () {
      const client = yield* HiramakeClient;
      return ({ path }) =>
        client.getMergedPullRequest({ query: { path } }).pipe(
          Effect.map(({ pullRequest }) => pullRequest),
          Effect.mapError((err) => new CommandError({ message: formatApiError(err) })),
        );
    }),
  );
}

/** What differs in a worktree from where its branch left its base branch. */
export class WorktreeGitBranchChanges extends Query.Service<WorktreeGitBranchChanges>()(
  "hiramake/ui/WorktreeGitBranchChanges",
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

export class WorktreeGitDiff extends Query.Service<WorktreeGitDiff>()("hiramake/ui/WorktreeGitDiff", {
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
export class PushBranch extends Command.Service<PushBranch>()("hiramake/ui/PushBranch", {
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
export class MergeIntoBase extends Command.Service<MergeIntoBase>()("hiramake/ui/MergeIntoBase", {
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
export class MergeFromBase extends Command.Service<MergeFromBase>()("hiramake/ui/MergeFromBase", {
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
export class PullPrimaryBranches extends Command.Service<PullPrimaryBranches>()("hiramake/ui/PullPrimaryBranches", {}) {
  static readonly layer = this.toLayer(
    Effect.gen(function* () {
      const client = yield* HiramakeClient;
      return () => client.pullPrimaryBranches().pipe(Effect.ignore);
    }),
  );
}

/** Reads a worktree again. */
export class RefreshWorktreeGit extends Command.Service<RefreshWorktreeGit>()("hiramake/ui/RefreshWorktreeGit", {
  args: { path: Schema.String },
  invalidates: ({ path }) => worktreeReads(path),
}) {
  static readonly layer = this.toLayer(() => Effect.void);
}

/** Reads every worktree again, and asks GitHub, where the user may just have merged a pull request. */
export class RefreshAllWorktreeGit extends Command.Service<RefreshAllWorktreeGit>()(
  "hiramake/ui/RefreshAllWorktreeGit",
  {
    invalidates: () => [...allWorktreeReads, WorktreeMergedPullRequest],
  },
) {
  static readonly layer = this.toLayer(() => Effect.void);
}
