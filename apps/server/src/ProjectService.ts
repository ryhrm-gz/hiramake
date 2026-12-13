import { Context, Effect, FileSystem, Layer, Path, Semaphore } from "effect"
import { InvalidProjectPath, normalizeCwd, NotAGitRepository, ProjectNotFound } from "@ade/protocol"
import { EventStore } from "./EventStore"
import { Git } from "./Git"
import { TerminalService } from "./TerminalService"

/** Manages persisted workspace project folders in the shared event log. A project is a git repository root. */
export class ProjectService extends Context.Service<ProjectService, {
  addProject(cwd: string): Effect.Effect<{ cwd: string; seq: number }, InvalidProjectPath | NotAGitRepository>
  removeProject(cwd: string): Effect.Effect<void, ProjectNotFound | InvalidProjectPath>
}>()("ade/server/ProjectService") {
  static readonly layer = Layer.effect(
    ProjectService,
    Effect.gen(function*() {
      const store = yield* EventStore
      const git = yield* Git
      const terminals = yield* TerminalService
      const fs = yield* FileSystem.FileSystem
      const path = yield* Path.Path
      const lock = yield* Semaphore.make(1)

      const addProject = Effect.fn("ProjectService.addProject")(function*(rawCwd: string) {
        const cwd = normalizeCwd(rawCwd)
        if (cwd === "") {
          return yield* new InvalidProjectPath({ cwd: rawCwd })
        }
        const existing = (yield* store.projects()).find((p) => p.cwd === cwd)
        if (existing) {
          return { cwd: existing.cwd, seq: existing.addedSeq }
        }
        // `.git` is a directory in a normal clone and a file in a worktree or submodule.
        const isRepository = yield* fs.exists(path.join(cwd, ".git")).pipe(Effect.orElseSucceed(() => false))
        if (!isRepository) {
          return yield* new NotAGitRepository({ cwd })
        }
        const branch = yield* git.currentBranch(cwd)
        const stored = yield* store.append({
          _tag: "ProjectAdded",
          cwd,
          ...(branch !== undefined ? { branch } : {}),
        })
        return { cwd, seq: stored.seq }
      }, Semaphore.withPermits(lock, 1))

      const removeProject = Effect.fn("ProjectService.removeProject")(function*(rawCwd: string) {
        const cwd = normalizeCwd(rawCwd)
        if (cwd === "") {
          return yield* new InvalidProjectPath({ cwd: rawCwd })
        }
        const existing = (yield* store.projects()).find((p) => p.cwd === cwd)
        if (!existing) {
          return yield* new ProjectNotFound({ cwd })
        }
        const worktrees = (yield* store.worktrees()).filter((wt) => wt.projectCwd === cwd)
        yield* terminals.closeByCwd(cwd)
        yield* Effect.forEach(worktrees, (wt) => terminals.closeByCwd(wt.path), { discard: true })
        yield* store.append({ _tag: "ProjectRemoved", cwd })
      }, Semaphore.withPermits(lock, 1))

      return ProjectService.of({ addProject, removeProject })
    }),
  )
}
