import { Cache, Context, Duration, Effect, Exit, FileSystem, Layer, Path, Semaphore, Stream } from "effect"
import {
  type FileContent,
  type FileEntry,
  FileNotFound,
  FileReadFailed,
  GitCommandFailed,
  type GitDiffScope,
  type GitFileDiff,
  type GitFileStatus,
  type GitStatus,
  InvalidGitFilePath,
  normalizeCwd,
  NotAGitRepository,
  WorktreeNotFound,
} from "@ade/protocol"
import { EventStore } from "./EventStore"
import { searchEntries, withDirectories } from "./fileSearch"
import { decodeTruncated, Git } from "./Git"

/** The most of a file `readFile` returns. */
export const MAX_FILE_BYTES = 512 * 1024
/** As git does, a file with a NUL byte this near its start is binary. */
const BINARY_SNIFF_BYTES = 8000

const isBinary = (bytes: Uint8Array): boolean => bytes.subarray(0, BINARY_SNIFF_BYTES).includes(0)

const countLines = (bytes: Uint8Array): number => {
  let lines = 0
  for (let at = bytes.indexOf(10); at >= 0; at = bytes.indexOf(10, at + 1)) lines++
  return bytes.length > 0 && bytes[bytes.length - 1] !== 10 ? lines + 1 : lines
}

/** Maximum concurrent git status scans across worktrees. */
export const GitConcurrencyLimit = Context.Reference<number>("ade/server/GitConcurrencyLimit", {
  defaultValue: () => 4,
})

export type GitStatusError = WorktreeNotFound | NotAGitRepository | GitCommandFailed
export type GitDiffError = WorktreeNotFound | NotAGitRepository | InvalidGitFilePath | GitCommandFailed
export type ReadFileError = WorktreeNotFound | NotAGitRepository | InvalidGitFilePath | FileNotFound | FileReadFailed

/** Provides git status, unified diffs, and the files of registered projects and active worktrees. */
export class GitService extends Context.Service<GitService, {
  getStatus(path: string): Effect.Effect<GitStatus, GitStatusError>
  getDiff(input: {
    readonly path: string
    readonly file: string
    readonly scope: GitDiffScope
  }): Effect.Effect<GitFileDiff, GitDiffError>
  /** Files and folders that match `query`, best first. */
  searchFiles(path: string, query: string): Effect.Effect<ReadonlyArray<FileEntry>, GitStatusError>
  /** Every file, tracked or not, except ignored ones. */
  listFiles(path: string): Effect.Effect<ReadonlyArray<string>, GitStatusError>
  readFile(path: string, file: string): Effect.Effect<FileContent, ReadFileError>
}>()("ade/server/GitService") {
  static readonly layer = Layer.effect(
    GitService,
    Effect.gen(function*() {
      const store = yield* EventStore
      const git = yield* Git
      const fs = yield* FileSystem.FileSystem
      const path = yield* Path.Path
      const statusLimit = Math.max(1, yield* GitConcurrencyLimit)
      const statusSemaphore = yield* Semaphore.make(statusLimit)
      const diffSemaphore = yield* Semaphore.make(2)

      const resolveTarget = Effect.fnUntraced(function*(rawPath: string) {
        const cwd = normalizeCwd(rawPath)
        if (cwd === "") return yield* new WorktreeNotFound({ path: rawPath })

        const [projects, worktrees] = yield* Effect.all([store.projects(), store.worktrees()], {
          concurrency: "unbounded",
        })

        let projectCwd: string | undefined
        if (projects.some((p) => p.cwd === cwd)) {
          projectCwd = undefined
        } else {
          const wt = worktrees.find((item) => item.path === cwd && !item.removed)
          if (wt === undefined || !projects.some((p) => p.cwd === wt.projectCwd)) {
            return yield* new WorktreeNotFound({ path: rawPath })
          }
          projectCwd = wt.projectCwd
        }

        const isRepository = yield* fs.exists(path.join(cwd, ".git")).pipe(Effect.orElseSucceed(() => false))
        if (!isRepository) {
          return yield* new NotAGitRepository({ cwd })
        }
        return { cwd, projectCwd } as const
      })

      /**
       * Adds the lines of an untracked file, which git has no stats for. Left without any: a file over
       * `MAX_FILE_BYTES`, one that is gone by now, and anything but a regular file, links included.
       */
      const withUntrackedStats = Effect.fnUntraced(function*(cwd: string, realRoot: string, file: GitFileStatus) {
        if (file.unstaged !== "untracked") return file
        const realFile = yield* fs.realPath(path.join(cwd, file.path))
        if (realFile !== path.join(realRoot, file.path)) return file
        const info = yield* fs.stat(realFile)
        if (info.type !== "File" || Number(info.size) > MAX_FILE_BYTES) return file
        const bytes = yield* fs.readFile(realFile)
        return isBinary(bytes)
          ? { ...file, binary: true }
          : { ...file, unstagedAdditions: countLines(bytes), unstagedDeletions: 0 }
      }, (effect, _cwd, _realRoot, file) => Effect.orElseSucceed(effect, () => file))

      const getStatus = Effect.fn("GitService.getStatus")(function*(rawPath: string) {
        const target = yield* resolveTarget(rawPath)
        const baseBranch = target.projectCwd !== undefined
          ? yield* git.currentBranch(target.projectCwd)
          : undefined
        const status = yield* git.status(target.cwd, { baseBranch }).pipe(
          Effect.mapError((err) => new GitCommandFailed({ path: target.cwd, message: err.message })),
        )
        const realRoot = yield* fs.realPath(target.cwd).pipe(Effect.orElseSucceed(() => target.cwd))
        const files = yield* Effect.forEach(
          status.files,
          (file) => withUntrackedStats(target.cwd, realRoot, file),
          { concurrency: 16 },
        )
        return { ...status, files }
      }, Semaphore.withPermits(statusSemaphore, 1))

      const isInsideRoot = (root: string, candidate: string): boolean => {
        const prefix = root.endsWith(path.sep) ? root : root + path.sep
        return candidate !== root && candidate.startsWith(prefix)
      }

      /** The absolute path of `file`, which must name something under `cwd`. */
      const resolveFile = Effect.fnUntraced(function*(cwd: string, file: string) {
        const resolved = path.resolve(cwd, file)
        if (file.trim() === "" || file.includes("\0") || path.isAbsolute(file) || !isInsideRoot(cwd, resolved)) {
          return yield* new InvalidGitFilePath({ path: cwd, file })
        }
        return resolved
      })

      /** Where `resolved` really is, refusing a symlink that leads out of `cwd`. */
      const realPathInside = Effect.fnUntraced(function*(cwd: string, file: string, resolved: string) {
        const [realRoot, realFile] = yield* Effect.all(
          [fs.realPath(cwd), fs.realPath(resolved)],
          { concurrency: "unbounded" },
        ).pipe(
          Effect.mapError(() => new InvalidGitFilePath({ path: cwd, file })),
        )
        if (!isInsideRoot(realRoot, realFile)) {
          return yield* new InvalidGitFilePath({ path: cwd, file })
        }
        return realFile
      })

      const getDiff = Effect.fn("GitService.getDiff")(function*(input: {
        readonly path: string
        readonly file: string
        readonly scope: GitDiffScope
      }) {
        const target = yield* resolveTarget(input.path)
        const { file, scope } = input
        const resolved = yield* resolveFile(target.cwd, file)

        if (scope === "untracked") {
          const exists = yield* fs.exists(resolved).pipe(Effect.orElseSucceed(() => false))
          if (!exists) {
            return {
              path: target.cwd,
              file,
              scope,
              patch: "",
              binary: false,
              truncated: false,
            } satisfies GitFileDiff
          }
          yield* realPathInside(target.cwd, file, resolved)
        }

        return yield* git.diff({ cwd: target.cwd, file, scope }).pipe(
          Effect.mapError((err) => new GitCommandFailed({ path: target.cwd, message: err.message })),
        )
      }, Semaphore.withPermits(diffSemaphore, 1))

      // One listing answers the searches sent as a name is typed.
      const fileListings = yield* Cache.makeWith(
        (cwd: string) => Effect.map(git.listFiles(cwd), withDirectories),
        {
          capacity: 8,
          timeToLive: (exit) => (Exit.isSuccess(exit) ? Duration.seconds(5) : Duration.zero),
        },
      )

      const searchFiles = Effect.fn("GitService.searchFiles")(function*(rawPath: string, query: string) {
        const target = yield* resolveTarget(rawPath)
        const entries = yield* Cache.get(fileListings, target.cwd).pipe(
          Effect.mapError((err) => new GitCommandFailed({ path: target.cwd, message: err.message })),
        )
        return searchEntries(entries, query)
      })

      const listFiles = Effect.fn("GitService.listFiles")(function*(rawPath: string) {
        const target = yield* resolveTarget(rawPath)
        const files = yield* git.listFiles(target.cwd).pipe(
          Effect.mapError((err) => new GitCommandFailed({ path: target.cwd, message: err.message })),
        )
        // An untracked repository inside this one is listed as a folder, `nested/`.
        return files.filter((file) => !file.endsWith("/"))
      })

      const readFile = Effect.fn("GitService.readFile")(function*(rawPath: string, file: string) {
        const { cwd } = yield* resolveTarget(rawPath)
        const resolved = yield* resolveFile(cwd, file)
        const exists = yield* fs.exists(resolved).pipe(Effect.orElseSucceed(() => false))
        if (!exists) return yield* new FileNotFound({ path: cwd, file })
        const realFile = yield* realPathInside(cwd, file, resolved)

        const failed = (err: { readonly message: string }) =>
          new FileReadFailed({ path: cwd, file, message: err.message })
        // A submodule is listed like a file, and reading a pipe or a device would never end.
        const info = yield* fs.stat(realFile).pipe(Effect.mapError(failed))
        if (info.type !== "File") {
          return yield* new FileReadFailed({ path: cwd, file, message: "通常のファイルではありません" })
        }
        const chunks = yield* fs.stream(realFile, { bytesToRead: MAX_FILE_BYTES + 1 }).pipe(
          Stream.runCollect,
          Effect.mapError(failed),
        )
        const bytes = Buffer.concat(chunks)
        const binary = isBinary(bytes)
        const { text, truncated } = binary
          ? { text: "", truncated: false }
          : decodeTruncated(bytes, MAX_FILE_BYTES)
        return { path: cwd, file, content: text, binary, truncated } satisfies FileContent
      })

      return GitService.of({ getStatus, getDiff, searchFiles, listFiles, readFile })
    }),
  )
}
