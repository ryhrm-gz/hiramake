import { homedir } from "node:os";
import { Context, Effect, FileSystem, Layer, Path, Semaphore } from "effect";
import {
  type EffortLevel,
  type GitAction,
  GitActions,
  hasInitialBranch,
  InvalidProjectPath,
  InvalidSettings,
  type ModelChoice,
  normalizeCwd,
  NotAGitRepository,
  type PermissionMode,
  placeAt,
  ProjectNotFound,
  ProviderEffortLevels,
  type ProviderKind,
  ProviderKinds,
  ProviderPermissionModes,
  type Settings,
  type SettingsPatch,
  WorktreeCreationFailed,
  WorktreeInUse,
  WorktreeNotFound,
  type WorktreeRemoval,
  WorktreeRemovalFailed,
  worktreeAt,
  type WorktreeState,
} from "@hiramake/protocol";
import { EventStore } from "../store/EventStore";
import { Git, type GitError } from "../git/Git";
import { ProviderService } from "../providers/ProviderService";
import { TerminalService } from "../host/TerminalService";
import { WorktreeSetupService } from "./WorktreeSetupService";
import { randomWorktreeName } from "./worktreeName";

/** Picks the name a new worktree's folder and branch share. Tests provide their own names. */
export const WorktreeNameGenerator = Context.Reference<{
  readonly generate: Effect.Effect<string>;
}>("hiramake/server/WorktreeNameGenerator", {
  defaultValue: () => ({ generate: Effect.sync(randomWorktreeName) }),
});

/** Marks a folder under the worktree root as belonging to one project, so same-named projects get separate folders. */
export const projectMarkerFile = ".hiramake-project";

const toProjectDirName = (name: string): string => {
  const cleaned = name.replace(/[^A-Za-z0-9._-]+/g, "-").replace(/^[-.]+|-+$/g, "");
  return cleaned === "" ? "project" : cleaned;
};

const maxNameAttempts = 10;

const unsupportedEffort = (provider: ProviderKind, effort: EffortLevel) =>
  new InvalidSettings({ message: `Effort「${effort}」は ${provider} ではサポートされていません` });

const checkModelChoice = ({ provider, model, effort }: ModelChoice) =>
  effort !== null && !ProviderEffortLevels[provider].includes(effort)
    ? Effect.fail(unsupportedEffort(provider, effort))
    : Effect.succeed({ provider, model: model?.trim() || null, effort });

/**
 * Creates git worktrees for projects, laid out as `<worktreeRoot>/<project>/<worktree>`,
 * and owns the setting that chooses `worktreeRoot`.
 */
export class WorktreeService extends Context.Service<
  WorktreeService,
  {
    createWorktree(
      projectCwd: string,
    ): Effect.Effect<
      { path: string; branch: string; seq: number },
      ProjectNotFound | InvalidProjectPath | NotAGitRepository | WorktreeCreationFailed
    >;
    /**
     * Stops the worktree's threads and removes its folder, uncommitted changes included.
     * Per the settings, also deletes its threads and force-deletes its local branch;
     * a branch that can't be deleted is reported, not a failure.
     */
    removeWorktree(path: string): Effect.Effect<WorktreeRemoval, WorktreeNotFound | WorktreeRemovalFailed>;
    /** Removes a worktree without threads, uncommitted changes or commits of its own, and refuses any other. */
    discardWorktree(
      path: string,
    ): Effect.Effect<WorktreeRemoval, WorktreeNotFound | WorktreeInUse | WorktreeRemovalFailed>;
    /**
     * Names the branch of a worktree that still has its initial one, with a number after `name` if it is
     * taken. A branch the user or an agent renamed meanwhile keeps that name.
     */
    nameBranch(path: string, name: string): Effect.Effect<void, GitError>;
    updateSettings(input: SettingsPatch): Effect.Effect<{ settings: Settings; seq: number }, InvalidSettings>;
  }
>()("hiramake/server/WorktreeService") {
  static readonly layer = (options: { readonly defaultRoot: string }) =>
    Layer.effect(
      WorktreeService,
      Effect.gen(function* () {
        const store = yield* EventStore;
        const git = yield* Git;
        const providers = yield* ProviderService;
        const terminals = yield* TerminalService;
        const setup = yield* WorktreeSetupService;
        const fs = yield* FileSystem.FileSystem;
        const path = yield* Path.Path;
        const names = yield* WorktreeNameGenerator;
        const lock = yield* Semaphore.make(1);

        const failed = (projectCwd: string) => (cause: { readonly message: string }) =>
          new WorktreeCreationFailed({ projectCwd, message: cause.message });

        // Reuse the folder whose marker names this project; otherwise take the first free `<name>`, `<name>-2`, …
        const projectDir = Effect.fnUntraced(function* (root: string, projectCwd: string) {
          const base = toProjectDirName(path.basename(projectCwd));
          for (let i = 1; ; i++) {
            const dir = path.join(root, i === 1 ? base : `${base}-${i}`);
            const marker = path.join(dir, projectMarkerFile);
            if (!(yield* fs.exists(dir))) {
              yield* fs.makeDirectory(dir, { recursive: true });
              yield* fs.writeFileString(marker, `${projectCwd}\n`);
              return dir;
            }
            if ((yield* fs.exists(marker)) && (yield* fs.readFileString(marker)).trim() === projectCwd) {
              return dir;
            }
          }
        });

        const createWorktree = Effect.fn("WorktreeService.createWorktree")(
          function* (rawCwd: string) {
            const projectCwd = normalizeCwd(rawCwd);
            if (projectCwd === "") return yield* new InvalidProjectPath({ cwd: rawCwd });
            const place = placeAt(yield* store.workspace, projectCwd);
            if (place?.worktree !== null) {
              return yield* new ProjectNotFound({ cwd: projectCwd });
            }
            const { projectId } = place.project;
            const isRepository = yield* fs
              .exists(path.join(projectCwd, ".git"))
              .pipe(Effect.orElseSucceed(() => false));
            if (!isRepository) return yield* new NotAGitRepository({ cwd: projectCwd });

            const root = (yield* store.workspace).settings.worktreeRoot ?? options.defaultRoot;
            const dir = yield* projectDir(root, projectCwd).pipe(Effect.mapError(failed(projectCwd)));

            const baseBranch = yield* git.currentBranch(projectCwd);
            for (let attempt = 0; attempt < maxNameAttempts; attempt++) {
              const branch = yield* names.generate;
              const worktreePath = path.join(dir, branch);
              const taken =
                (yield* git.branchExists(projectCwd, branch).pipe(Effect.mapError(failed(projectCwd)))) ||
                (yield* fs.exists(worktreePath).pipe(Effect.mapError(failed(projectCwd))));
              if (taken) continue;
              yield* git
                .addWorktree({ repoCwd: projectCwd, path: worktreePath, branch, baseBranch })
                .pipe(Effect.mapError(failed(projectCwd)));
              const seq = yield* store.append({
                _tag: "WorktreeCreated",
                worktreeId: crypto.randomUUID(),
                projectId,
                path: normalizeCwd(worktreePath),
                branch,
              });
              yield* setup.run(worktreePath).pipe(Effect.ignore);
              return { path: worktreePath, branch, seq };
            }
            return yield* new WorktreeCreationFailed({
              projectCwd,
              message: "未使用の Worktree 名を生成できませんでした",
            });
          },
          Semaphore.withPermits(lock, 1),
        );

        const findWorktree = Effect.fnUntraced(function* (rawPath: string) {
          return worktreeAt(yield* store.workspace, rawPath) ?? (yield* new WorktreeNotFound({ path: rawPath }));
        });

        /** The repository it was created from. */
        const repoOf = ({ projectId }: WorktreeState) =>
          Effect.map(store.workspace, ({ projects }) => projects.get(projectId)!.cwd);

        const threadIdsIn = ({ worktreeId }: WorktreeState) =>
          Effect.map(store.workspace, ({ threads }) =>
            [...threads.values()].filter((thread) => thread.worktreeId === worktreeId).map((thread) => thread.threadId),
          );

        const remove = Effect.fnUntraced(function* (
          worktree: WorktreeState,
        ): Effect.fn.Return<WorktreeRemoval, WorktreeRemovalFailed> {
          const { worktreeId, path: worktreePath } = worktree;
          const repoCwd = yield* repoOf(worktree);
          const removalFailed = (cause: { readonly message: string }) =>
            new WorktreeRemovalFailed({ path: worktreePath, message: cause.message });

          // Agents, terminals and any running setup must not keep touching a folder that is about to disappear.
          yield* setup.cancel(worktreeId);
          const threadIds = yield* threadIdsIn(worktree);
          yield* Effect.forEach(threadIds, providers.stopIfActive, { discard: true });
          yield* terminals.closeByCwd(worktreePath);

          if (yield* fs.exists(worktreePath).pipe(Effect.orElseSucceed(() => true))) {
            yield* git.removeWorktree({ repoCwd, path: worktreePath }).pipe(Effect.mapError(removalFailed));
          } else {
            // Already deleted by hand: only git's record of it is left.
            yield* git.pruneWorktrees(repoCwd).pipe(Effect.ignore);
          }

          const { deleteThreadsWithWorktree, deleteBranchWithWorktree } = (yield* store.workspace).settings;
          const deletedThreadIds = deleteThreadsWithWorktree ? threadIds : [];
          yield* Effect.forEach(deletedThreadIds, providers.deleteThread, { discard: true });
          const seq = yield* store.append({ _tag: "WorktreeRemoved", worktreeId });

          // After the folder is gone, so git no longer sees the branch as checked out there.
          if (!deleteBranchWithWorktree) return { deletedThreadIds, branchDeleted: false, seq };
          const branchResult = yield* git.deleteBranch(repoCwd, worktree.branch).pipe(Effect.result);
          return branchResult._tag === "Success"
            ? { deletedThreadIds, branchDeleted: true, seq }
            : { deletedThreadIds, branchDeleted: false, branchError: branchResult.failure.message, seq };
        });

        const removeWorktree = Effect.fn("WorktreeService.removeWorktree")(
          function* (rawPath: string) {
            return yield* remove(yield* findWorktree(rawPath));
          },
          Semaphore.withPermits(lock, 1),
        );

        const discardWorktree = Effect.fn("WorktreeService.discardWorktree")(
          function* (rawPath: string) {
            const worktree = yield* findWorktree(rawPath);
            if ((yield* threadIdsIn(worktree)).length > 0) {
              return yield* new WorktreeInUse({ path: worktree.path, use: "threads" });
            }
            // What git can't tell counts as changes, so nothing is lost without a word.
            const changed = yield* Effect.all([
              git.status(worktree.path, { maxFiles: 1 }).pipe(Effect.map((status) => status.totalFiles > 0)),
              git.hasOwnCommits(worktree.path, worktree.branch),
            ]).pipe(
              Effect.map((found) => found.includes(true)),
              Effect.orElseSucceed(() => true),
            );
            if (changed) return yield* new WorktreeInUse({ path: worktree.path, use: "changes" });
            return yield* remove(worktree);
          },
          Semaphore.withPermits(lock, 1),
        );

        const nameBranch = Effect.fn("WorktreeService.nameBranch")(
          function* (rawPath: string, name: string) {
            const worktree = yield* findWorktree(rawPath).pipe(Effect.orElseSucceed(() => undefined));
            if (worktree === undefined || !hasInitialBranch(worktree)) return;
            const { worktreeId, branch: initial } = worktree;
            const projectCwd = yield* repoOf(worktree);
            const renamed = (branch: string) => store.append({ _tag: "WorktreeBranchRenamed", worktreeId, branch });

            const current = yield* git.currentBranch(worktree.path);
            if (current !== initial) {
              // Renamed by hand, unless the worktree only switched to another branch, which isn't its own.
              if (current !== undefined && !(yield* git.branchExists(projectCwd, initial))) yield* renamed(current);
              return;
            }

            // Git can't have both `docs` and `docs/readme`.
            const [group = ""] = name.split("/");
            const base =
              name.includes("/") && (yield* git.branchExists(projectCwd, group)) ? name.replaceAll("/", "-") : name;
            let branch = base;
            for (let i = 2; yield* git.branchExists(projectCwd, branch); i++) branch = `${base}-${i}`;
            yield* git.renameBranch(projectCwd, initial, branch);
            yield* renamed(branch);
          },
          Semaphore.withPermits(lock, 1),
        );

        const updateSettings = Effect.fn("WorktreeService.updateSettings")(
          function* (input: SettingsPatch) {
            let worktreeRoot: string | null | undefined = undefined;
            if (input.worktreeRoot !== undefined) {
              const raw = input.worktreeRoot?.trim() ?? "";
              worktreeRoot = null;
              if (raw !== "") {
                const expanded =
                  raw === "~" ? homedir() : raw.startsWith("~/") ? path.join(homedir(), raw.slice(2)) : raw;
                if (!path.isAbsolute(expanded)) {
                  return yield* new InvalidSettings({
                    message: `Worktree フォルダは絶対パスで指定してください: ${raw}`,
                  });
                }
                worktreeRoot = normalizeCwd(path.normalize(expanded));
              }
            }

            const branchNaming = input.branchNaming && (yield* checkModelChoice(input.branchNaming));
            const gitActions: Partial<Record<GitAction, ModelChoice>> = {};
            for (const action of GitActions) {
              const choice = input.gitActions?.[action];
              if (choice !== undefined) gitActions[action] = yield* checkModelChoice(choice);
            }

            type ValidatedAgentPatch = {
              permissionMode?: PermissionMode;
              defaultModel?: string | null;
              defaultEffort?: EffortLevel | null;
              visibleModels?: ReadonlyArray<string> | null;
            };
            let agentsPatch:
              | {
                  claude?: ValidatedAgentPatch;
                  antigravity?: ValidatedAgentPatch;
                }
              | undefined = undefined;

            if (input.agents !== undefined) {
              const nextAgents: {
                claude?: ValidatedAgentPatch;
                antigravity?: ValidatedAgentPatch;
              } = {};
              for (const provider of ProviderKinds) {
                const patch = input.agents[provider];
                if (patch === undefined) continue;
                const nextPatch: ValidatedAgentPatch = {};
                if (patch.permissionMode !== undefined) {
                  if (!ProviderPermissionModes[provider].includes(patch.permissionMode)) {
                    return yield* new InvalidSettings({
                      message: `権限モード「${patch.permissionMode}」は ${provider} ではサポートされていません`,
                    });
                  }
                  nextPatch.permissionMode = patch.permissionMode;
                }
                if (patch.defaultModel !== undefined) {
                  if (patch.defaultModel === null) {
                    nextPatch.defaultModel = null;
                  } else {
                    const trimmed = patch.defaultModel.trim();
                    nextPatch.defaultModel = trimmed === "" ? null : trimmed;
                  }
                }
                if (patch.defaultEffort !== undefined) {
                  if (patch.defaultEffort === null) {
                    nextPatch.defaultEffort = null;
                  } else {
                    if (!ProviderEffortLevels[provider].includes(patch.defaultEffort)) {
                      return yield* unsupportedEffort(provider, patch.defaultEffort);
                    }
                    nextPatch.defaultEffort = patch.defaultEffort;
                  }
                }
                if (patch.visibleModels !== undefined) {
                  if (patch.visibleModels === null) {
                    nextPatch.visibleModels = null;
                  } else {
                    const seen = new Set<string>();
                    const cleaned: Array<string> = [];
                    for (const rawModel of patch.visibleModels) {
                      const trimmed = rawModel.trim();
                      if (trimmed !== "" && !seen.has(trimmed)) {
                        seen.add(trimmed);
                        cleaned.push(trimmed);
                      }
                    }
                    nextPatch.visibleModels = cleaned;
                  }
                }
                if (
                  nextPatch.permissionMode !== undefined ||
                  nextPatch.defaultModel !== undefined ||
                  nextPatch.defaultEffort !== undefined ||
                  nextPatch.visibleModels !== undefined
                ) {
                  nextAgents[provider] = nextPatch;
                }
              }
              if (nextAgents.claude !== undefined || nextAgents.antigravity !== undefined) {
                agentsPatch = nextAgents;
              }
            }

            const seq = yield* store.append({
              _tag: "SettingsUpdated",
              ...(worktreeRoot !== undefined ? { worktreeRoot } : {}),
              ...(input.deleteThreadsWithWorktree !== undefined
                ? { deleteThreadsWithWorktree: input.deleteThreadsWithWorktree }
                : {}),
              ...(input.deleteBranchWithWorktree !== undefined
                ? { deleteBranchWithWorktree: input.deleteBranchWithWorktree }
                : {}),
              ...(input.pullPrimaryBranch !== undefined ? { pullPrimaryBranch: input.pullPrimaryBranch } : {}),
              ...(branchNaming !== undefined ? { branchNaming } : {}),
              ...(input.gitActions !== undefined ? { gitActions } : {}),
              ...(agentsPatch !== undefined ? { agents: agentsPatch } : {}),
            });

            if (agentsPatch !== undefined) {
              for (const provider of ProviderKinds) {
                const mode = agentsPatch[provider]?.permissionMode;
                if (mode !== undefined) {
                  yield* providers.applyAgentPermissionMode(provider, mode);
                }
              }
            }

            return { settings: (yield* store.workspace).settings, seq };
          },
          Semaphore.withPermits(lock, 1),
        );

        return WorktreeService.of({
          createWorktree,
          removeWorktree,
          discardWorktree,
          nameBranch,
          updateSettings,
        });
      }),
    );
}
