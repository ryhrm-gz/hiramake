/**
 * Git status and diff fixtures, and fake query Layers that answer from them.
 */
import type {
  GitBranchFile,
  GitFileStatus,
  GitStatus,
  GitTurnChanges,
  WorktreePullRequest,
} from "@hiramake/protocol";
import { Duration, Effect, Layer } from "effect";
import { CommandError, CopyText } from "../services/Commands";
import {
  MergeFromBase,
  MergeIntoBase,
  PullMainWorktrees,
  PushBranch,
  RefreshAllWorktreeGit,
  RefreshWorktreeGit,
  ThreadTurnChanges,
  WorktreeGitBranchChanges,
  WorktreeGitDiff,
  WorktreeGitStatus,
} from "../services/GitQueries";
import { pullRequestLayer } from "./pullRequest";

export const makeGitStatus = (path: string, overrides: Partial<GitStatus> = {}): GitStatus => {
  const files = overrides.files ?? [];
  return {
    path,
    branch: "main",
    headOid: "0123456789abcdef0123456789abcdef01234567",
    detached: false,
    upstream: null,
    ahead: 0,
    behind: 0,
    baseBranch: null,
    commitsAheadOfBase: 0,
    commitsBehindBase: 0,
    push: null,
    totalFiles: files.length,
    filesTruncated: false,
    ...overrides,
    files,
  };
};

export const modifiedFile = (path: string, additions: number, deletions: number): GitFileStatus => ({
  path,
  origPath: null,
  staged: null,
  unstaged: "modified",
  stagedAdditions: null,
  stagedDeletions: null,
  unstagedAdditions: additions,
  unstagedDeletions: deletions,
  binary: false,
});

export const stagedFile = (
  path: string,
  kind: NonNullable<GitFileStatus["staged"]>,
  additions: number,
  deletions: number,
): GitFileStatus => ({
  path,
  origPath: null,
  staged: kind,
  unstaged: null,
  stagedAdditions: additions,
  stagedDeletions: deletions,
  unstagedAdditions: null,
  unstagedDeletions: null,
  binary: false,
});

export const untrackedFile = (path: string, additions: number): GitFileStatus => ({
  path,
  origPath: null,
  staged: null,
  unstaged: "untracked",
  stagedAdditions: null,
  stagedDeletions: null,
  unstagedAdditions: additions,
  unstagedDeletions: null,
  binary: false,
});

export const renamedFile = (origPath: string, path: string): GitFileStatus => ({
  ...stagedFile(path, "renamed", 0, 0),
  origPath,
});

export const binaryFile = (path: string): GitFileStatus => ({
  ...modifiedFile(path, 0, 0),
  unstagedAdditions: null,
  unstagedDeletions: null,
  binary: true,
});

export const conflictedFile = (path: string): GitFileStatus => ({
  ...modifiedFile(path, 12, 4),
  unstaged: "conflicted",
});

/** A file that differs from where the branch left its base branch. */
export const branchFile = (
  path: string,
  kind: GitBranchFile["kind"],
  additions: number,
  deletions: number,
  origPath: string | null = null,
): GitBranchFile => ({ path, origPath, kind, additions, deletions, binary: false });

/** A small unified diff of one hunk that changes a style block. */
const samplePatch = (file: string): string =>
  [
    `diff --git a/${file} b/${file}`,
    "index 3b18e51..a9c4d2f 100644",
    `--- a/${file}`,
    `+++ b/${file}`,
    "@@ -208,9 +208,12 @@ const styles = stylex.create({",
    "     gap: 8,",
    "   },",
    "   repositoryLabel: {",
    "-    fontWeight: 600,",
    "-    color: colors.textPrimary,",
    "+    fontWeight: 600,",
    "+    color: colors.textSecondary,",
    '+    overflow: "hidden",',
    '+    textOverflow: "ellipsis",',
    '+    whiteSpace: "nowrap",',
    "   },",
    "   repositoryMeta: {",
    "     fontSize: 12,",
    "",
  ].join("\n");

/** A patch of `lines` added lines, to see how the panel scrolls. */
export const longPatch = (file: string, lines: number): string =>
  [
    `diff --git a/${file} b/${file}`,
    "new file mode 100644",
    "--- /dev/null",
    `+++ b/${file}`,
    `@@ -0,0 +1,${lines} @@`,
    ...Array.from({ length: lines }, (_, i) => `+export const value${i} = ${i} // ${"x".repeat(i % 120)}`),
    "",
  ].join("\n");

interface GitFixture {
  /** One status for every path, or one per path (the App asks for each worktree). */
  readonly status: GitStatus | ((path: string) => GitStatus);
  /** What every worktree with a base branch changed since it left that branch. */
  readonly branchFiles?: ReadonlyArray<GitBranchFile>;
  /** What is known of every worktree's pull request; none unless given. Null is while GitHub has not answered. */
  readonly pullRequest?: WorktreePullRequest | null;
  /** What the last turn of any thread changed; without it, no turn was recorded. */
  readonly turn?: Pick<GitTurnChanges, "running" | "files">;
  /** Patch text per file; files without one get `samplePatch`. */
  readonly patches?: Readonly<Record<string, string>>;
  readonly truncated?: ReadonlyArray<string>;
  /** Delay before each answer, to see loading states briefly. */
  readonly latency?: Duration.Input;
}

/** Git query and Command Layers that answer from `fixture`. */
export const gitLayer = (fixture: GitFixture) => {
  const delay = fixture.latency ?? Duration.zero;
  const statusOf = (path: string): GitStatus =>
    typeof fixture.status === "function" ? fixture.status(path) : { ...fixture.status, path };
  const mergeOf = (path: string) => {
    const { branch, baseBranch } = statusOf(path);
    return Effect.succeed({ branch: branch ?? "main", baseBranch: baseBranch ?? "main" }).pipe(
      Effect.delay("1500 millis"),
    );
  };
  return Layer.mergeAll(
    WorktreeGitStatus.toLayer(({ path }) => Effect.succeed(statusOf(path)).pipe(Effect.delay(delay))),
    pullRequestLayer(fixture.pullRequest === undefined ? { pullRequest: null, problem: null } : fixture.pullRequest),
    WorktreeGitBranchChanges.toLayer(({ path }) => {
      const files = fixture.branchFiles ?? [];
      return Effect.succeed({
        baseBranch: statusOf(path).baseBranch ?? "main",
        files,
        totalFiles: files.length,
        filesTruncated: false,
      }).pipe(Effect.delay(delay));
    }),
    ThreadTurnChanges.toLayer(({ threadId }) => {
      const { turn } = fixture;
      if (turn === undefined) return Effect.succeed(null).pipe(Effect.delay(delay));
      return Effect.succeed({
        ...turn,
        threadId,
        turnId: "turn-1",
        totalFiles: turn.files.length,
        filesTruncated: false,
      }).pipe(Effect.delay(delay));
    }),
    WorktreeGitDiff.toLayer(({ path, file, scope }) => {
      const entry = statusOf(path).files.find((f) => f.path === file);
      return Effect.succeed({
        file,
        scope,
        patch: entry?.binary === true ? "" : (fixture.patches?.[file] ?? samplePatch(file)),
        binary: entry?.binary === true,
        truncated: fixture.truncated?.includes(file) ?? false,
      }).pipe(Effect.delay(delay));
    }),
    PushBranch.toLayer(({ path }) =>
      Effect.succeed({ remote: "origin", branch: statusOf(path).branch ?? "main" }).pipe(Effect.delay("1500 millis")),
    ),
    MergeIntoBase.toLayer(({ path }) => mergeOf(path)),
    MergeFromBase.toLayer(({ path }) => mergeOf(path)),
    RefreshWorktreeGit.toLayer(() => Effect.sleep("400 millis")),
    RefreshAllWorktreeGit.toLayer(() => Effect.void),
    PullMainWorktrees.toLayer(() => Effect.void),
    CopyText.toLayer(({ text }) => Effect.succeed({ text })),
  );
};

/** Git queries that never answer: the panel stays in its loading state. */
export const gitLoadingLayer = Layer.mergeAll(
  WorktreeGitStatus.toLayer(() => Effect.never),
  WorktreeGitBranchChanges.toLayer(() => Effect.never),
  ThreadTurnChanges.toLayer(() => Effect.never),
  WorktreeGitDiff.toLayer(() => Effect.never),
  RefreshWorktreeGit.toLayer(() => Effect.void),
  CopyText.toLayer(({ text }) => Effect.succeed({ text })),
);

/** Git status fails with `message`, as when the folder is not a repository. */
export const gitFailureLayer = (message: string) =>
  Layer.mergeAll(
    WorktreeGitStatus.toLayer(() => Effect.fail(new CommandError({ message }))),
    WorktreeGitBranchChanges.toLayer(() => Effect.fail(new CommandError({ message }))),
    ThreadTurnChanges.toLayer(() => Effect.fail(new CommandError({ message }))),
    WorktreeGitDiff.toLayer(() => Effect.fail(new CommandError({ message }))),
    RefreshWorktreeGit.toLayer(() => Effect.void),
    CopyText.toLayer(({ text }) => Effect.succeed({ text })),
  );
