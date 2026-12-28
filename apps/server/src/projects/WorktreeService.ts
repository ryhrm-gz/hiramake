import { homedir } from "node:os";
import { Context, type Duration, Effect, Fiber, FileSystem, Layer, Path, Scope, Semaphore } from "effect";
import {
  type AgentSettingsPatch,
  type EffortLevel,
  hasInitialBranch,
  InvalidProjectPath,
  InvalidSettings,
  type ModelChoice,
  normalizeCwd,
  NotAGitRepository,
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
  WorktreeTeardownFailed,
} from "@hiramake/protocol";
import { EventStore } from "../store/EventStore";
import { Git, type GitError } from "../git/Git";
import { ProviderService } from "../providers/ProviderService";
import { TerminalService } from "../host/TerminalService";
import { listedProject } from "./ProjectService";
import { makeCommandRunner } from "./worktreeCommand";
import { WorktreeSetupService } from "./WorktreeSetupService";
import { randomWorktreeName } from "./worktreeName";

/** Picks the name a new worktree's folder and branch share. Tests provide their own names. */
export const WorktreeNameGenerator = Context.Reference<{
  readonly generate: Effect.Effect<string>;
}>("hiramake/server/WorktreeNameGenerator", {
  defaultValue: () => ({ generate: Effect.sync(randomWorktreeName) }),
});

/** How long a project's teardown command may take, after which it is stopped and has failed. */
export const WorktreeTeardownLimit = Context.Reference<Duration.Input>("hiramake/server/WorktreeTeardownLimit", {
  defaultValue: () => "5 minutes",
});

/** Marks a folder under the worktree root as belonging to one project, so same-named projects get separate folders. */
export const projectMarkerFile = ".hiramake-project";

const toProjectDirName = (name: string): string => {
  const cleaned = name.replace(/[^A-Za-z0-9._-]+/g, "-").replace(/^[-.]+|-+$/g, "");
  return cleaned === "" ? "project" : cleaned;
};

const maxNameAttempts = 10;

const unsupportedEffort = (provider: ProviderKind, effort: EffortLevel) =>
  new InvalidSettings({ message: `推論レベル「${effort}」は ${provider} ではサポートされていません` });

const checkModelChoice = ({ provider, model, effort }: ModelChoice) =>
  effort !== null && !ProviderEffortLevels[provider].includes(effort)
    ? Effect.fail(unsupportedEffort(provider, effort))
    : Effect.succeed({ provider, model: model?.trim() || null, effort });

/**
 * Creates git worktrees for projects, laid out as `<worktreeRoot>/<project>/<worktree>`,
 * and checks and saves the app's settings.
 */
export class WorktreeService extends Context.Service<
  WorktreeService,
  {
    /**
     * On a new branch named `branch`, which stays its name, or one that is named after the first prompt. It starts from
     * what is checked out in the project's own folder, or in `from`, a folder or worktree of the project.
     */
    createWorktree(
      projectCwd: string,
      options?: { readonly branch?: string | undefined; readonly from?: string | undefined },
    ): Effect.Effect<
      { path: string; branch: string; seq: number },
      ProjectNotFound | InvalidProjectPath | NotAGitRepository | WorktreeCreationFailed
    >;
    /**
     * Stops the worktree's threads, runs the project's teardown command in it, unless told not to, and removes its folder,
     * uncommitted changes included. The worktree stays if the teardown fails.
     * Per the settings, also deletes its threads and force-deletes its local branch;
     * a branch that can't be deleted is reported, not a failure.
     */
    removeWorktree(
      path: string,
      options?: { readonly skipTeardown?: boolean },
    ): Effect.Effect<WorktreeRemoval, WorktreeNotFound | WorktreeTeardownFailed | WorktreeRemovalFailed>;
    /** Removes, after its teardown, a worktree without threads, uncommitted changes or commits of its own, and refuses any other. */
    discardWorktree(
      path: string,
    ): Effect.Effect<
      WorktreeRemoval,
      WorktreeNotFound | WorktreeInUse | WorktreeTeardownFailed | WorktreeRemovalFailed
    >;
    /**
     * Names the branch of a worktree that still has its initial one, with a number after `name` if it is
     * taken. A branch the user or an agent renamed meanwhile keeps that name.
     */
    nameBranch(path: string, name: string): Effect.Effect<void, GitError>;
    updateSettings(input: SettingsPatch): Effect.Effect<{ settings: Settings }, InvalidSettings>;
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
        const runCommand = yield* makeCommandRunner;
        const teardownLimit = yield* WorktreeTeardownLimit;
        const scope = yield* Scope.Scope;
        const lock = yield* Semaphore.make(1);
        /** The worktrees that are being removed, by their ids. */
        const removing = new Set<string>();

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
            if ((yield* fs.exists(marker)) && (yield* fs.readFileString(marker)) === `${projectCwd}\n`) {
              return dir;
            }
          }
        });

        const createWorktree = Effect.fn("WorktreeService.createWorktree")(
          function* (
            rawCwd: string,
            { branch: wanted, from }: Parameters<WorktreeService["Service"]["createWorktree"]>[1] = {},
          ) {
            const workspace = yield* store.workspace;
            const { projectId, cwd: projectCwd } = yield* listedProject(workspace, rawCwd);
            if (!(yield* git.isRepository(projectCwd))) return yield* new NotAGitRepository({ cwd: projectCwd });

            const root = workspace.settings.worktreeRoot ?? options.defaultRoot;
            const dir = yield* projectDir(root, projectCwd).pipe(Effect.mapError(failed(projectCwd)));

            const baseBranch = yield* git.currentBranch(from ?? projectCwd);
            const startPoint =
              from === undefined ? undefined : yield* git.head(from).pipe(Effect.mapError(failed(projectCwd)));
            for (let attempt = 0; attempt < maxNameAttempts; attempt++) {
              // The folder never has the name that was asked for, as `hasInitialBranch` goes by that.
              const name = yield* names.generate;
              const branch = wanted ?? name;
              const worktreePath = path.join(dir, name);
              const taken =
                (yield* git.branchExists(projectCwd, name).pipe(Effect.mapError(failed(projectCwd)))) ||
                (yield* fs.exists(worktreePath).pipe(Effect.mapError(failed(projectCwd))));
              if (taken) continue;
              yield* git
                .addWorktree({ repoCwd: projectCwd, path: worktreePath, branch, baseBranch, startPoint })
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

        /** Agents, terminals and any running setup must not keep touching a folder that is about to disappear. */
        const stopAllIn = Effect.fnUntraced(function* (worktree: WorktreeState) {
          yield* setup.cancel(worktree.worktreeId);
          yield* Effect.forEach(yield* threadIdsIn(worktree), providers.stopIfActive, { discard: true });
          yield* terminals.closeByCwd(worktree.path);
        });

        const tearDown = Effect.fnUntraced(function* (
          worktree: WorktreeState,
        ): Effect.fn.Return<void, WorktreeTeardownFailed> {
          const { cwd, commands } = (yield* store.workspace).projects.get(worktree.projectId)!;
          if (commands.teardown === "") return;
          // Already deleted by hand: there is nowhere to run it.
          if (!(yield* fs.exists(worktree.path).pipe(Effect.orElseSucceed(() => true)))) return;
          yield* stopAllIn(worktree);
          const { output, error } = yield* runCommand(
            { ...worktree, projectCwd: cwd },
            commands.teardown,
            teardownLimit,
          );
          if (error === null) return;
          yield* setup.reportCancelled(worktree.worktreeId);
          return yield* new WorktreeTeardownFailed({ path: worktree.path, message: error, output });
        });

        /**
         * Does what removes a worktree, unless that is being done. It goes on when the one who asked has gone away, so that
         * no teardown is cut off halfway.
         */
        const removal = <E>(worktree: WorktreeState, run: Effect.Effect<WorktreeRemoval, E>) =>
          Effect.suspend((): Effect.Effect<WorktreeRemoval, E | WorktreeRemovalFailed> => {
            const { worktreeId, path: worktreePath } = worktree;
            if (removing.has(worktreeId)) {
              return Effect.fail(
                new WorktreeRemovalFailed({ path: worktreePath, message: "すでに削除を始めています" }),
              );
            }
            removing.add(worktreeId);
            return run.pipe(
              Effect.ensuring(Effect.sync(() => removing.delete(worktreeId))),
              Effect.forkIn(scope, { startImmediately: true }),
              Effect.flatMap(Fiber.join),
            );
          });

        const remove = Effect.fnUntraced(function* (
          worktree: WorktreeState,
        ): Effect.fn.Return<WorktreeRemoval, WorktreeRemovalFailed> {
          const { worktreeId, path: worktreePath } = worktree;
          const repoCwd = yield* repoOf(worktree);
          const removalFailed = (cause: { readonly message: string }) =>
            new WorktreeRemovalFailed({ path: worktreePath, message: cause.message });

          yield* stopAllIn(worktree);

          if (yield* fs.exists(worktreePath).pipe(Effect.orElseSucceed(() => true))) {
            yield* git.removeWorktree({ repoCwd, path: worktreePath }).pipe(
              // The worktree stays, and with it the setup that was cancelled for this.
              Effect.tapError(() => setup.reportCancelled(worktreeId)),
              Effect.mapError(removalFailed),
            );
          } else {
            // Already deleted by hand: only git's record of it is left.
            yield* git.pruneWorktrees(repoCwd).pipe(Effect.ignore);
          }

          const { deleteThreadsWithWorktree, deleteBranchWithWorktree } = (yield* store.workspace).settings;
          if (deleteThreadsWithWorktree) {
            yield* Effect.forEach(yield* threadIdsIn(worktree), providers.deleteThread, { discard: true });
          }
          yield* store.append({ _tag: "WorktreeRemoved", worktreeId });

          // After the folder is gone, so git no longer sees the branch as checked out there.
          if (!deleteBranchWithWorktree) return {};
          return yield* git
            .deleteBranch(repoCwd, worktree.branch)
            .pipe(Effect.match({ onSuccess: () => ({}), onFailure: ({ message }) => ({ branchError: message }) }));
        });

        const removeWorktree = Effect.fn("WorktreeService.removeWorktree")(function* (
          rawPath: string,
          { skipTeardown = false }: { readonly skipTeardown?: boolean } = {},
        ) {
          const worktree = yield* findWorktree(rawPath);
          return yield* removal(
            worktree,
            Effect.gen(function* () {
              // Not under the lock: it can take minutes.
              if (!skipTeardown) yield* tearDown(worktree);
              // Its branch may have another name by now.
              return yield* findWorktree(rawPath).pipe(Effect.flatMap(remove), Semaphore.withPermit(lock));
            }),
          );
        });

        const refuseWithThreads = Effect.fnUntraced(function* (worktree: WorktreeState) {
          if ((yield* threadIdsIn(worktree)).length > 0) {
            return yield* new WorktreeInUse({ path: worktree.path, use: "threads" });
          }
        });

        const refuseInUse = Effect.fnUntraced(function* (worktree: WorktreeState) {
          yield* refuseWithThreads(worktree);
          // What git can't tell counts as changes, so nothing is lost without a word.
          const changed = yield* Effect.all([
            git.status(worktree.path, { maxFiles: 1 }).pipe(Effect.map((status) => status.totalFiles > 0)),
            git.hasOwnCommits(worktree.path, worktree.branch),
          ]).pipe(
            Effect.map((found) => found.includes(true)),
            Effect.orElseSucceed(() => true),
          );
          if (changed) return yield* new WorktreeInUse({ path: worktree.path, use: "changes" });
        });

        const discardWorktree = Effect.fn("WorktreeService.discardWorktree")(function* (rawPath: string) {
          const found = yield* findWorktree(rawPath);
          return yield* removal(
            found,
            Effect.gen(function* () {
              yield* refuseInUse(found);
              yield* tearDown(found);
              return yield* Effect.gen(function* () {
                const worktree = yield* findWorktree(rawPath);
                // Not what has changed, which can be the teardown's own doing.
                yield* refuseWithThreads(worktree);
                return yield* remove(worktree);
              }).pipe(Semaphore.withPermit(lock));
            }),
          );
        });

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

            // Where there is a branch `docs`, `docs/readme` can't be one.
            const parts = name.split("/");
            let base = name;
            for (let i = 1; i < parts.length; i++) {
              const group = parts.slice(0, i).join("/");
              if (!(yield* git.branchExists(projectCwd, group))) continue;
              base = `${group}-${parts.slice(i).join("-")}`;
              break;
            }
            let branch = base;
            for (let i = 2; yield* git.branchNameTaken(projectCwd, branch); i++) branch = `${base}-${i}`;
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
                    message: "絶対パスか ~/ で始まるパスを入力してください。",
                  });
                }
                worktreeRoot = normalizeCwd(path.normalize(expanded));
              }
            }

            // The slash at its end can be left out.
            const branchPrefix = input.branchPrefix?.trim().replace(/[^/]$/, "$&/");
            // With a letter for the name that follows.
            const isUsable =
              !branchPrefix || (yield* git.isBranchName(`${branchPrefix}x`).pipe(Effect.orElseSucceed(() => false)));
            if (!isUsable) {
              return yield* new InvalidSettings({
                message: `「${branchPrefix}」はブランチ名の先頭に使えません。空白や ~ ^ : ? * [ \\ などの文字は使えません。`,
              });
            }

            const branchNaming = input.branchNaming && (yield* checkModelChoice(input.branchNaming));
            const threadNaming = input.threadNaming && (yield* checkModelChoice(input.threadNaming));

            const agents: { -readonly [K in ProviderKind]?: AgentSettingsPatch } = {};
            for (const provider of ProviderKinds) {
              const patch = input.agents?.[provider];
              if (patch === undefined) continue;
              const { permissionMode, defaultModel, defaultEffort, visibleModels } = patch;
              if (permissionMode !== undefined && !ProviderPermissionModes[provider].includes(permissionMode)) {
                return yield* new InvalidSettings({
                  message: `権限モード「${permissionMode}」は ${provider} ではサポートされていません`,
                });
              }
              if (defaultEffort != null && !ProviderEffortLevels[provider].includes(defaultEffort)) {
                return yield* unsupportedEffort(provider, defaultEffort);
              }
              agents[provider] = {
                ...patch,
                defaultModel: defaultModel === undefined ? undefined : defaultModel?.trim() || null,
                visibleModels: visibleModels && [
                  ...new Set(visibleModels.map((model) => model.trim()).filter((model) => model !== "")),
                ],
              };
            }

            yield* store.append({
              _tag: "SettingsUpdated",
              ...input,
              worktreeRoot,
              branchPrefix,
              branchNaming,
              threadNaming,
              agents: input.agents && agents,
            });

            for (const provider of ProviderKinds) {
              const mode = agents[provider]?.permissionMode;
              if (mode !== undefined) yield* providers.applyAgentPermissionMode(provider, mode);
            }

            return { settings: (yield* store.workspace).settings };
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
