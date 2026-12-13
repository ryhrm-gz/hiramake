import { Context, Effect, Layer, Semaphore } from "effect"
import { InvalidProjectPath, normalizeCwd, ProjectNotFound } from "@ade/protocol"
import { EventStore } from "./EventStore"

/** Manages persisted workspace project folders in the shared event log. */
export class ProjectService extends Context.Service<ProjectService, {
  addProject(cwd: string): Effect.Effect<{ cwd: string; seq: number }, InvalidProjectPath>
  removeProject(cwd: string): Effect.Effect<void, ProjectNotFound | InvalidProjectPath>
}>()("ade/server/ProjectService") {
  static readonly layer = Layer.effect(
    ProjectService,
    Effect.gen(function*() {
      const store = yield* EventStore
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
        const stored = yield* store.append({ _tag: "ProjectAdded", cwd })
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
        yield* store.append({ _tag: "ProjectRemoved", cwd })
      }, Semaphore.withPermits(lock, 1))

      return ProjectService.of({ addProject, removeProject })
    }),
  )
}
