import { Cache, Context, Duration, Effect, Exit, FileSystem, Layer, Path, Semaphore, Stream } from "effect";
import { ChildProcessSpawner } from "effect/process";
import {
  BaseBranchNotFound,
  type FileContent,
  type FileEntry,
  FileNotFound,
  FileReadFailed,
  type GitBranchChanges,
  type GitBranchFile,
  GitCommandFailed,
  type GitDiffScope,
  type GitFileDiff,
  type GitFileStatus,
  type GitMerge,
  type GitPush,
  type GitStatus,
  InvalidGitFilePath,
  MergeConflicts,
  type MergedPullRequest,
  normalizeCwd,
  NotAGitRepository,
  NothingToMerge,
  NothingToPush,
  placeAt,
  PushRejected,
  WorktreeNotFound,
} from "@hiramake/protocol";
import { EventStore } from "../store/EventStore";
import { searchEntries, withDirectories } from "./fileSearch";
import { decodeTruncated, Git, MAX_STATUS_FILES } from "./Git";
import { findMergedPullRequest } from "./mergedPullRequest";

/** The most of a file `readFile` returns. */
export const MAX_FILE_BYTES = 512 * 1024;
/** As git does, a file with a NUL byte this near its start is binary. */
const BINARY_SNIFF_BYTES = 8000;

const isBinary = (bytes: Uint8Array): boolean => bytes.subarray(0, BINARY_SNIFF_BYTES).includes(0);

const countLines = (bytes: Uint8Array): number => {
  let lines = 0;
  for (let at = bytes.indexOf(10); at >= 0; at = bytes.indexOf(10, at + 1)) lines++;
  return bytes.length > 0 && bytes[bytes.length - 1] !== 10 ? lines + 1 : lines;
};

/** Maximum concurrent git status scans across worktrees. */
export const GitConcurrencyLimit = Context.Reference<number>("hiramake/server/GitConcurrencyLimit", {
  defaultValue: () => 4,
});

export type GitStatusError = WorktreeNotFound | NotAGitRepository | GitCommandFailed;
export type GitBranchChangesError = GitStatusError | BaseBranchNotFound;
export type GitDiffError = GitBranchChangesError | InvalidGitFilePath;
export type PushError = GitStatusError | NothingToPush | PushRejected;
export type MergeError = GitStatusError | NothingToMerge | MergeConflicts;
export type ReadFileError = WorktreeNotFound | NotAGitRepository | InvalidGitFilePath | FileNotFound | FileReadFailed;

/** Provides git status, unified diffs, and the files of registered projects and active worktrees. */
export class GitService extends Context.Service<
  GitService,
  {
    getStatus(path: string): Effect.Effect<GitStatus, GitStatusError>;
    /** What differs in a worktree, uncommitted changes included, from where its branch left its base branch. */
    getBranchChanges(path: string): Effect.Effect<GitBranchChanges, GitBranchChangesError>;
    getDiff(input: {
      readonly path: string;
      readonly file: string;
      readonly origPath?: string | undefined;
      readonly scope: GitDiffScope;
    }): Effect.Effect<GitFileDiff, GitDiffError>;
    /**
     * The merged pull request that has all of the worktree's branch, by which the worktree can go. Null for a project's
     * folder, while another branch than the worktree's own is checked out, and where GitHub can't be asked.
     */
    getMergedPullRequest(path: string): Effect.Effect<MergedPullRequest | null, GitStatusError>;
    /** Pushes the checked-out branch to the branch of the same name on its remote, and never by force. */
    push(path: string): Effect.Effect<GitPush, PushError>;
    /** Merges the commits of a worktree's branch into the local branch it was created from. */
    mergeIntoBase(path: string): Effect.Effect<GitMerge, MergeError>;
    /** Merges what that branch got since into the worktree's, in the worktree's folder. */
    mergeFromBase(path: string): Effect.Effect<GitMerge, MergeError>;
    /** Files and folders that match `query`, best first. */
    searchFiles(path: string, query: string): Effect.Effect<ReadonlyArray<FileEntry>, GitStatusError>;
    /** Every file, tracked or not, except ignored ones. */
    listFiles(path: string): Effect.Effect<ReadonlyArray<string>, GitStatusError>;
    readFile(path: string, file: string): Effect.Effect<FileContent, ReadFileError>;
  }
>()("hiramake/server/GitService") {
  static readonly layer = Layer.effect(
    GitService,
    Effect.gen(function* () {
      const store = yield* EventStore;
      const git = yield* Git;
      const fs = yield* FileSystem.FileSystem;
      const path = yield* Path.Path;
      const spawner = yield* ChildProcessSpawner.ChildProcessSpawner;
      const statusLimit = Math.max(1, yield* GitConcurrencyLimit);
      const statusSemaphore = yield* Semaphore.make(statusLimit);
      const diffSemaphore = yield* Semaphore.make(2);
      const mergeSemaphore = yield* Semaphore.make(1);

      const resolveTarget = Effect.fnUntraced(function* (rawPath: string) {
        const cwd = normalizeCwd(rawPath);
        if (cwd === "") return yield* new WorktreeNotFound({ path: rawPath });

        const place = placeAt(yield* store.workspace, cwd);
        if (place === undefined) return yield* new WorktreeNotFound({ path: rawPath });
        const worktreeBranch = place.worktree?.branch;

        const isRepository = yield* fs.exists(path.join(cwd, ".git")).pipe(Effect.orElseSucceed(() => false));
        if (!isRepository) {
          return yield* new NotAGitRepository({ cwd });
        }
        return { cwd, worktreeBranch } as const;
      });

      const commandFailed = (cwd: string) => (err: { readonly message: string }) =>
        new GitCommandFailed({ path: cwd, message: err.message });

      /** The branch a worktree was created from. One switched to another branch keeps the base of its own. */
      const baseBranchOf = Effect.fnUntraced(function* (target: {
        readonly cwd: string;
        readonly worktreeBranch: string | undefined;
      }) {
        if (target.worktreeBranch === undefined) return undefined;
        const current = yield* git.currentBranch(target.cwd);
        const base = current === undefined ? undefined : yield* git.baseBranch(target.cwd, current);
        return base ?? (yield* git.baseBranch(target.cwd, target.worktreeBranch));
      });

      /** A worktree's base branch, and the commit where its branch left it. */
      const forkPointOf = Effect.fnUntraced(function* (target: {
        readonly cwd: string;
        readonly worktreeBranch: string | undefined;
      }) {
        const baseBranch = yield* baseBranchOf(target).pipe(Effect.mapError(commandFailed(target.cwd)));
        if (baseBranch === undefined) return yield* new BaseBranchNotFound({ path: target.cwd });
        const commit = yield* git.mergeBase(target.cwd, baseBranch).pipe(Effect.mapError(commandFailed(target.cwd)));
        return { baseBranch, commit } as const;
      });

      /**
       * The lines of an untracked file, which git has no stats for. None for a file over
       * `MAX_FILE_BYTES`, one that is gone by now, and anything but a regular file, links included.
       */
      const untrackedStats = Effect.fnUntraced(
        function* (cwd: string, realRoot: string, file: string) {
          const none = { binary: false, lines: null };
          const realFile = yield* fs.realPath(path.join(cwd, file));
          if (realFile !== path.join(realRoot, file)) return none;
          const info = yield* fs.stat(realFile);
          if (info.type !== "File" || Number(info.size) > MAX_FILE_BYTES) return none;
          const bytes = yield* fs.readFile(realFile);
          return isBinary(bytes) ? { binary: true, lines: null } : { binary: false, lines: countLines(bytes) };
        },
        Effect.orElseSucceed(() => ({ binary: false, lines: null })),
      );

      /** `files` with the untracked ones, which `isUntracked` picks, changed by `add` to carry their stats. */
      const withUntrackedStats = Effect.fnUntraced(function* <F extends { readonly path: string }>(
        cwd: string,
        files: ReadonlyArray<F>,
        isUntracked: (file: F) => boolean,
        add: (file: F, stats: { readonly binary: boolean; readonly lines: number | null }) => F,
      ) {
        const realRoot = yield* fs.realPath(cwd).pipe(Effect.orElseSucceed(() => cwd));
        return yield* Effect.forEach(
          files,
          (file) =>
            isUntracked(file)
              ? Effect.map(untrackedStats(cwd, realRoot, file.path), (stats) => add(file, stats))
              : Effect.succeed(file),
          { concurrency: 16 },
        );
      });

      const getStatus = Effect.fn("GitService.getStatus")(
        function* (rawPath: string) {
          const target = yield* resolveTarget(rawPath);
          const status = yield* baseBranchOf(target).pipe(
            Effect.flatMap((baseBranch) => git.status(target.cwd, { baseBranch })),
            Effect.mapError(commandFailed(target.cwd)),
          );
          const files = yield* withUntrackedStats(
            target.cwd,
            status.files,
            (file) => file.unstaged === "untracked",
            (file, { binary, lines }): GitFileStatus => ({
              ...file,
              binary,
              unstagedAdditions: lines,
              unstagedDeletions: lines === null ? null : 0,
            }),
          );
          return { ...status, files };
        },
        Semaphore.withPermits(statusSemaphore, 1),
      );

      const getBranchChanges = Effect.fn("GitService.getBranchChanges")(
        function* (rawPath: string) {
          const target = yield* resolveTarget(rawPath);
          const { baseBranch, commit } = yield* forkPointOf(target);
          const all = yield* git.changesSince(target.cwd, commit).pipe(Effect.mapError(commandFailed(target.cwd)));
          const files = yield* withUntrackedStats(
            target.cwd,
            all.slice(0, MAX_STATUS_FILES),
            (file) => file.kind === "untracked",
            (file, { binary, lines }): GitBranchFile => ({
              ...file,
              binary,
              additions: lines,
              deletions: lines === null ? null : 0,
            }),
          );
          return {
            path: target.cwd,
            baseBranch,
            files,
            totalFiles: all.length,
            filesTruncated: all.length > files.length,
          } satisfies GitBranchChanges;
        },
        Semaphore.withPermits(statusSemaphore, 1),
      );

      const isInsideRoot = (root: string, candidate: string): boolean => {
        const prefix = root.endsWith(path.sep) ? root : root + path.sep;
        return candidate !== root && candidate.startsWith(prefix);
      };

      /** The absolute path of `file`, which must name something under `cwd`. */
      const resolveFile = Effect.fnUntraced(function* (cwd: string, file: string) {
        const resolved = path.resolve(cwd, file);
        if (file.trim() === "" || file.includes("\0") || path.isAbsolute(file) || !isInsideRoot(cwd, resolved)) {
          return yield* new InvalidGitFilePath({ path: cwd, file });
        }
        return resolved;
      });

      /** Where `resolved` really is, refusing a symlink that leads out of `cwd`. */
      const realPathInside = Effect.fnUntraced(function* (cwd: string, file: string, resolved: string) {
        const [realRoot, realFile] = yield* Effect.all([fs.realPath(cwd), fs.realPath(resolved)], {
          concurrency: "unbounded",
        }).pipe(Effect.mapError(() => new InvalidGitFilePath({ path: cwd, file })));
        if (!isInsideRoot(realRoot, realFile)) {
          return yield* new InvalidGitFilePath({ path: cwd, file });
        }
        return realFile;
      });

      const getDiff = Effect.fn("GitService.getDiff")(
        function* (input: {
          readonly path: string;
          readonly file: string;
          readonly origPath?: string | undefined;
          readonly scope: GitDiffScope;
        }) {
          const target = yield* resolveTarget(input.path);
          const { file, origPath, scope } = input;
          const resolved = yield* resolveFile(target.cwd, file);
          if (origPath !== undefined) yield* resolveFile(target.cwd, origPath);

          if (scope === "untracked") {
            const exists = yield* fs.exists(resolved).pipe(Effect.orElseSucceed(() => false));
            if (!exists) {
              return {
                path: target.cwd,
                file,
                scope,
                patch: "",
                binary: false,
                truncated: false,
              } satisfies GitFileDiff;
            }
            yield* realPathInside(target.cwd, file, resolved);
          }

          const diff = yield* git
            .diff({
              cwd: target.cwd,
              file,
              origPath,
              scope: scope === "branch" ? { since: (yield* forkPointOf(target)).commit } : scope,
            })
            .pipe(Effect.mapError(commandFailed(target.cwd)));
          return { ...diff, scope } satisfies GitFileDiff;
        },
        Semaphore.withPermits(diffSemaphore, 1),
      );

      const getMergedPullRequest = Effect.fn("GitService.getMergedPullRequest")(function* (rawPath: string) {
        const { cwd, worktreeBranch } = yield* resolveTarget(rawPath);
        // Removing the worktree deletes its own branch, so another one's pull request says nothing of what would be lost.
        if (worktreeBranch === undefined || (yield* git.currentBranch(cwd)) !== worktreeBranch) return null;
        const head = yield* git
          .run(cwd, ["rev-parse", "--verify", `refs/heads/${worktreeBranch}`], { readOnly: true })
          .pipe(Effect.mapError(commandFailed(cwd)));
        if (head.exitCode !== 0) return null;
        const headOid = head.stdout.trim();
        const number = yield* findMergedPullRequest(spawner, { cwd, branch: worktreeBranch, commit: headOid }).pipe(
          Effect.catch((err) =>
            Effect.as(Effect.logDebug(`Pull requests of ${worktreeBranch} not read: ${err.message}`), undefined),
          ),
        );
        return number === undefined ? null : ({ number, headOid } satisfies MergedPullRequest);
      });

      const push = Effect.fn("GitService.push")(function* (rawPath: string) {
        const { cwd } = yield* resolveTarget(rawPath);
        const { branch, upstream, push: target } = yield* git.status(cwd).pipe(Effect.mapError(commandFailed(cwd)));
        if (branch === null || target === null || target.ahead === 0) return yield* new NothingToPush({ path: cwd });
        const { remote } = target;
        const accepted = yield* git
          .push(cwd, { remote, branch, setUpstream: upstream === null })
          .pipe(Effect.mapError(commandFailed(cwd)));
        if (!accepted) return yield* new PushRejected({ path: cwd });
        return { remote, branch } satisfies GitPush;
      });

      /** Merges a worktree's branch `into` its base branch, or takes in what is new `from` that one. */
      const mergeWithBase = Effect.fnUntraced(
        function* (rawPath: string, direction: "into" | "from") {
          const target = yield* resolveTarget(rawPath);
          const { cwd } = target;
          const { branch, baseBranch, commitsAheadOfBase, commitsBehindBase } = yield* baseBranchOf(target).pipe(
            Effect.flatMap((base) => git.status(cwd, { baseBranch: base })),
            Effect.mapError(commandFailed(cwd)),
          );
          const commits = direction === "into" ? commitsAheadOfBase : commitsBehindBase;
          if (branch === null || baseBranch === null || commits === 0) {
            return yield* new NothingToMerge({ path: cwd });
          }
          const merged = yield* git
            .merge(cwd, direction === "into" ? { from: branch, into: baseBranch } : { from: baseBranch, into: branch })
            .pipe(Effect.mapError(commandFailed(cwd)));
          if (!merged) return yield* new MergeConflicts({ path: cwd, baseBranch });
          return { branch, baseBranch } satisfies GitMerge;
          // Worktrees that merge into the same branch take turns.
        },
        Semaphore.withPermits(mergeSemaphore, 1),
      );

      const mergeIntoBase = Effect.fn("GitService.mergeIntoBase")(function* (rawPath: string) {
        return yield* mergeWithBase(rawPath, "into");
      });

      const mergeFromBase = Effect.fn("GitService.mergeFromBase")(function* (rawPath: string) {
        return yield* mergeWithBase(rawPath, "from");
      });

      // One listing answers the searches sent as a name is typed.
      const fileListings = yield* Cache.makeWith((cwd: string) => Effect.map(git.listFiles(cwd), withDirectories), {
        capacity: 8,
        timeToLive: (exit) => (Exit.isSuccess(exit) ? Duration.seconds(5) : Duration.zero),
      });

      const searchFiles = Effect.fn("GitService.searchFiles")(function* (rawPath: string, query: string) {
        const target = yield* resolveTarget(rawPath);
        const entries = yield* Cache.get(fileListings, target.cwd).pipe(Effect.mapError(commandFailed(target.cwd)));
        return searchEntries(entries, query);
      });

      const listFiles = Effect.fn("GitService.listFiles")(function* (rawPath: string) {
        const target = yield* resolveTarget(rawPath);
        const files = yield* git.listFiles(target.cwd).pipe(Effect.mapError(commandFailed(target.cwd)));
        // An untracked repository inside this one is listed as a folder, `nested/`.
        return files.filter((file) => !file.endsWith("/"));
      });

      const readFile = Effect.fn("GitService.readFile")(function* (rawPath: string, file: string) {
        const { cwd } = yield* resolveTarget(rawPath);
        const resolved = yield* resolveFile(cwd, file);
        const exists = yield* fs.exists(resolved).pipe(Effect.orElseSucceed(() => false));
        if (!exists) return yield* new FileNotFound({ path: cwd, file });
        const realFile = yield* realPathInside(cwd, file, resolved);

        const failed = (err: { readonly message: string }) =>
          new FileReadFailed({ path: cwd, file, message: err.message });
        // A submodule is listed like a file, and reading a pipe or a device would never end.
        const info = yield* fs.stat(realFile).pipe(Effect.mapError(failed));
        if (info.type !== "File") {
          return yield* new FileReadFailed({ path: cwd, file, message: "通常のファイルではありません" });
        }
        const chunks = yield* fs
          .stream(realFile, { bytesToRead: MAX_FILE_BYTES + 1 })
          .pipe(Stream.runCollect, Effect.mapError(failed));
        const bytes = Buffer.concat(chunks);
        const binary = isBinary(bytes);
        const { text, truncated } = binary ? { text: "", truncated: false } : decodeTruncated(bytes, MAX_FILE_BYTES);
        return { path: cwd, file, content: text, binary, truncated } satisfies FileContent;
      });

      return GitService.of({
        getStatus,
        getBranchChanges,
        getDiff,
        getMergedPullRequest,
        push,
        mergeIntoBase,
        mergeFromBase,
        searchFiles,
        listFiles,
        readFile,
      });
    }),
  );
}
