import { Context, Effect, FileSystem, Layer, Semaphore } from "effect";
import {
  type AppEvent,
  InvalidRepositoryIcon,
  InvalidRepositoryPath,
  normalizeCwd,
  placeAt,
  type RepositoryCommands,
  RepositoryFolderExists,
  type RepositoryIcon,
  RepositoryNeedsGit,
  RepositoryNotFound,
  RepositorySetupFailed,
  typedRepositoryName,
  type WorkspaceState,
} from "@hiramake/protocol";
import { EventStore } from "../store/EventStore";
import { serverMessages } from "../host/ServerLanguage";
import { Git } from "../git/Git";
import { TerminalService } from "../host/TerminalService";
import { isRepositoryIcon } from "./repositoryIcon";

/** Adds the folder `cwd`, which is normalized and no listed repository's: as the repository it was before, if it was one. */
export const repositoryAdded = (workspace: WorkspaceState, cwd: string, branch?: string) => {
  const before = [...workspace.repositories.values()].find((repository) => repository.cwd === cwd);
  return {
    _tag: "RepositoryAdded",
    repositoryId: before?.repositoryId ?? crypto.randomUUID(),
    cwd,
    ...(branch !== undefined ? { branch } : {}),
  } as const satisfies AppEvent;
};

/** The listed repository whose own folder is `rawCwd`. */
export const listedRepository = Effect.fnUntraced(function* (workspace: WorkspaceState, rawCwd: string) {
  const cwd = normalizeCwd(rawCwd);
  if (cwd === "") return yield* new InvalidRepositoryPath({ cwd: rawCwd });
  const place = placeAt(workspace, cwd);
  if (place?.worktree !== null) return yield* new RepositoryNotFound({ cwd });
  return place.repository;
});

/** The repositories on the list, each the root folder of a Git repository, kept in the shared event log. */
export class RepositoryService extends Context.Service<
  RepositoryService,
  {
    /** Adds a folder that is there. With `initGit`, a Git repository is made in it first if it has none. */
    addRepository(
      cwd: string,
      options?: { readonly initGit?: boolean | undefined },
    ): Effect.Effect<{ cwd: string; seq: number }, InvalidRepositoryPath | RepositoryNeedsGit | RepositorySetupFailed>;
    /** Makes the folder `cwd`, with a Git repository in it, and adds it. It leaves alone what is there already. */
    createRepository(
      cwd: string,
    ): Effect.Effect<
      { cwd: string; seq: number },
      InvalidRepositoryPath | RepositoryFolderExists | RepositorySetupFailed
    >;
    removeRepository(cwd: string): Effect.Effect<void, RepositoryNotFound | InvalidRepositoryPath>;
    /** A blank name is the folder's. The folder itself is left alone. */
    renameRepository(cwd: string, name: string): Effect.Effect<void, RepositoryNotFound | InvalidRepositoryPath>;
    /** A command of only blanks is saved as none. */
    updateCommands(
      cwd: string,
      commands: RepositoryCommands,
    ): Effect.Effect<{ commands: RepositoryCommands }, RepositoryNotFound | InvalidRepositoryPath>;
    changeIcon(
      cwd: string,
      icon: RepositoryIcon,
    ): Effect.Effect<void, RepositoryNotFound | InvalidRepositoryPath | InvalidRepositoryIcon>;
  }
>()("hiramake/server/RepositoryService") {
  static readonly layer = Layer.effect(
    RepositoryService,
    Effect.gen(function* () {
      const store = yield* EventStore;
      const git = yield* Git;
      const fs = yield* FileSystem.FileSystem;
      const terminals = yield* TerminalService;
      const lock = yield* Semaphore.make(1);

      const repositoryAt = (workspace: WorkspaceState, cwd: string) => {
        const place = placeAt(workspace, cwd);
        return place?.worktree === null ? place.repository : undefined;
      };

      const setupFailed = (cwd: string) => (cause: { readonly message: string }) =>
        new RepositorySetupFailed({ cwd, message: cause.message });

      /** Puts the repository `cwd` on the list. */
      const list = Effect.fnUntraced(function* (cwd: string) {
        const branch = yield* git.currentBranch(cwd);
        // A thread started there meanwhile may have added it.
        yield* store.appendFrom((workspace) =>
          repositoryAt(workspace, cwd) ? [] : [repositoryAdded(workspace, cwd, branch)],
        );
        return { cwd, seq: repositoryAt(yield* store.workspace, cwd)!.addedSeq };
      });

      const addRepository = Effect.fn("RepositoryService.addRepository")(
        function* (rawCwd: string, options?: { readonly initGit?: boolean | undefined }) {
          const cwd = normalizeCwd(rawCwd);
          if (cwd === "") return yield* new InvalidRepositoryPath({ cwd: rawCwd });
          const existing = repositoryAt(yield* store.workspace, cwd);
          if (existing !== undefined) return { cwd, seq: existing.addedSeq };
          if (!(yield* git.isRepository(cwd))) {
            const isFolder = yield* fs.stat(cwd).pipe(
              Effect.map(({ type }) => type === "Directory"),
              Effect.orElseSucceed(() => false),
            );
            if (!isFolder) return yield* new InvalidRepositoryPath({ cwd });
            if (options?.initGit !== true) {
              return yield* new RepositoryNeedsGit({ cwd, outerRepository: (yield* git.repositoryRoot(cwd)) ?? null });
            }
            yield* git.init(cwd).pipe(Effect.mapError(setupFailed(cwd)));
          }
          return yield* list(cwd);
        },
        Semaphore.withPermits(lock, 1),
      );

      const createRepository = Effect.fn("RepositoryService.createRepository")(
        function* (rawCwd: string) {
          const cwd = normalizeCwd(rawCwd);
          if (cwd === "") return yield* new InvalidRepositoryPath({ cwd: rawCwd });
          yield* fs
            .makeDirectory(cwd)
            .pipe(
              Effect.mapError((error) =>
                error.reason._tag === "AlreadyExists" ? new RepositoryFolderExists({ cwd }) : setupFailed(cwd)(error),
              ),
            );
          yield* git.init(cwd).pipe(
            // The folder is ours, and in the way of another try.
            Effect.onError(() => fs.remove(cwd, { recursive: true }).pipe(Effect.ignore)),
            Effect.mapError(setupFailed(cwd)),
          );
          return yield* list(cwd);
        },
        Semaphore.withPermits(lock, 1),
      );

      const removeRepository = Effect.fn("RepositoryService.removeRepository")(
        function* (rawCwd: string) {
          const workspace = yield* store.workspace;
          const { repositoryId, cwd } = yield* listedRepository(workspace, rawCwd);
          const ofRepository = [...workspace.worktrees.values()].filter(
            (wt) => wt.repositoryId === repositoryId && !wt.removed,
          );
          yield* terminals.closeByCwd(cwd);
          yield* Effect.forEach(ofRepository, (wt) => terminals.closeByCwd(wt.path), { discard: true });
          yield* store.append({ _tag: "RepositoryRemoved", repositoryId });
        },
        Semaphore.withPermits(lock, 1),
      );

      const renameRepository = Effect.fn("RepositoryService.renameRepository")(
        function* (rawCwd: string, typed: string) {
          const { repositoryId, cwd, name: before } = yield* listedRepository(yield* store.workspace, rawCwd);
          const name = typedRepositoryName(cwd, typed);
          if (name !== before) yield* store.append({ _tag: "RepositoryRenamed", repositoryId, name });
        },
        Semaphore.withPermits(lock, 1),
      );

      const updateCommands = Effect.fn("RepositoryService.updateCommands")(
        function* (rawCwd: string, { setup, runs, teardown }: RepositoryCommands) {
          const { repositoryId } = yield* listedRepository(yield* store.workspace, rawCwd);
          const orNone = (command: string) => (command.trim() === "" ? "" : command);
          const commands = {
            setup: orNone(setup),
            runs: runs.map((run) => ({ ...run, command: orNone(run.command) })),
            teardown: orNone(teardown),
          };
          yield* store.append({ _tag: "RepositoryCommandsUpdated", repositoryId, commands });
          return { commands };
        },
        Semaphore.withPermits(lock, 1),
      );

      const changeIcon = Effect.fn("RepositoryService.changeIcon")(
        function* (rawCwd: string, icon: RepositoryIcon) {
          const { repositoryId, icon: before } = yield* listedRepository(yield* store.workspace, rawCwd);
          if (icon !== null && !isRepositoryIcon(icon)) {
            return yield* new InvalidRepositoryIcon({ message: serverMessages()("repository.invalidIcon") });
          }
          if (icon !== before) yield* store.append({ _tag: "RepositoryIconChanged", repositoryId, icon });
        },
        Semaphore.withPermits(lock, 1),
      );

      return RepositoryService.of({
        addRepository,
        createRepository,
        removeRepository,
        renameRepository,
        updateCommands,
        changeIcon,
      });
    }),
  );
}
