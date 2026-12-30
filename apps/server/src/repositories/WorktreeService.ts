import { homedir } from "node:os";
import { Context, type Duration, Effect, Fiber, FileSystem, Layer, Path, Scope, Semaphore } from "effect";
import { serverMessages } from "../host/ServerLanguage";
import {
  type AgentSettingsPatch,
  type EffortLevel,
  hasInitialBranch,
  InvalidRepositoryPath,
  InvalidSettings,
  isAtWork,
  mergedByPullRequest,
  type ModelChoice,
  normalizeCwd,
  NotAGitRepository,
  RepositoryNotFound,
  ProviderEffortLevels,
  type ProviderKind,
  ProviderKinds,
  type Settings,
  type SettingsPatch,
  type ThreadState,
  WorktreeCreationFailed,
  WorktreeInUse,
  WorktreeNotFound,
  type WorktreeRemoval,
  WorktreeRemovalFailed,
  worktreeAt,
  type WorktreeState,
  WorktreeTeardownFailed,
  type WorktreeUse,
} from "@hiramake/protocol";
import { EventStore } from "../store/EventStore";
import { Git, type GitError } from "../git/Git";
import { GitService } from "../git/GitService";
import { PullRequestService } from "../git/PullRequestService";
import { ProviderService } from "../providers/ProviderService";
import { TerminalService } from "../host/TerminalService";
import { listedRepository } from "./RepositoryService";
import { makeCommandRunner } from "./worktreeCommand";
import { WorktreeSetupService } from "./WorktreeSetupService";
import { randomWorktreeName } from "./worktreeName";

/** Picks the name a new worktree's folder and branch share. Tests provide their own names. */
export const WorktreeNameGenerator = Context.Reference<{
  readonly generate: Effect.Effect<string>;
}>("hiramake/server/WorktreeNameGenerator", {
  defaultValue: () => ({ generate: Effect.sync(randomWorktreeName) }),
});

/** How long a repository's teardown command may take, after which it is stopped and has failed. */
export const WorktreeTeardownLimit = Context.Reference<Duration.Input>("hiramake/server/WorktreeTeardownLimit", {
  defaultValue: () => "5 minutes",
});

/** Marks a folder under the worktree root as belonging to one repository, so same-named repositories get separate folders. */
export const repositoryMarkerFile = ".hiramake-repo";

const toRepositoryDirName = (name: string): string => {
  const cleaned = name.replace(/[^A-Za-z0-9._-]+/g, "-").replace(/^[-.]+|-+$/g, "");
  return cleaned === "" ? "repository" : cleaned;
};

const maxNameAttempts = 10;

const unsupportedEffort = (provider: ProviderKind, effort: EffortLevel) =>
  new InvalidSettings({ message: serverMessages()("settings.unsupportedEffort", { effort, provider }) });

const checkModelChoice = ({ provider, model, effort }: ModelChoice) =>
  effort !== null && !ProviderEffortLevels[provider].includes(effort)
    ? Effect.fail(unsupportedEffort(provider, effort))
    : Effect.succeed({ provider, model: model?.trim() || null, effort });

/** It may still go on, or it holds what the user wrote and the agent has not got yet. */
const isUnfinished = (thread: ThreadState): boolean =>
  isAtWork(thread) || thread.queuedMessages.length > 0 || thread.usageStop?.reached != null;

/**
 * Creates git worktrees for repositories, laid out as `<worktreeRoot>/<repository>/<worktree>`,
 * and checks and saves the app's settings.
 */
export class WorktreeService extends Context.Service<
  WorktreeService,
  {
    /**
     * On a new branch named `branch`, which stays its name, or one that is named after the first prompt. It starts from
     * what is checked out in the repository's own folder, or in `from`, a folder or worktree of the repository. With
     * `newest` it starts from the newest state of the repository's main branch, as far as that can be told. Without a
     * `title` it gets that of the first thread in it.
     */
    createWorktree(
      repositoryCwd: string,
      options?: {
        readonly branch?: string | undefined;
        readonly title?: string | undefined;
        readonly from?: string | undefined;
        readonly newest?: boolean | undefined;
      },
    ): Effect.Effect<
      { path: string; branch: string; seq: number },
      RepositoryNotFound | InvalidRepositoryPath | NotAGitRepository | WorktreeCreationFailed
    >;
    /**
     * Stops the worktree's threads, runs the repository's teardown command in it, unless told not to, and removes its folder,
     * uncommitted changes included. The worktree stays if the teardown fails.
     * Per the settings, also deletes its threads and force-deletes its local branch;
     * a branch that can't be deleted is reported, not a failure.
     */
    removeWorktree(
      path: string,
      options?: { readonly skipTeardown?: boolean },
    ): Effect.Effect<WorktreeRemoval, WorktreeNotFound | WorktreeTeardownFailed | WorktreeRemovalFailed>;
    /**
     * Removes, after its teardown, a worktree without threads, uncommitted changes or commits of its own, and refuses any
     * other. With `merged` it also removes one whose work is all merged, for which GitHub is asked anew, unless a thread
     * in it is not finished. What becomes of its threads and its branch is up to the settings, as with `removeWorktree`.
     */
    discardWorktree(
      path: string,
      options?: { readonly merged?: boolean },
    ): Effect.Effect<
      WorktreeRemoval,
      WorktreeNotFound | WorktreeInUse | WorktreeTeardownFailed | WorktreeRemovalFailed
    >;
    /**
     * Whether something was committed in the worktree and all of that is merged, with nothing uncommitted, as far as is
     * known: GitHub is only asked if it never was. False where that can't be told.
     */
    isMerged(path: string): Effect.Effect<boolean>;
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
        const gitService = yield* GitService;
        const pullRequests = yield* PullRequestService;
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

        const failed = (repositoryCwd: string) => (cause: { readonly message: string }) =>
          new WorktreeCreationFailed({ repositoryCwd, message: cause.message });

        // Reuse the folder whose marker names this repository; otherwise take the first free `<name>`, `<name>-2`, …
        const repositoryDir = Effect.fnUntraced(function* (root: string, repositoryCwd: string) {
          const base = toRepositoryDirName(path.basename(repositoryCwd));
          for (let i = 1; ; i++) {
            const dir = path.join(root, i === 1 ? base : `${base}-${i}`);
            const marker = path.join(dir, repositoryMarkerFile);
            if (!(yield* fs.exists(dir))) {
              yield* fs.makeDirectory(dir, { recursive: true });
              yield* fs.writeFileString(marker, `${repositoryCwd}\n`);
              return dir;
            }
            if ((yield* fs.exists(marker)) && (yield* fs.readFileString(marker)) === `${repositoryCwd}\n`) {
              return dir;
            }
          }
        });

        const createWorktree = Effect.fn("WorktreeService.createWorktree")(function* (
          rawCwd: string,
          { newest = false, ...options }: Parameters<WorktreeService["Service"]["createWorktree"]>[1] = {},
        ) {
          const { cwd } = yield* listedRepository(yield* store.workspace, rawCwd);
          if (!(yield* git.isRepository(cwd))) return yield* new NotAGitRepository({ cwd });
          // Not under the lock: a remote that never answers takes minutes.
          const main = newest ? yield* git.newestMain(cwd).pipe(Effect.mapError(failed(cwd))) : undefined;
          return yield* createFrom(cwd, options, main);
        });

        const createFrom = Effect.fnUntraced(
          function* (
            rawCwd: string,
            {
              branch: wanted,
              title,
              from,
            }: Omit<NonNullable<Parameters<WorktreeService["Service"]["createWorktree"]>[1]>, "newest">,
            main: { readonly branch: string; readonly commit: string } | undefined,
          ) {
            const workspace = yield* store.workspace;
            const { repositoryId, cwd: repositoryCwd } = yield* listedRepository(workspace, rawCwd);

            const root = workspace.settings.worktreeRoot ?? options.defaultRoot;
            const dir = yield* repositoryDir(root, repositoryCwd).pipe(Effect.mapError(failed(repositoryCwd)));

            const baseBranch = main?.branch ?? (yield* git.currentBranch(from ?? repositoryCwd));
            const startPoint =
              main?.commit ??
              (from === undefined ? undefined : yield* git.head(from).pipe(Effect.mapError(failed(repositoryCwd))));
            for (let attempt = 0; attempt < maxNameAttempts; attempt++) {
              // The folder never has the name that was asked for, as `hasInitialBranch` goes by that.
              const name = yield* names.generate;
              const branch = wanted ?? name;
              const worktreePath = path.join(dir, name);
              const taken =
                (yield* git.branchExists(repositoryCwd, name).pipe(Effect.mapError(failed(repositoryCwd)))) ||
                (yield* fs.exists(worktreePath).pipe(Effect.mapError(failed(repositoryCwd))));
              if (taken) continue;
              yield* git
                .addWorktree({ repoCwd: repositoryCwd, path: worktreePath, branch, baseBranch, startPoint })
                .pipe(Effect.mapError(failed(repositoryCwd)));
              const seq = yield* store.append({
                _tag: "WorktreeCreated",
                worktreeId: crypto.randomUUID(),
                repositoryId,
                path: normalizeCwd(worktreePath),
                branch,
                title,
              });
              yield* setup.run(worktreePath).pipe(Effect.ignore);
              return { path: worktreePath, branch, seq };
            }
            return yield* new WorktreeCreationFailed({
              repositoryCwd,
              message: serverMessages()("worktree.noUnusedName"),
            });
          },
          Semaphore.withPermits(lock, 1),
        );

        const findWorktree = Effect.fnUntraced(function* (rawPath: string) {
          return worktreeAt(yield* store.workspace, rawPath) ?? (yield* new WorktreeNotFound({ path: rawPath }));
        });

        /** The repository it was created from. */
        const repoOf = ({ repositoryId }: WorktreeState) =>
          Effect.map(store.workspace, ({ repositories }) => repositories.get(repositoryId)!.cwd);

        const threadsIn = ({ worktreeId }: WorktreeState) =>
          Effect.map(store.workspace, ({ threads }) =>
            [...threads.values()].filter((thread) => thread.worktreeId === worktreeId),
          );

        const threadIdsIn = (worktree: WorktreeState) =>
          Effect.map(threadsIn(worktree), (threads) => threads.map(({ threadId }) => threadId));

        /** Agents, terminals and any running setup must not keep touching a folder that is about to disappear. */
        const stopAllIn = Effect.fnUntraced(function* (worktree: WorktreeState) {
          yield* setup.cancel(worktree.worktreeId);
          yield* Effect.forEach(yield* threadIdsIn(worktree), providers.stopIfActive, { discard: true });
          yield* terminals.closeByCwd(worktree.path);
        });

        const tearDown = Effect.fnUntraced(function* (
          worktree: WorktreeState,
        ): Effect.fn.Return<void, WorktreeTeardownFailed> {
          const { cwd, commands } = (yield* store.workspace).repositories.get(worktree.repositoryId)!;
          if (commands.teardown === "") return;
          // Already deleted by hand: there is nowhere to run it.
          if (!(yield* fs.exists(worktree.path).pipe(Effect.orElseSucceed(() => true)))) return;
          yield* stopAllIn(worktree);
          const { output, error } = yield* runCommand(
            { ...worktree, repositoryCwd: cwd },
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
                new WorktreeRemovalFailed({
                  path: worktreePath,
                  message: serverMessages()("worktree.alreadyRemoving"),
                }),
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

        /** Whether it has uncommitted changes, or commits that are nowhere else. */
        const hasChanges = ({ path: worktreePath, branch }: WorktreeState) =>
          Effect.all([
            git.status(worktreePath, { maxFiles: 1 }).pipe(Effect.map((status) => status.totalFiles > 0)),
            git.hasOwnCommits(worktreePath, branch),
          ]).pipe(
            Effect.map((found) => found.includes(true)),
            // What git can't tell counts as changes, so nothing is lost without a word.
            Effect.orElseSucceed(() => true),
          );

        /** `ask` gives the pull request, for work that was squashed: git alone can't tell that it was merged. */
        const isAllMerged = Effect.fnUntraced(
          function* ({ path: worktreePath, branch }: WorktreeState, ask: PullRequestService["Service"]["get"]) {
            const status = yield* gitService.getStatus(worktreePath);
            // With another branch checked out, nothing is known of the commits on its own.
            if (status.branch !== branch || status.totalFiles > 0) return false;
            if (status.baseBranch !== null && status.commitsAheadOfBase === 0) {
              return yield* git.hasCommitted(worktreePath);
            }
            return mergedByPullRequest(status, (yield* ask(worktreePath)).pullRequest);
          },
          Effect.orElseSucceed(() => false),
        );

        const isMerged = Effect.fn("WorktreeService.isMerged")(function* (rawPath: string) {
          const worktree = worktreeAt(yield* store.workspace, rawPath);
          return worktree !== undefined && (yield* isAllMerged(worktree, pullRequests.get));
        });

        const refuseWanted = Effect.fnUntraced(function* (worktree: WorktreeState, merged: boolean) {
          const inUse = (use: WorktreeUse) => new WorktreeInUse({ path: worktree.path, use });
          const threads = yield* threadsIn(worktree);
          if (merged && threads.some(isUnfinished)) return yield* inUse("atWork");
          if (!merged && threads.length > 0) return yield* inUse("threads");
          const changed = yield* hasChanges(worktree);
          if (!changed && threads.length === 0) return;
          // The user may have merged it on GitHub a moment ago.
          if (merged && (yield* isAllMerged(worktree, pullRequests.refresh))) return;
          return yield* inUse(changed ? "changes" : "threads");
        });

        /** When each thread in the worktree was last at work or written to. */
        const activityIn = (worktree: WorktreeState) =>
          Effect.map(
            threadsIn(worktree),
            (threads) => new Map(threads.map(({ threadId, lastActiveAt }) => [threadId, lastActiveAt])),
          );

        const discardWorktree = Effect.fn("WorktreeService.discardWorktree")(function* (
          rawPath: string,
          { merged = false }: { readonly merged?: boolean } = {},
        ) {
          const found = yield* findWorktree(rawPath);
          return yield* removal(
            found,
            Effect.gen(function* () {
              const before = yield* activityIn(found);
              yield* refuseWanted(found, merged);
              yield* tearDown(found);
              return yield* Effect.gen(function* () {
                const worktree = yield* findWorktree(rawPath);
                // Not what has changed, which can be the teardown's own doing. But the user may have gone on meanwhile.
                for (const [threadId, at] of yield* activityIn(worktree)) {
                  if (before.get(threadId) !== at) {
                    return yield* new WorktreeInUse({ path: worktree.path, use: "atWork" });
                  }
                }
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
            const repositoryCwd = yield* repoOf(worktree);
            const renamed = (branch: string) => store.append({ _tag: "WorktreeBranchRenamed", worktreeId, branch });

            const current = yield* git.currentBranch(worktree.path);
            if (current !== initial) {
              // Renamed by hand, unless the worktree only switched to another branch, which isn't its own.
              if (current !== undefined && !(yield* git.branchExists(repositoryCwd, initial))) yield* renamed(current);
              return;
            }

            // Where there is a branch `docs`, `docs/readme` can't be one.
            const parts = name.split("/");
            let base = name;
            for (let i = 1; i < parts.length; i++) {
              const group = parts.slice(0, i).join("/");
              if (!(yield* git.branchExists(repositoryCwd, group))) continue;
              base = `${group}-${parts.slice(i).join("-")}`;
              break;
            }
            let branch = base;
            for (let i = 2; yield* git.branchNameTaken(repositoryCwd, branch); i++) branch = `${base}-${i}`;
            yield* git.renameBranch(repositoryCwd, initial, branch);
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
                    message: serverMessages()("settings.invalidWorktreeRoot"),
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
                message: serverMessages()("settings.invalidBranchPrefix", { branchPrefix: branchPrefix ?? "" }),
              });
            }

            const naming = input.naming && (yield* checkModelChoice(input.naming));

            const agents: { -readonly [K in ProviderKind]?: AgentSettingsPatch } = {};
            for (const provider of ProviderKinds) {
              const patch = input.agents?.[provider];
              if (patch === undefined) continue;
              const { defaultModel, defaultEffort, visibleModels } = patch;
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
              naming,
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
          isMerged,
          nameBranch,
          updateSettings,
        });
      }),
    );
}
