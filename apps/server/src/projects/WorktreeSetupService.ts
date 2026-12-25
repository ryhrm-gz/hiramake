import { Context, Effect, Fiber, FiberMap, FileSystem, Layer, Path } from "effect";
import {
  hasWorktreeSetup,
  normalizeCwd,
  WorktreeNotFound,
  type WorktreeState,
  worktreeAt,
} from "@hiramake/protocol";
import { EventStore } from "../store/EventStore";

/** Max characters kept from a setup command's combined stdout/stderr (tail-preserving). */
const MAX_SETUP_OUTPUT_CHARS = 65_536;
/** Hard cap on characters buffered while reading a stream before trimming from the front. */
const BUFFER_TRIM_THRESHOLD = MAX_SETUP_OUTPUT_CHARS * 2;
/** How long to read on once the shell has ended: a process it left in the background can hold the output open. */
const OUTPUT_GRACE = "1 second";
/** How long a cancelled command may take to end before it is killed. */
const FORCE_KILL_AFTER_MS = 3_000;

/** Shell argv prefix (e.g. `["/bin/sh", "-c"]`) used to run setup commands; defaults to the user's login shell. */
export const WorktreeSetupShell = Context.Reference<ReadonlyArray<string> | undefined>(
  "hiramake/server/WorktreeSetupShell",
  { defaultValue: () => undefined },
);

const formatError = (err: unknown): string => {
  if (typeof err === "object" && err !== null && "message" in err && typeof err.message === "string") {
    return err.message;
  }
  return String(err);
};

/** Sends `signal` to all processes of the group that `pid` leads, if there are any left. */
const signalGroup = (pid: number, signal: NodeJS.Signals): void => {
  try {
    process.kill(-pid, signal);
  } catch {
    // All have ended.
  }
};

/**
 * Runs a project's setup command in the background for each worktree, publishing progress through `EventStore`.
 */
export class WorktreeSetupService extends Context.Service<
  WorktreeSetupService,
  {
    /**
     * Starts the project's worktree setup in the background for the worktree at `path`.
     * Does nothing if the project has no setup configured or a setup is already running for that worktree.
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
      const fs = yield* FileSystem.FileSystem;
      const path = yield* Path.Path;
      const shellConfig = yield* WorktreeSetupShell;
      const running = yield* FiberMap.make<string>();

      /** For a setup that was cut off before it could tell how it ended. */
      const reportCutOff = Effect.fnUntraced(function* (
        { worktreeId, removed, setup }: WorktreeState,
        error: string,
      ) {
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
        yield* reportCutOff(worktree, "サーバーの再起動によりセットアップが中断されました");
      }

      const resolveShellCommand = Effect.fnUntraced(function* () {
        if (shellConfig !== undefined && shellConfig.length > 0) {
          return [...shellConfig];
        }
        const envShell = process.env.SHELL?.trim();
        let shell = envShell && envShell !== "" ? envShell : undefined;
        if (shell === undefined && process.platform === "darwin") {
          if (yield* fs.exists("/bin/zsh").pipe(Effect.orElseSucceed(() => false))) {
            shell = "/bin/zsh";
          }
        }
        if (shell === undefined && (yield* fs.exists("/bin/bash").pipe(Effect.orElseSucceed(() => false)))) {
          shell = "/bin/bash";
        }
        shell ??= "/bin/sh";

        const base = path.basename(shell);
        if (base === "zsh" || base === "bash" || base === "fish") {
          return [shell, "-lc"];
        }
        return [shell, "-c"];
      });

      const runShellCommand = Effect.fn("WorktreeSetupService.runShellCommand")(function* (
        projectCwd: string,
        worktree: WorktreeState,
        command: string,
      ) {
        const shell = yield* resolveShellCommand();
        let buffer = "";
        let omitted = 0;

        const appendChunk = (chunk: string) => {
          buffer += chunk;
          if (buffer.length > BUFFER_TRIM_THRESHOLD) {
            const drop = buffer.length - MAX_SETUP_OUTPUT_CHARS;
            omitted += drop;
            buffer = buffer.slice(drop);
          }
        };

        const drainStream = (stream: ReadableStream<Uint8Array> | null | undefined) =>
          Effect.tryPromise(async (signal) => {
            if (stream == null) return;
            const reader = stream.getReader();
            signal.addEventListener("abort", () => void reader.cancel(), { once: true });
            const decoder = new TextDecoder();
            try {
              for (;;) {
                const { done, value } = await reader.read();
                if (done) break;
                if (value !== undefined) appendChunk(decoder.decode(value, { stream: true }));
              }
              const tail = decoder.decode();
              if (tail !== "") appendChunk(tail);
            } finally {
              reader.releaseLock();
            }
          }).pipe(Effect.ignore);

        const exitCode = yield* Effect.scoped(
          Effect.gen(function* () {
            const proc = yield* Effect.acquireRelease(
              Effect.try({
                try: () =>
                  Bun.spawn([...shell, command], {
                    cwd: worktree.path,
                    env: {
                      ...process.env,
                      HIRAMAKE_PROJECT_DIR: projectCwd,
                      HIRAMAKE_WORKTREE_DIR: worktree.path,
                      HIRAMAKE_WORKTREE_BRANCH: worktree.branch,
                    },
                    stdin: "ignore",
                    stdout: "pipe",
                    stderr: "pipe",
                    // A process group of its own, so that all the command has started can be stopped with it.
                    detached: true,
                  }),
                catch: (err) => `セットアップコマンドを起動できませんでした: ${formatError(err)}`,
              }),
              (proc) =>
                Effect.promise(async () => {
                  // What a command that ended by itself has left in the background is meant to go on.
                  if (proc.exitCode !== null || proc.signalCode !== null) return;
                  signalGroup(proc.pid, "SIGTERM");
                  await Promise.race([proc.exited, Bun.sleep(FORCE_KILL_AFTER_MS)]);
                  signalGroup(proc.pid, "SIGKILL");
                }),
            );

            const output = yield* Effect.all([drainStream(proc.stdout), drainStream(proc.stderr)], {
              concurrency: "unbounded",
            }).pipe(Effect.forkScoped);
            const exitCode = yield* Effect.promise(() => proc.exited);
            yield* Fiber.join(output).pipe(Effect.timeoutOption(OUTPUT_GRACE));
            return exitCode;
          }),
        );

        if (buffer.length > MAX_SETUP_OUTPUT_CHARS) {
          const drop = buffer.length - MAX_SETUP_OUTPUT_CHARS;
          omitted += drop;
          buffer = buffer.slice(drop);
        }
        const output = omitted > 0 ? `… (先頭 ${omitted} 文字を省略)\n${buffer}` : buffer;
        return { exitCode, output };
      });

      const execute = Effect.fn("WorktreeSetupService.execute")(function* (
        projectCwd: string,
        worktree: WorktreeState,
        command: string,
      ) {
        yield* store.append({
          _tag: "WorktreeSetupStarted",
          worktreeId: worktree.worktreeId,
          command,
        });

        let output = "";
        let error: string | null = null;
        const result = yield* runShellCommand(projectCwd, worktree, command).pipe(Effect.result);
        if (result._tag === "Failure") {
          error = result.failure;
        } else {
          output = result.success.output;
          if (result.success.exitCode !== 0) {
            error = `コマンドが終了コード ${result.success.exitCode} で失敗しました`;
          }
        }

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
        const worktree = worktreeAt(workspace, normalizeCwd(rawPath));
        if (worktree === undefined) return yield* new WorktreeNotFound({ path: rawPath });
        const project = workspace.projects.get(worktree.projectId);
        if (project === undefined || !hasWorktreeSetup(project.worktreeSetup)) return;
        const { setupCommand } = project.worktreeSetup;
        yield* FiberMap.run(running, worktree.worktreeId, execute(project.cwd, worktree, setupCommand), {
          onlyIfMissing: true,
        });
      });

      const cancel = Effect.fn("WorktreeSetupService.cancel")(function* (worktreeId: string) {
        yield* FiberMap.remove(running, worktreeId);
      });

      const reportCancelled = Effect.fn("WorktreeSetupService.reportCancelled")(function* (worktreeId: string) {
        const worktree = (yield* store.workspace).worktrees.get(worktreeId);
        // The user can have started it again since.
        if (worktree === undefined || (yield* FiberMap.has(running, worktreeId))) return;
        yield* reportCutOff(worktree, "Worktree の削除のためにセットアップを中断しました");
      });

      return WorktreeSetupService.of({ run, cancel, reportCancelled });
    }),
  );
}
