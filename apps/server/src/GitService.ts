import { Cache, Context, Duration, Effect, Exit, FileSystem, Layer, Path, Semaphore } from "effect"
import {
  type FileEntry,
  GitCommandFailed,
  type GitDiffScope,
  type GitFileDiff,
  type GitStatus,
  InvalidGitFilePath,
  normalizeCwd,
  NotAGitRepository,
  WorktreeNotFound,
} from "@ade/protocol"
import { EventStore } from "./EventStore"
import { searchEntries, withDirectories } from "./fileSearch"
import { Git } from "./Git"

/** Maximum concurrent git status scans across worktrees. */
export const GitConcurrencyLimit = Context.Reference<number>("ade/server/GitConcurrencyLimit", {
  defaultValue: () => 4,
})

export type GitStatusError = WorktreeNotFound | NotAGitRepository | GitCommandFailed
export type GitDiffError = WorktreeNotFound | NotAGitRepository | InvalidGitFilePath | GitCommandFailed

/** Provides git status, unified diffs and file search for registered projects and active worktrees. */
export class GitService extends Context.Service<GitService, {
  getStatus(path: string): Effect.Effect<GitStatus, GitStatusError>
  getDiff(input: {
    readonly path: string
    readonly file: string
    readonly scope: GitDiffScope
  }): Effect.Effect<GitFileDiff, GitDiffError>
  /** Files and folders that match `query`, best first. */
  searchFiles(path: string, query: string): Effect.Effect<ReadonlyArray<FileEntry>, GitStatusError>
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

      const getStatus = Effect.fn("GitService.getStatus")(function*(rawPath: string) {
        const target = yield* resolveTarget(rawPath)
        const baseBranch = target.projectCwd !== undefined
          ? yield* git.currentBranch(target.projectCwd)
          : undefined
        return yield* git.status(target.cwd, { baseBranch }).pipe(
          Effect.mapError((err) => new GitCommandFailed({ path: target.cwd, message: err.message })),
        )
      }, Semaphore.withPermits(statusSemaphore, 1))

      const isInsideRoot = (root: string, candidate: string): boolean => {
        const prefix = root.endsWith(path.sep) ? root : root + path.sep
        return candidate !== root && candidate.startsWith(prefix)
      }

      const getDiff = Effect.fn("GitService.getDiff")(function*(input: {
        readonly path: string
        readonly file: string
        readonly scope: GitDiffScope
      }) {
        const target = yield* resolveTarget(input.path)
        const { file, scope } = input
        if (file.trim() === "" || file.includes("\0") || path.isAbsolute(file)) {
          return yield* new InvalidGitFilePath({ path: target.cwd, file })
        }

        const resolved = path.resolve(target.cwd, file)
        if (!isInsideRoot(target.cwd, resolved)) {
          return yield* new InvalidGitFilePath({ path: target.cwd, file })
        }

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
          const [realRoot, realFile] = yield* Effect.all(
            [fs.realPath(target.cwd), fs.realPath(resolved)],
            { concurrency: "unbounded" },
          ).pipe(
            Effect.mapError(() => new InvalidGitFilePath({ path: target.cwd, file })),
          )
          if (!isInsideRoot(realRoot, realFile)) {
            return yield* new InvalidGitFilePath({ path: target.cwd, file })
          }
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

      return GitService.of({ getStatus, getDiff, searchFiles })
    }),
  )
}
