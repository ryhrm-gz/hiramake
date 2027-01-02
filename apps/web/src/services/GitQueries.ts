import { Effect, Ref, Schema } from "effect";
import { Command, Query } from "effect/ui";
import {
  FileContent,
  GitBranchChanges,
  GitChanges,
  GitCommits,
  GitComparison,
  GitDiffScope,
  GitFileDiff,
  GitFileToPutBack,
  GitMerge,
  GitPush,
  GitSpan,
  GitStatus,
  GitTurns,
} from "@hiramake/protocol";
import { HiramakeClient } from "./HiramakeClient";
import { CommandError, orCommandError } from "./Commands";
import { WorktreeFileContent, WorktreeFileList, WorktreeFolder } from "./FileQueries";
import { GitReads } from "./GitReads";
import { ShownWorktree } from "./ShownWorktree";

/** The shown worktree's own is read first, and waits for no other. */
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
      const reads = yield* GitReads;
      return Effect.fnUntraced(function* ({ path }) {
        const read = client.getGitStatus({ query: { path } }).pipe(orCommandError);
        if ((yield* Ref.get(shown)) === path) return yield* reads.single(read);
        // When all are read again, the shown one takes its place first.
        yield* Effect.yieldNow;
        return yield* reads.status(read);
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
      const reads = yield* GitReads;
      return ({ path }) => client.getGitBranchChanges({ query: { path } }).pipe(orCommandError, reads.single);
    }),
  );
}

/** Everything done in a worktree since its branch left its base branch, and which files of it the user has reviewed. */
export class WorktreeGitChanges extends Query.Service<WorktreeGitChanges>()("hiramake/web/WorktreeGitChanges", {
  args: { path: Schema.String },
  success: GitChanges,
  error: CommandError,
  staleTime: "3 seconds",
}) {
  static readonly layer = this.toLayer(
    Effect.gen(function* () {
      const client = yield* HiramakeClient;
      const reads = yield* GitReads;
      return ({ path }) => client.getGitChanges({ query: { path } }).pipe(orCommandError, reads.single);
    }),
  );
}

/** The turns that changed something in a worktree. */
export class WorktreeGitTurns extends Query.Service<WorktreeGitTurns>()("hiramake/web/WorktreeGitTurns", {
  args: { path: Schema.String },
  success: GitTurns,
  error: CommandError,
  staleTime: "3 seconds",
}) {
  static readonly layer = this.toLayer(
    Effect.gen(function* () {
      const client = yield* HiramakeClient;
      const reads = yield* GitReads;
      return ({ path }) => client.getGitTurns({ query: { path } }).pipe(orCommandError, reads.single);
    }),
  );
}

/** What is not committed yet in a worktree, and the commits of its branch. */
export class WorktreeGitCommits extends Query.Service<WorktreeGitCommits>()("hiramake/web/WorktreeGitCommits", {
  args: { path: Schema.String },
  success: GitCommits,
  error: CommandError,
  staleTime: "3 seconds",
}) {
  static readonly layer = this.toLayer(
    Effect.gen(function* () {
      const client = yield* HiramakeClient;
      const reads = yield* GitReads;
      return ({ path }) => client.getGitCommits({ query: { path } }).pipe(orCommandError, reads.single);
    }),
  );
}

/** What never changes is kept as long as it is shown. While agents work, there is soon a newer one in its place. */
const UNCHANGING = { staleTime: "Infinity", idleTimeToLive: "10 seconds" } as const;

const comparisonArgs = {
  path: Schema.String,
  ...GitSpan.fields,
  /** Null for all files. */
  files: Schema.NullOr(Schema.Array(Schema.Struct({ path: Schema.String, origPath: Schema.NullOr(Schema.String) }))),
};

/** What differs between two moments of a worktree. It is read once, as neither of them changes. */
export class WorktreeGitComparison extends Query.Service<WorktreeGitComparison>()(
  "hiramake/web/WorktreeGitComparison",
  {
    args: comparisonArgs,
    success: GitComparison,
    error: CommandError,
    ...UNCHANGING,
  },
) {
  static readonly layer = this.toLayer(
    Effect.gen(function* () {
      const client = yield* HiramakeClient;
      const reads = yield* GitReads;
      return ({ path, from, to, files }) =>
        client
          .compareGit({ payload: { path, from, to, ...(files === null ? {} : { files }) } })
          .pipe(orCommandError, reads.comparison);
    }),
  );
}

const pastFileArgs = { path: Schema.String, at: Schema.String, file: Schema.String };

/** A file of a worktree as it was at a moment, which never changes either. */
export class WorktreePastFile extends Query.Service<WorktreePastFile>()("hiramake/web/WorktreePastFile", {
  args: pastFileArgs,
  success: FileContent,
  error: CommandError,
  ...UNCHANGING,
}) {
  static readonly layer = this.toLayer(
    Effect.gen(function* () {
      const client = yield* HiramakeClient;
      const reads = yield* GitReads;
      return ({ path, at, file }) =>
        client.readPastFile({ query: { path, at, file } }).pipe(orCommandError, reads.comparison);
    }),
  );
}

export class WorktreeGitDiff extends Query.Service<WorktreeGitDiff>()("hiramake/web/WorktreeGitDiff", {
  args: {
    path: Schema.String,
    file: Schema.String,
    origPath: Schema.NullOr(Schema.String),
    scope: GitDiffScope,
  },
  success: GitFileDiff,
  error: CommandError,
  staleTime: "3 seconds",
  idleTimeToLive: "15 seconds",
}) {
  static readonly layer = this.toLayer(
    Effect.gen(function* () {
      const client = yield* HiramakeClient;
      const reads = yield* GitReads;
      return ({ path, file, origPath, scope }) =>
        client
          .getGitDiff({ query: { path, file, scope, ...(origPath !== null ? { origPath } : {}) } })
          .pipe(orCommandError, reads.single);
    }),
  );
}

/** Everything read of one worktree that may change: its git status, diffs and files. */
const worktreeReads = (path: string) => [
  WorktreeGitStatus.entry({ path }),
  WorktreeGitBranchChanges.entry({ path }),
  WorktreeGitChanges.entry({ path }),
  WorktreeGitTurns.entry({ path }),
  WorktreeGitCommits.entry({ path }),
  WorktreeGitDiff,
  WorktreeFileList.entry({ path }),
  WorktreeFolder,
  WorktreeFileContent,
];

/** The same of every worktree. */
export const allWorktreeReads = [
  WorktreeGitStatus,
  WorktreeGitBranchChanges,
  WorktreeGitChanges,
  WorktreeGitTurns,
  WorktreeGitCommits,
  WorktreeGitDiff,
  WorktreeFileList,
  WorktreeFolder,
  WorktreeFileContent,
];

/** Keeps that the user has reviewed how a file differs, or that they are to do so again. */
export class ReviewFile extends Command.Service<ReviewFile>()("hiramake/web/ReviewFile", {
  args: { path: Schema.String, file: Schema.String, ...GitSpan.fields, reviewed: Schema.Boolean },
  mode: "queue",
  error: CommandError,
  optimistic: ({ path, file, reviewed }) => [
    WorktreeGitChanges.patch({ path }, (changes) => {
      const others = changes.reviews.filter((review) => review.path !== file);
      return { ...changes, reviews: reviewed ? [...others, { path: file, changed: false }] : others };
    }),
  ],
  invalidates: ({ path }) => [WorktreeGitChanges.entry({ path })],
}) {
  static readonly layer = this.toLayer(
    Effect.gen(function* () {
      const client = yield* HiramakeClient;
      return (payload) => client.reviewFile({ payload }).pipe(orCommandError);
    }),
  );
}

/**
 * Takes what differs between two moments out of a worktree again, which throws changes away. What it gives are the
 * moments before and after: with these it takes that back.
 */
export class PutBackFiles extends Command.Service<PutBackFiles>()("hiramake/web/PutBackFiles", {
  args: {
    path: Schema.String,
    ...GitSpan.fields,
    /** Null for all files. */
    files: Schema.NullOr(Schema.Array(GitFileToPutBack)),
  },
  mode: "queue",
  success: GitSpan,
  error: CommandError,
  invalidates: ({ path }) => worktreeReads(path),
}) {
  static readonly layer = this.toLayer(
    Effect.gen(function* () {
      const client = yield* HiramakeClient;
      return ({ files, ...span }) =>
        client.putBackFiles({ payload: { ...span, ...(files === null ? {} : { files }) } }).pipe(orCommandError);
    }),
  );
}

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

/** Reads a worktree again, but for what never changes. */
export class RefreshWorktreeGit extends Command.Service<RefreshWorktreeGit>()("hiramake/web/RefreshWorktreeGit", {
  args: { path: Schema.String },
  invalidates: ({ path }) => worktreeReads(path),
}) {
  static readonly layer = this.toLayer(() => Effect.void);
}

/** Reads again what never changes, where that failed. */
export class RetryComparisons extends Command.Service<RetryComparisons>()("hiramake/web/RetryComparisons", {
  args: {
    comparisons: Schema.Array(Schema.Struct(comparisonArgs)),
    pastFiles: Schema.Array(Schema.Struct(pastFileArgs)),
  },
  invalidates: ({ comparisons, pastFiles }) => [
    ...comparisons.map((args) => WorktreeGitComparison.entry(args)),
    ...pastFiles.map((args) => WorktreePastFile.entry(args)),
  ],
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
