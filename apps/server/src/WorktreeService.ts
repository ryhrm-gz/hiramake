import { homedir } from "node:os"
import { Context, Effect, FileSystem, Layer, Path, Semaphore } from "effect"
import {
  type EffortLevel,
  InvalidProjectPath,
  InvalidSettings,
  normalizeCwd,
  NotAGitRepository,
  type PermissionMode,
  ProjectNotFound,
  ProviderEffortLevels,
  ProviderKinds,
  ProviderPermissionModes,
  type Settings,
  type SettingsPatch,
  WorktreeCreationFailed,
  WorktreeNotFound,
  WorktreeRemovalFailed,
} from "@ade/protocol"
import { EventStore } from "./EventStore"
import { Git } from "./Git"
import { ProviderService } from "./ProviderService"
import { TerminalService } from "./TerminalService"

const randomBranchName = (): string => {
  const alphabet = "abcdefghijklmnopqrstuvwxyz0123456789"
  const bytes = crypto.getRandomValues(new Uint8Array(8))
  return Array.from(bytes, (b) => alphabet[b % alphabet.length]).join("")
}

/**
 * Picks the branch name for a new worktree. The default is a random string;
 * swap it (e.g. for an LLM-generated name) by providing another value.
 */
export const BranchNameGenerator = Context.Reference<{
  generate(input: { readonly projectCwd: string }): Effect.Effect<string>
}>("ade/server/BranchNameGenerator", {
  defaultValue: () => ({ generate: () => Effect.sync(randomBranchName) }),
})

/** Marks a folder under the worktree root as belonging to one project, so same-named projects get separate folders. */
export const projectMarkerFile = ".ryhrm-gz-ade-project"

const toDirName = (name: string, fallback: string): string => {
  const cleaned = name.replace(/[^A-Za-z0-9._-]+/g, "-").replace(/^[-.]+|-+$/g, "")
  return cleaned === "" ? fallback : cleaned
}

const maxNameAttempts = 10

/**
 * Creates git worktrees for projects, laid out as `<worktreeRoot>/<project>/<branch>`,
 * and owns the setting that chooses `worktreeRoot`.
 */
export class WorktreeService extends Context.Service<WorktreeService, {
  createWorktree(projectCwd: string): Effect.Effect<
    { path: string; branch: string; seq: number },
    ProjectNotFound | InvalidProjectPath | NotAGitRepository | WorktreeCreationFailed
  >
  /**
   * Stops the worktree's threads and removes its folder, uncommitted changes included.
   * Per the settings, also deletes its threads and force-deletes its local branch;
   * a branch that can't be deleted is reported, not a failure.
   */
  removeWorktree(path: string): Effect.Effect<
    {
      deletedThreadIds: ReadonlyArray<string>
      branchDeleted: boolean
      branchError?: string
      seq: number
    },
    WorktreeNotFound | WorktreeRemovalFailed
  >
  updateSettings(input: SettingsPatch): Effect.Effect<{ settings: Settings; seq: number }, InvalidSettings>
}>()("ade/server/WorktreeService") {
  static readonly layer = (options: { readonly defaultRoot: string }) =>
    Layer.effect(
      WorktreeService,
      Effect.gen(function*() {
        const store = yield* EventStore
        const git = yield* Git
        const providers = yield* ProviderService
        const terminals = yield* TerminalService
        const fs = yield* FileSystem.FileSystem
        const path = yield* Path.Path
        const branchNames = yield* BranchNameGenerator
        const lock = yield* Semaphore.make(1)

        const failed = (projectCwd: string) => (cause: { readonly message: string }) =>
          new WorktreeCreationFailed({ projectCwd, message: cause.message })

        // Reuse the folder whose marker names this project; otherwise take the first free `<name>`, `<name>-2`, …
        const projectDir = Effect.fnUntraced(function*(root: string, projectCwd: string) {
          const base = toDirName(path.basename(projectCwd), "project")
          for (let i = 1;; i++) {
            const dir = path.join(root, i === 1 ? base : `${base}-${i}`)
            const marker = path.join(dir, projectMarkerFile)
            if (!(yield* fs.exists(dir))) {
              yield* fs.makeDirectory(dir, { recursive: true })
              yield* fs.writeFileString(marker, `${projectCwd}\n`)
              return dir
            }
            if ((yield* fs.exists(marker)) && (yield* fs.readFileString(marker)).trim() === projectCwd) {
              return dir
            }
          }
        })

        const createWorktree = Effect.fn("WorktreeService.createWorktree")(function*(rawCwd: string) {
          const projectCwd = normalizeCwd(rawCwd)
          if (projectCwd === "") return yield* new InvalidProjectPath({ cwd: rawCwd })
          if (!(yield* store.projects()).some((p) => p.cwd === projectCwd)) {
            return yield* new ProjectNotFound({ cwd: projectCwd })
          }
          const isRepository = yield* fs.exists(path.join(projectCwd, ".git")).pipe(
            Effect.orElseSucceed(() => false),
          )
          if (!isRepository) return yield* new NotAGitRepository({ cwd: projectCwd })

          const root = (yield* store.settings()).worktreeRoot ?? options.defaultRoot
          const dir = yield* projectDir(root, projectCwd).pipe(Effect.mapError(failed(projectCwd)))

          for (let attempt = 0; attempt < maxNameAttempts; attempt++) {
            const branch = (yield* branchNames.generate({ projectCwd })).trim()
            if (branch === "") continue
            const worktreePath = path.join(dir, toDirName(branch, "worktree"))
            const taken = (yield* git.branchExists(projectCwd, branch).pipe(Effect.mapError(failed(projectCwd)))) ||
              (yield* fs.exists(worktreePath).pipe(Effect.mapError(failed(projectCwd))))
            if (taken) continue
            yield* git.addWorktree({ repoCwd: projectCwd, path: worktreePath, branch }).pipe(
              Effect.mapError(failed(projectCwd)),
            )
            const stored = yield* store.append({ _tag: "WorktreeCreated", projectCwd, path: worktreePath, branch })
            return { path: worktreePath, branch, seq: stored.seq }
          }
          return yield* new WorktreeCreationFailed({ projectCwd, message: "Could not find an unused branch name" })
        }, Semaphore.withPermits(lock, 1))

        const removeWorktree = Effect.fn("WorktreeService.removeWorktree")(function*(rawPath: string) {
          const worktreePath = normalizeCwd(rawPath)
          const worktree = (yield* store.worktrees()).find((wt) => wt.path === worktreePath && !wt.removed)
          if (worktree === undefined) return yield* new WorktreeNotFound({ path: rawPath })
          const removalFailed = (cause: { readonly message: string }) =>
            new WorktreeRemovalFailed({ path: worktreePath, message: cause.message })

          // Agents and terminals must not keep running in a folder that is about to disappear.
          const threadIds = (yield* store.threadRecords())
            .filter((thread) => normalizeCwd(thread.cwd) === worktreePath)
            .map((thread) => thread.threadId)
          yield* Effect.forEach(threadIds, providers.stopIfActive, { discard: true })
          yield* terminals.closeByCwd(worktreePath)

          if (yield* fs.exists(worktreePath).pipe(Effect.orElseSucceed(() => true))) {
            yield* git.removeWorktree({ repoCwd: worktree.projectCwd, path: worktreePath }).pipe(
              Effect.mapError(removalFailed),
            )
          } else {
            // Already deleted by hand: only git's record of it is left.
            yield* git.pruneWorktrees(worktree.projectCwd).pipe(Effect.ignore)
          }

          const { deleteThreadsWithWorktree, deleteBranchWithWorktree } = yield* store.settings()
          const deletedThreadIds = deleteThreadsWithWorktree ? threadIds : []
          yield* Effect.forEach(deletedThreadIds, providers.deleteThread, { discard: true })
          const stored = yield* store.append({
            _tag: "WorktreeRemoved",
            projectCwd: worktree.projectCwd,
            path: worktreePath,
          })

          // After the folder is gone, so git no longer sees the branch as checked out there.
          if (!deleteBranchWithWorktree) return { deletedThreadIds, branchDeleted: false, seq: stored.seq }
          const branchResult = yield* git.deleteBranch(worktree.projectCwd, worktree.branch).pipe(Effect.result)
          return branchResult._tag === "Success"
            ? { deletedThreadIds, branchDeleted: true, seq: stored.seq }
            : { deletedThreadIds, branchDeleted: false, branchError: branchResult.failure.message, seq: stored.seq }
        }, Semaphore.withPermits(lock, 1))

        const updateSettings = Effect.fn("WorktreeService.updateSettings")(function*(input: SettingsPatch) {
          let worktreeRoot: string | null | undefined = undefined
          if (input.worktreeRoot !== undefined) {
            const raw = input.worktreeRoot?.trim() ?? ""
            worktreeRoot = null
            if (raw !== "") {
              const expanded = raw === "~"
                ? homedir()
                : raw.startsWith("~/")
                ? path.join(homedir(), raw.slice(2))
                : raw
              if (!path.isAbsolute(expanded)) {
                return yield* new InvalidSettings({ message: `Worktree folder must be an absolute path: ${raw}` })
              }
              worktreeRoot = normalizeCwd(path.normalize(expanded))
            }
          }

          type ValidatedAgentPatch = {
            permissionMode?: PermissionMode
            defaultModel?: string | null
            defaultEffort?: EffortLevel | null
            visibleModels?: ReadonlyArray<string> | null
          }
          let agentsPatch: {
            claude?: ValidatedAgentPatch
            antigravity?: ValidatedAgentPatch
          } | undefined = undefined

          if (input.agents !== undefined) {
            const nextAgents: {
              claude?: ValidatedAgentPatch
              antigravity?: ValidatedAgentPatch
            } = {}
            for (const provider of ProviderKinds) {
              const patch = input.agents[provider]
              if (patch === undefined) continue
              const nextPatch: ValidatedAgentPatch = {}
              if (patch.permissionMode !== undefined) {
                if (!ProviderPermissionModes[provider].includes(patch.permissionMode)) {
                  return yield* new InvalidSettings({
                    message: `Permission mode "${patch.permissionMode}" is not supported by ${provider}`,
                  })
                }
                nextPatch.permissionMode = patch.permissionMode
              }
              if (patch.defaultModel !== undefined) {
                if (patch.defaultModel === null) {
                  nextPatch.defaultModel = null
                } else {
                  const trimmed = patch.defaultModel.trim()
                  nextPatch.defaultModel = trimmed === "" ? null : trimmed
                }
              }
              if (patch.defaultEffort !== undefined) {
                if (patch.defaultEffort === null) {
                  nextPatch.defaultEffort = null
                } else {
                  if (!ProviderEffortLevels[provider].includes(patch.defaultEffort)) {
                    return yield* new InvalidSettings({
                      message: `Reasoning effort "${patch.defaultEffort}" is not supported by ${provider}`,
                    })
                  }
                  nextPatch.defaultEffort = patch.defaultEffort
                }
              }
              if (patch.visibleModels !== undefined) {
                if (patch.visibleModels === null) {
                  nextPatch.visibleModels = null
                } else {
                  const seen = new Set<string>()
                  const cleaned: Array<string> = []
                  for (const rawModel of patch.visibleModels) {
                    const trimmed = rawModel.trim()
                    if (trimmed !== "" && !seen.has(trimmed)) {
                      seen.add(trimmed)
                      cleaned.push(trimmed)
                    }
                  }
                  nextPatch.visibleModels = cleaned
                }
              }
              if (
                nextPatch.permissionMode !== undefined ||
                nextPatch.defaultModel !== undefined ||
                nextPatch.defaultEffort !== undefined ||
                nextPatch.visibleModels !== undefined
              ) {
                nextAgents[provider] = nextPatch
              }
            }
            if (nextAgents.claude !== undefined || nextAgents.antigravity !== undefined) {
              agentsPatch = nextAgents
            }
          }

          const stored = yield* store.append({
            _tag: "SettingsUpdated",
            ...(worktreeRoot !== undefined ? { worktreeRoot } : {}),
            ...(input.deleteThreadsWithWorktree !== undefined
              ? { deleteThreadsWithWorktree: input.deleteThreadsWithWorktree }
              : {}),
            ...(input.deleteBranchWithWorktree !== undefined
              ? { deleteBranchWithWorktree: input.deleteBranchWithWorktree }
              : {}),
            ...(agentsPatch !== undefined ? { agents: agentsPatch } : {}),
          })

          if (agentsPatch !== undefined) {
            for (const provider of ProviderKinds) {
              const mode = agentsPatch[provider]?.permissionMode
              if (mode !== undefined) {
                yield* providers.applyAgentPermissionMode(provider, mode)
              }
            }
          }

          return { settings: yield* store.settings(), seq: stored.seq }
        }, Semaphore.withPermits(lock, 1))

        return WorktreeService.of({ createWorktree, removeWorktree, updateSettings })
      }),
    )
}
