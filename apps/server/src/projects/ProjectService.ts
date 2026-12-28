import { Context, Effect, FileSystem, Layer, Semaphore } from "effect";
import {
  type AppEvent,
  InvalidProjectIcon,
  InvalidProjectPath,
  normalizeCwd,
  placeAt,
  type ProjectCommands,
  ProjectFolderExists,
  type ProjectIcon,
  ProjectNeedsGit,
  ProjectNotFound,
  ProjectSetupFailed,
  typedProjectName,
  type WorkspaceState,
} from "@hiramake/protocol";
import { EventStore } from "../store/EventStore";
import { serverMessages } from "../host/ServerLanguage";
import { Git } from "../git/Git";
import { TerminalService } from "../host/TerminalService";
import { isProjectIcon } from "./projectIcon";

/** Adds the folder `cwd`, normalized and no listed project's, as a project: the one it was before, if it was one. */
export const projectAdded = (workspace: WorkspaceState, cwd: string, branch?: string) => {
  const before = [...workspace.projects.values()].find((project) => project.cwd === cwd);
  return {
    _tag: "ProjectAdded",
    projectId: before?.projectId ?? crypto.randomUUID(),
    cwd,
    ...(branch !== undefined ? { branch } : {}),
  } as const satisfies AppEvent;
};

/** The listed project whose own folder is `rawCwd`. */
export const listedProject = Effect.fnUntraced(function* (workspace: WorkspaceState, rawCwd: string) {
  const cwd = normalizeCwd(rawCwd);
  if (cwd === "") return yield* new InvalidProjectPath({ cwd: rawCwd });
  const place = placeAt(workspace, cwd);
  if (place?.worktree !== null) return yield* new ProjectNotFound({ cwd });
  return place.project;
});

/** Manages persisted workspace project folders in the shared event log. A project is a git repository root. */
export class ProjectService extends Context.Service<
  ProjectService,
  {
    /** Adds a folder that is there. With `initGit` it is made a repository first if it is none. */
    addProject(
      cwd: string,
      options?: { readonly initGit?: boolean | undefined },
    ): Effect.Effect<{ cwd: string; seq: number }, InvalidProjectPath | ProjectNeedsGit | ProjectSetupFailed>;
    /** Makes the folder `cwd`, with a repository in it, and adds it. It leaves alone what is there already. */
    createProject(
      cwd: string,
    ): Effect.Effect<{ cwd: string; seq: number }, InvalidProjectPath | ProjectFolderExists | ProjectSetupFailed>;
    removeProject(cwd: string): Effect.Effect<void, ProjectNotFound | InvalidProjectPath>;
    /** A blank name is the folder's. The folder itself is left alone. */
    renameProject(cwd: string, name: string): Effect.Effect<void, ProjectNotFound | InvalidProjectPath>;
    /** A command of only blanks is saved as none. */
    updateCommands(
      cwd: string,
      commands: ProjectCommands,
    ): Effect.Effect<{ commands: ProjectCommands }, ProjectNotFound | InvalidProjectPath>;
    changeIcon(
      cwd: string,
      icon: ProjectIcon,
    ): Effect.Effect<void, ProjectNotFound | InvalidProjectPath | InvalidProjectIcon>;
  }
>()("hiramake/server/ProjectService") {
  static readonly layer = Layer.effect(
    ProjectService,
    Effect.gen(function* () {
      const store = yield* EventStore;
      const git = yield* Git;
      const fs = yield* FileSystem.FileSystem;
      const terminals = yield* TerminalService;
      const lock = yield* Semaphore.make(1);

      const projectAt = (workspace: WorkspaceState, cwd: string) => {
        const place = placeAt(workspace, cwd);
        return place?.worktree === null ? place.project : undefined;
      };

      const setupFailed = (cwd: string) => (cause: { readonly message: string }) =>
        new ProjectSetupFailed({ cwd, message: cause.message });

      /** Puts the repository `cwd` on the list. */
      const list = Effect.fnUntraced(function* (cwd: string) {
        const branch = yield* git.currentBranch(cwd);
        // A thread started there meanwhile may have added it.
        yield* store.appendFrom((workspace) =>
          projectAt(workspace, cwd) ? [] : [projectAdded(workspace, cwd, branch)],
        );
        return { cwd, seq: projectAt(yield* store.workspace, cwd)!.addedSeq };
      });

      const addProject = Effect.fn("ProjectService.addProject")(
        function* (rawCwd: string, options?: { readonly initGit?: boolean | undefined }) {
          const cwd = normalizeCwd(rawCwd);
          if (cwd === "") return yield* new InvalidProjectPath({ cwd: rawCwd });
          const existing = projectAt(yield* store.workspace, cwd);
          if (existing !== undefined) return { cwd, seq: existing.addedSeq };
          if (!(yield* git.isRepository(cwd))) {
            const isFolder = yield* fs.stat(cwd).pipe(
              Effect.map(({ type }) => type === "Directory"),
              Effect.orElseSucceed(() => false),
            );
            if (!isFolder) return yield* new InvalidProjectPath({ cwd });
            if (options?.initGit !== true) {
              return yield* new ProjectNeedsGit({ cwd, outerRepository: (yield* git.repositoryRoot(cwd)) ?? null });
            }
            yield* git.init(cwd).pipe(Effect.mapError(setupFailed(cwd)));
          }
          return yield* list(cwd);
        },
        Semaphore.withPermits(lock, 1),
      );

      const createProject = Effect.fn("ProjectService.createProject")(
        function* (rawCwd: string) {
          const cwd = normalizeCwd(rawCwd);
          if (cwd === "") return yield* new InvalidProjectPath({ cwd: rawCwd });
          yield* fs
            .makeDirectory(cwd)
            .pipe(
              Effect.mapError((error) =>
                error.reason._tag === "AlreadyExists" ? new ProjectFolderExists({ cwd }) : setupFailed(cwd)(error),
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

      const removeProject = Effect.fn("ProjectService.removeProject")(
        function* (rawCwd: string) {
          const workspace = yield* store.workspace;
          const { projectId, cwd } = yield* listedProject(workspace, rawCwd);
          const ofProject = [...workspace.worktrees.values()].filter((wt) => wt.projectId === projectId && !wt.removed);
          yield* terminals.closeByCwd(cwd);
          yield* Effect.forEach(ofProject, (wt) => terminals.closeByCwd(wt.path), { discard: true });
          yield* store.append({ _tag: "ProjectRemoved", projectId });
        },
        Semaphore.withPermits(lock, 1),
      );

      const renameProject = Effect.fn("ProjectService.renameProject")(
        function* (rawCwd: string, typed: string) {
          const { projectId, cwd, name: before } = yield* listedProject(yield* store.workspace, rawCwd);
          const name = typedProjectName(cwd, typed);
          if (name !== before) yield* store.append({ _tag: "ProjectRenamed", projectId, name });
        },
        Semaphore.withPermits(lock, 1),
      );

      const updateCommands = Effect.fn("ProjectService.updateCommands")(
        function* (rawCwd: string, { setup, runs, teardown }: ProjectCommands) {
          const { projectId } = yield* listedProject(yield* store.workspace, rawCwd);
          const orNone = (command: string) => (command.trim() === "" ? "" : command);
          const commands = {
            setup: orNone(setup),
            runs: runs.map((run) => ({ ...run, command: orNone(run.command) })),
            teardown: orNone(teardown),
          };
          yield* store.append({ _tag: "ProjectCommandsUpdated", projectId, commands });
          return { commands };
        },
        Semaphore.withPermits(lock, 1),
      );

      const changeIcon = Effect.fn("ProjectService.changeIcon")(
        function* (rawCwd: string, icon: ProjectIcon) {
          const { projectId, icon: before } = yield* listedProject(yield* store.workspace, rawCwd);
          if (icon !== null && !isProjectIcon(icon)) {
            return yield* new InvalidProjectIcon({ message: serverMessages()("project.invalidIcon") });
          }
          if (icon !== before) yield* store.append({ _tag: "ProjectIconChanged", projectId, icon });
        },
        Semaphore.withPermits(lock, 1),
      );

      return ProjectService.of({ addProject, createProject, removeProject, renameProject, updateCommands, changeIcon });
    }),
  );
}
