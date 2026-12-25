import { Context, Effect, Layer, Semaphore } from "effect";
import {
  type AppEvent,
  defaultWorktreeSetup,
  hasWorktreeSetup,
  InvalidProjectPath,
  normalizeCwd,
  NotAGitRepository,
  placeAt,
  ProjectNotFound,
  type WorkspaceState,
  type WorktreeSetup,
} from "@hiramake/protocol";
import { EventStore } from "../store/EventStore";
import { Git } from "../git/Git";
import { TerminalService } from "../host/TerminalService";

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
    addProject(cwd: string): Effect.Effect<{ cwd: string; seq: number }, InvalidProjectPath | NotAGitRepository>;
    removeProject(cwd: string): Effect.Effect<void, ProjectNotFound | InvalidProjectPath>;
    updateWorktreeSetup(
      cwd: string,
      worktreeSetup: WorktreeSetup,
    ): Effect.Effect<{ worktreeSetup: WorktreeSetup }, ProjectNotFound | InvalidProjectPath>;
  }
>()("hiramake/server/ProjectService") {
  static readonly layer = Layer.effect(
    ProjectService,
    Effect.gen(function* () {
      const store = yield* EventStore;
      const git = yield* Git;
      const terminals = yield* TerminalService;
      const lock = yield* Semaphore.make(1);

      const addProject = Effect.fn("ProjectService.addProject")(
        function* (rawCwd: string) {
          const cwd = normalizeCwd(rawCwd);
          if (cwd === "") {
            return yield* new InvalidProjectPath({ cwd: rawCwd });
          }
          const find = (workspace: WorkspaceState) => {
            const place = placeAt(workspace, cwd);
            return place?.worktree === null ? place.project : undefined;
          };
          const existing = find(yield* store.workspace);
          if (existing !== undefined) return { cwd, seq: existing.addedSeq };
          if (!(yield* git.isRepository(cwd))) return yield* new NotAGitRepository({ cwd });
          const branch = yield* git.currentBranch(cwd);
          // A thread started there meanwhile may have added it.
          yield* store.appendFrom((workspace) => (find(workspace) ? [] : [projectAdded(workspace, cwd, branch)]));
          return { cwd, seq: find(yield* store.workspace)!.addedSeq };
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

      const updateWorktreeSetup = Effect.fn("ProjectService.updateWorktreeSetup")(
        function* (rawCwd: string, rawSetup: WorktreeSetup) {
          const { projectId } = yield* listedProject(yield* store.workspace, rawCwd);
          const worktreeSetup = hasWorktreeSetup(rawSetup) ? rawSetup : defaultWorktreeSetup;
          yield* store.append({ _tag: "ProjectWorktreeSetupUpdated", projectId, worktreeSetup });
          return { worktreeSetup };
        },
        Semaphore.withPermits(lock, 1),
      );

      return ProjectService.of({ addProject, removeProject, updateWorktreeSetup });
    }),
  );
}
