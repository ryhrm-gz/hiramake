import { Cache, Context, Duration, Effect, Exit, FileSystem, Layer, Path, Semaphore, Stream } from "effect";
import { serverMessages } from "../host/ServerLanguage";
import {
  BaseBranchNotFound,
  type FileContent,
  type FileEntry,
  type FileList,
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

/** The most of a file `readFile` returns. */
export const MAX_FILE_BYTES = 512 * 1024;
/** The largest image that `readFile` / `readImage` serves. */
export const MAX_IMAGE_BYTES = 8 * 1024 * 1024;
/** Only tiny raster images are inlined as base64 in `FileContent`; larger ones load via signed `/git/file-raw`. */
const INLINE_IMAGE_MAX_BYTES = 32 * 1024;

/** The images that a page can show, but for an SVG, which is text. */
const IMAGE_TYPES: Readonly<Record<string, string>> = {
  ".avif": "image/avif",
  ".bmp": "image/bmp",
  ".gif": "image/gif",
  ".ico": "image/x-icon",
  ".jpeg": "image/jpeg",
  ".jpg": "image/jpeg",
  ".png": "image/png",
  ".webp": "image/webp",
};

/** As git does, a file with a NUL byte this near its start is binary. */
const BINARY_SNIFF_BYTES = 8000;

const isBinary = (bytes: Uint8Array): boolean => bytes.subarray(0, BINARY_SNIFF_BYTES).includes(0);

const countLines = (bytes: Uint8Array): number => {
  let lines = 0;
  for (let at = bytes.indexOf(10); at >= 0; at = bytes.indexOf(10, at + 1)) lines++;
  return bytes.length > 0 && bytes[bytes.length - 1] !== 10 ? lines + 1 : lines;
};

/** How many worktrees are scanned for their status at once. */
const MAX_STATUS_SCANS = 4;

export type GitStatusError = WorktreeNotFound | NotAGitRepository | GitCommandFailed;
type GitBranchChangesError = GitStatusError | BaseBranchNotFound;
type GitDiffError = GitBranchChangesError | InvalidGitFilePath;
type PushError = GitStatusError | NothingToPush | PushRejected;
type MergeError = GitStatusError | NothingToMerge | MergeConflicts;
type ReadFileError = WorktreeNotFound | NotAGitRepository | InvalidGitFilePath | FileNotFound | FileReadFailed;

interface WorktreeStart {
  /** The folder, as git is run in it. */
  readonly cwd: string;
  readonly baseBranch: string | null;
  readonly commit: string | null;
}

/** Provides git status, unified diffs, and the files of the listed repositories and active worktrees. */
export class GitService extends Context.Service<
  GitService,
  {
    getStatus(path: string): Effect.Effect<GitStatus, GitStatusError>;
    /** What differs in a worktree, uncommitted changes included, from where its branch left its base branch. */
    getBranchChanges(path: string): Effect.Effect<GitBranchChanges, GitBranchChangesError>;
    /** Whether anything does, which git tells much sooner than what it is. */
    hasBranchChanges(path: string): Effect.Effect<boolean, GitBranchChangesError>;
    /** The listed folder that `path` names, as git is run in it. */
    folderOf(path: string): Effect.Effect<string, WorktreeNotFound | NotAGitRepository>;
    /**
     * Where what is new in a listed folder begins: the commit where the worktree's branch left its base branch or,
     * without one, the last commit. A repository without a commit has none.
     */
    startOf(path: string): Effect.Effect<WorktreeStart, WorktreeNotFound | NotAGitRepository>;
    getDiff(input: {
      readonly path: string;
      readonly file: string;
      readonly origPath?: string | undefined;
      readonly scope: GitDiffScope;
    }): Effect.Effect<GitFileDiff, GitDiffError>;
    /** Pushes the checked-out branch to the branch of the same name on its remote, and never by force. */
    push(path: string): Effect.Effect<GitPush, PushError>;
    /** Merges the commits of a worktree's branch into the local branch it was created from. */
    mergeIntoBase(path: string): Effect.Effect<GitMerge, MergeError>;
    /** Merges what that branch got since into the worktree's, in the worktree's folder. */
    mergeFromBase(path: string): Effect.Effect<GitMerge, MergeError>;
    /** Files and folders that match `query`, best first. */
    searchFiles(path: string, query: string): Effect.Effect<ReadonlyArray<FileEntry>, GitStatusError>;
    listFiles(path: string): Effect.Effect<FileList, GitStatusError>;
    /** What is right in `folder`, whether git knows of it or not, but for git's own `.git`. */
    listFolder(path: string, folder: string): Effect.Effect<ReadonlyArray<FileEntry>, ReadFileError>;
    readFile(path: string, file: string): Effect.Effect<FileContent, ReadFileError>;
    /** Raw image bytes of a worktree file, for `GET /git/file-raw` without base64 JSON inflation. */
    readImage(
      path: string,
      file: string,
    ): Effect.Effect<{ readonly mimeType: string; readonly bytes: Uint8Array }, ReadFileError>;
  }
>()("hiramake/server/GitService") {
  static readonly layer = Layer.effect(
    GitService,
    Effect.gen(function* () {
      const store = yield* EventStore;
      const git = yield* Git;
      const fs = yield* FileSystem.FileSystem;
      const path = yield* Path.Path;
      const statusSemaphore = yield* Semaphore.make(MAX_STATUS_SCANS);
      const diffSemaphore = yield* Semaphore.make(2);
      const mergeSemaphore = yield* Semaphore.make(1);

      const resolveTarget = Effect.fnUntraced(function* (rawPath: string) {
        const cwd = normalizeCwd(rawPath);
        const place = placeAt(yield* store.workspace, cwd);
        if (place === undefined) return yield* new WorktreeNotFound({ path: rawPath });
        const worktreeBranch = place.worktree?.branch;

        if (!(yield* git.isRepository(cwd))) return yield* new NotAGitRepository({ cwd });
        return { cwd, worktreeBranch } as const;
      });

      const commandFailed = (cwd: string) => (err: { readonly message: string }) =>
        new GitCommandFailed({ path: cwd, message: err.message });

      const folderOf = (rawPath: string) => Effect.map(resolveTarget(rawPath), ({ cwd }) => cwd);

      /**
       * The branch a worktree was created from, and the one that is checked out. One switched to another branch keeps the
       * base of its own.
       */
      const branchesOf = Effect.fnUntraced(function* (target: {
        readonly cwd: string;
        readonly worktreeBranch: string | undefined;
      }) {
        if (target.worktreeBranch === undefined) return { current: undefined, baseBranch: undefined };
        const current = yield* git.currentBranch(target.cwd);
        const base = current === undefined ? undefined : yield* git.baseBranch(target.cwd, current);
        return { current, baseBranch: base ?? (yield* git.baseBranch(target.cwd, target.worktreeBranch)) };
      });
      const baseBranchOf = (target: Parameters<typeof branchesOf>[0]) =>
        Effect.map(branchesOf(target), ({ baseBranch }) => baseBranch);

      /** A worktree's base branch, whether that is checked out in it, and the commit where its branch left it. */
      const forkPointOf = Effect.fnUntraced(function* (target: {
        readonly cwd: string;
        readonly worktreeBranch: string | undefined;
      }) {
        const { current, baseBranch } = yield* branchesOf(target).pipe(Effect.mapError(commandFailed(target.cwd)));
        if (baseBranch === undefined) return yield* new BaseBranchNotFound({ path: target.cwd });
        const commit = yield* git.mergeBase(target.cwd, baseBranch).pipe(Effect.mapError(commandFailed(target.cwd)));
        return { baseBranch, isOnBase: current === baseBranch, commit } as const;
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
            baseBranch,
            files,
            totalFiles: all.length,
            filesTruncated: all.length > files.length,
          } satisfies GitBranchChanges;
        },
        Semaphore.withPermits(statusSemaphore, 1),
      );

      const hasBranchChanges = Effect.fn("GitService.hasBranchChanges")(
        function* (rawPath: string) {
          const target = yield* resolveTarget(rawPath);
          const { commit } = yield* forkPointOf(target);
          return yield* git.hasChangesSince(target.cwd, commit).pipe(Effect.mapError(commandFailed(target.cwd)));
        },
        Semaphore.withPermits(statusSemaphore, 1),
      );

      const startOf = Effect.fn("GitService.startOf")(function* (rawPath: string) {
        const target = yield* resolveTarget(rawPath);
        const { cwd } = target;
        const fork = yield* Effect.gen(function* () {
          const { baseBranch, isOnBase, commit } = yield* forkPointOf(target);
          return isOnBase ? undefined : { baseBranch, commit };
          // The base branch may be gone by now.
        }).pipe(Effect.orElseSucceed(() => undefined));
        if (fork !== undefined) return { cwd, ...fork };
        const commit = yield* git.head(cwd).pipe(Effect.orElseSucceed(() => null));
        return { cwd, baseBranch: null, commit };
      });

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
              return { file, scope, patch: "", binary: false, truncated: false } satisfies GitFileDiff;
            }
            yield* realPathInside(target.cwd, file, resolved);
          }

          const diff = yield* git
            .diff({
              cwd: target.cwd,
              file,
              origPath,
              scope:
                scope === "branch"
                  ? { since: (yield* forkPointOf(target)).commit }
                  : scope === "uncommitted"
                    ? { since: "HEAD" }
                    : "untracked",
            })
            .pipe(Effect.mapError(commandFailed(target.cwd)));
          return { ...diff, scope } satisfies GitFileDiff;
        },
        Semaphore.withPermits(diffSemaphore, 1),
      );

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
        },
        // Worktrees that merge into the same branch take turns.
        Semaphore.withPermits(mergeSemaphore, 1),
      );

      const mergeIntoBase = Effect.fn("GitService.mergeIntoBase")(function* (rawPath: string) {
        return yield* mergeWithBase(rawPath, "into");
      });

      const mergeFromBase = Effect.fn("GitService.mergeFromBase")(function* (rawPath: string) {
        return yield* mergeWithBase(rawPath, "from");
      });

      // One listing answers the searches sent as a name is typed.
      const fileListings = yield* Cache.makeWith(
        (cwd: string) => Effect.map(git.listFiles(cwd), ({ files }) => withDirectories(files)),
        {
          capacity: 8,
          timeToLive: (exit) => (Exit.isSuccess(exit) ? Duration.seconds(5) : Duration.zero),
        },
      );

      const searchFiles = Effect.fn("GitService.searchFiles")(function* (rawPath: string, query: string) {
        const target = yield* resolveTarget(rawPath);
        const entries = yield* Cache.get(fileListings, target.cwd).pipe(Effect.mapError(commandFailed(target.cwd)));
        return searchEntries(entries, query);
      });

      const listFiles = Effect.fn("GitService.listFiles")(function* (rawPath: string) {
        const target = yield* resolveTarget(rawPath);
        const { files, ignored } = yield* git.listFiles(target.cwd).pipe(Effect.mapError(commandFailed(target.cwd)));
        // An untracked repository inside this one is listed as a folder, `nested/`.
        const isRepository = (file: string) => file.endsWith("/");
        return {
          files: files.filter((file) => !isRepository(file)),
          outside: [...ignored, ...files.filter(isRepository)],
        } satisfies FileList;
      });

      const listFolder = Effect.fn("GitService.listFolder")(function* (rawPath: string, folder: string) {
        const { cwd } = yield* resolveTarget(rawPath);
        const resolved = yield* resolveFile(cwd, folder);
        const exists = yield* fs.exists(resolved).pipe(Effect.orElseSucceed(() => false));
        if (!exists) return yield* new FileNotFound({ path: cwd, file: folder });
        const realFolder = yield* realPathInside(cwd, folder, resolved);
        const found = yield* fs
          .readDirectoryEntries(realFolder)
          .pipe(Effect.mapError(({ message }) => new FileReadFailed({ path: cwd, file: folder, message })));
        return yield* Effect.forEach(
          found.filter(({ name }) => name !== ".git"),
          Effect.fnUntraced(function* ({ name, type }) {
            // A link, such as a package in `node_modules`, goes by what it leads to.
            const isDirectory =
              type === "SymbolicLink"
                ? yield* fs.stat(path.join(realFolder, name)).pipe(
                    Effect.map((info) => info.type === "Directory"),
                    Effect.orElseSucceed(() => false),
                  )
                : type === "Directory";
            return {
              path: path.join(path.relative(cwd, resolved), name),
              kind: isDirectory ? "directory" : "file",
            } satisfies FileEntry;
          }),
          { concurrency: 16 },
        );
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
          return yield* new FileReadFailed({ path: cwd, file, message: serverMessages()("git.notRegularFile") });
        }
        const size = Number(info.size);
        const imageType = size <= MAX_IMAGE_BYTES ? IMAGE_TYPES[path.extname(file).toLowerCase()] : undefined;
        // For larger raster images, sniff only the header instead of base64-encoding megabytes into JSON.
        if (imageType !== undefined && size > INLINE_IMAGE_MAX_BYTES) {
          const headChunks = yield* fs
            .stream(realFile, { bytesToRead: BINARY_SNIFF_BYTES })
            .pipe(Stream.runCollect, Effect.mapError(failed));
          if (isBinary(Buffer.concat(headChunks))) {
            const mtimeMs = info.mtime._tag === "Some" ? info.mtime.value.getTime() : 0;
            return {
              file,
              content: "",
              binary: true,
              truncated: false,
              image: null,
              imageSize: size,
              imageVersion: `${size}-${mtimeMs}`,
            } satisfies FileContent;
          }
        }
        const chunks = yield* fs
          .stream(realFile, {
            bytesToRead:
              (imageType === undefined ? MAX_FILE_BYTES : Math.max(MAX_FILE_BYTES, INLINE_IMAGE_MAX_BYTES)) + 1,
          })
          .pipe(Stream.runCollect, Effect.mapError(failed));
        const bytes = Buffer.concat(chunks);
        const binary = isBinary(bytes);
        const image =
          binary && imageType !== undefined && bytes.length <= INLINE_IMAGE_MAX_BYTES
            ? `data:${imageType};base64,${bytes.toString("base64")}`
            : null;
        const { text, truncated } = binary ? { text: "", truncated: false } : decodeTruncated(bytes, MAX_FILE_BYTES);
        return { file, content: text, binary, truncated, image } satisfies FileContent;
      });

      const readImage = Effect.fn("GitService.readImage")(function* (rawPath: string, file: string) {
        const { cwd } = yield* resolveTarget(rawPath);
        const resolved = yield* resolveFile(cwd, file);
        const exists = yield* fs.exists(resolved).pipe(Effect.orElseSucceed(() => false));
        if (!exists) return yield* new FileNotFound({ path: cwd, file });
        const realFile = yield* realPathInside(cwd, file, resolved);

        const failed = (err: { readonly message: string }) =>
          new FileReadFailed({ path: cwd, file, message: err.message });
        const info = yield* fs.stat(realFile).pipe(Effect.mapError(failed));
        if (info.type !== "File") {
          return yield* new FileReadFailed({ path: cwd, file, message: serverMessages()("git.notRegularFile") });
        }
        const mimeType = IMAGE_TYPES[path.extname(file).toLowerCase()];
        if (mimeType === undefined || Number(info.size) > MAX_IMAGE_BYTES) {
          return yield* new FileNotFound({ path: cwd, file });
        }
        const bytes = yield* fs.readFile(realFile).pipe(Effect.mapError(failed));
        if (!isBinary(bytes)) return yield* new FileNotFound({ path: cwd, file });
        return { mimeType, bytes };
      });

      return GitService.of({
        getStatus,
        getBranchChanges,
        hasBranchChanges,
        folderOf,
        startOf,
        getDiff,
        push,
        mergeIntoBase,
        mergeFromBase,
        searchFiles,
        listFiles,
        listFolder,
        readFile,
        readImage,
      });
    }),
  );
}
