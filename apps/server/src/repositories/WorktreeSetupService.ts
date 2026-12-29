import { Context, Effect, FiberMap, Layer } from "effect";
import { WorktreeNotFound, type WorktreeState, worktreeAt } from "@hiramake/protocol";
import { EventStore } from "../store/EventStore";
import { serverMessages } from "../host/ServerLanguage";
import { makeCommandRunner } from "./worktreeCommand";

/**
 * Runs a repository's setup command in the background for each worktree, publishing progress through `EventStore`.
 */
export class WorktreeSetupService extends Context.Service<
  WorktreeSetupService,
  {
    /**
     * Starts the repository's worktree setup in the background for the worktree at `path`.
     * Does nothing if the repository has no setup configured or a setup is already running for that worktree.
     */
    run(path: string): Effect.Effect<void, WorktreeNotFound>;
    /** Cancels a running setup for `worktreeId`, if any (e.g. before removing its folder). */
    cancel(worktreeId: string): Effect.Effect<void>;
    /** Reports a setup that `cancel` stopped as failed, for a worktree that stays after all. */
    reportCancelled(worktreeId: string): Effect.Effect<void>;
  }
>()("hiramake/server/WorktreeSetupService") {
  static readonly layer = Layer.effect(
    WorktreeSetupService,
    Effect.gen(function* () {
      const store = yield* EventStore;
      const runCommand = yield* makeCommandRunner;
      const running = yield* FiberMap.make<string>();

      /** For a setup that was cut off before it could tell how it ended. */
      const reportCutOff = Effect.fnUntraced(function* ({ worktreeId, removed, setup }: WorktreeState, error: string) {
        if (removed || setup?.status !== "running") return;
        yield* store.append({
          _tag: "WorktreeSetupCompleted",
          worktreeId,
          status: "failed",
          command: setup.command,
          output: setup.output,
          error,
        });
      });

      // Any setup marked running before a restart was interrupted when the previous server stopped.
      const initialWorkspace = yield* store.workspace;
      for (const worktree of initialWorkspace.worktrees.values()) {
        yield* reportCutOff(worktree, serverMessages()("worktree.setupInterruptedRestart"));
      }

      const execute = Effect.fn("WorktreeSetupService.execute")(function* (
        repositoryCwd: string,
        worktree: WorktreeState,
        command: string,
      ) {
        yield* store.append({
          _tag: "WorktreeSetupStarted",
          worktreeId: worktree.worktreeId,
          command,
        });

        const { output, error } = yield* runCommand({ ...worktree, repositoryCwd }, command);

        const latest = (yield* store.workspace).worktrees.get(worktree.worktreeId);
        if (latest === undefined || latest.removed) return;

        yield* store.append({
          _tag: "WorktreeSetupCompleted",
          worktreeId: worktree.worktreeId,
          status: error === null ? "completed" : "failed",
          command,
          output,
          error,
        });
      });

      const run = Effect.fn("WorktreeSetupService.run")(function* (rawPath: string) {
        const workspace = yield* store.workspace;
        const worktree = worktreeAt(workspace, rawPath);
        if (worktree === undefined) return yield* new WorktreeNotFound({ path: rawPath });
        const repository = workspace.repositories.get(worktree.repositoryId);
        if (repository === undefined || repository.commands.setup === "") return;
        yield* FiberMap.run(
          running,
          worktree.worktreeId,
          execute(repository.cwd, worktree, repository.commands.setup),
          {
            onlyIfMissing: true,
          },
        );
      });

      const cancel = Effect.fn("WorktreeSetupService.cancel")(function* (worktreeId: string) {
        yield* FiberMap.remove(running, worktreeId);
      });

      const reportCancelled = Effect.fn("WorktreeSetupService.reportCancelled")(function* (worktreeId: string) {
        const worktree = (yield* store.workspace).worktrees.get(worktreeId);
        // The user can have started it again since.
        if (worktree === undefined || (yield* FiberMap.has(running, worktreeId))) return;
        yield* reportCutOff(worktree, serverMessages()("worktree.setupInterruptedRemoval"));
      });

      return WorktreeSetupService.of({ run, cancel, reportCancelled });
    }),
  );
}
