import { Context, Effect, FiberMap, FileSystem, Layer, Path } from "effect";
import {
  hasWorktreeSetup,
  InvalidSettings,
  normalizeCwd,
  WorktreeNotFound,
  type WorktreeSetup,
  type WorktreeState,
  worktreeAt,
} from "@hiramake/protocol";
import { EventStore } from "../store/EventStore";

/** Max characters kept from a setup command's combined stdout/stderr (tail-preserving). */
const MAX_SETUP_OUTPUT_CHARS = 65_536;
/** Hard cap on characters buffered while reading a stream before trimming from the front. */
const BUFFER_TRIM_THRESHOLD = MAX_SETUP_OUTPUT_CHARS * 2;

/** Shell argv prefix (e.g. `["/bin/sh", "-c"]`) used to run setup commands; defaults to the user's login shell. */
export const WorktreeSetupShell = Context.Reference<ReadonlyArray<string> | undefined>(
  "hiramake/server/WorktreeSetupShell",
  { defaultValue: () => undefined },
);

/** Validates and normalizes a project's worktree setup configuration. */
export const normalizeWorktreeSetup = Effect.fnUntraced(function* (
  input: WorktreeSetup,
): Effect.fn.Return<WorktreeSetup, InvalidSettings> {
  const seen = new Set<string>();
  const copyFiles: Array<string> = [];

  for (const rawEntry of input.copyFiles) {
    const trimmed = rawEntry.trim();
    if (trimmed === "") continue;
    const slash = trimmed.replaceAll("\\", "/");
    if (slash.startsWith("/") || /^[A-Za-z]:\//.test(slash)) {
      return yield* new InvalidSettings({
        message: `コピーするファイルはプロジェクトからの相対パスで指定してください: ${trimmed}`,
      });
    }
    const cleaned = slash.replace(/^(\.\/)+/, "").replace(/\/+$/, "");
    if (cleaned === "" || cleaned === ".") {
      return yield* new InvalidSettings({
        message: `コピーするファイルまたはフォルダのパスを指定してください: ${trimmed}`,
      });
    }
    const segments = cleaned.split("/").filter((part) => part !== "");
    if (segments.length === 0 || segments.some((part) => part === "." || part === "..") || segments[0] === ".git") {
      return yield* new InvalidSettings({
        message: `プロジェクト外のパスや .git は指定できません: ${trimmed}`,
      });
    }
    const normalized = segments.join("/");
    if (!seen.has(normalized)) {
      seen.add(normalized);
      copyFiles.push(normalized);
    }
  }

  const setupCommand = input.setupCommand.trim() === "" ? "" : input.setupCommand;
  return { copyFiles, setupCommand };
});

const formatError = (err: unknown): string => {
  if (typeof err === "object" && err !== null && "message" in err && typeof err.message === "string") {
    return err.message;
  }
  return String(err);
};

const isWithin = (target: string, root: string, sep: string): boolean =>
  target !== root && target.startsWith(root.endsWith(sep) ? root : `${root}${sep}`);

/**
 * Runs a project's configured worktree setup (copying listed files/folders from the project root and executing an
 * optional shell command) in the background for each worktree, publishing progress through `EventStore`.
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

      // Any setup marked running before a restart was interrupted when the previous server stopped.
      const initialWorkspace = yield* store.workspace;
      for (const worktree of initialWorkspace.worktrees.values()) {
        if (!worktree.removed && worktree.setup?.status === "running") {
          yield* store.append({
            _tag: "WorktreeSetupCompleted",
            worktreeId: worktree.worktreeId,
            status: "failed",
            copiedFiles: worktree.setup.copiedFiles,
            skippedFiles: worktree.setup.skippedFiles,
            command: worktree.setup.command,
            output: worktree.setup.output,
            error: "サーバーの再起動によりセットアップが中断されました",
          });
        }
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

      const copyConfiguredFiles = Effect.fn("WorktreeSetupService.copyFiles")(function* (
        projectCwd: string,
        worktreePath: string,
        copyFiles: ReadonlyArray<string>,
      ) {
        const copiedFiles: Array<string> = [];
        const skippedFiles: Array<string> = [];
        if (copyFiles.length === 0) return { copiedFiles, skippedFiles, error: null as string | null };

        const projectReal = yield* fs.realPath(projectCwd).pipe(Effect.orElseSucceed(() => projectCwd));
        for (const rel of copyFiles) {
          const source = path.join(projectCwd, rel);
          const exists = yield* fs.exists(source).pipe(Effect.orElseSucceed(() => false));
          if (!exists) {
            skippedFiles.push(rel);
            continue;
          }
          const sourceReal = yield* fs
            .realPath(source)
            .pipe(Effect.mapError((err) => `パス「${rel}」を解決できませんでした: ${formatError(err)}`));
          if (!isWithin(sourceReal, projectReal, path.sep)) {
            return yield* Effect.fail(`「${rel}」はプロジェクトフォルダの外を指しているためコピーできません`);
          }
          const destination = path.join(worktreePath, rel);
          yield* fs
            .makeDirectory(path.dirname(destination), { recursive: true })
            .pipe(
              Effect.mapError((err) => `「${rel}」のコピー先ディレクトリを作成できませんでした: ${formatError(err)}`),
            );
          yield* fs
            .copy(source, destination, { overwrite: true })
            .pipe(Effect.mapError((err) => `「${rel}」をコピーできませんでした: ${formatError(err)}`));
          copiedFiles.push(rel);
        }
        return { copiedFiles, skippedFiles, error: null as string | null };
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
          Effect.tryPromise(async () => {
            if (stream == null) return;
            const reader = stream.getReader();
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
                  }),
                catch: (err) => `セットアップコマンドを起動できませんでした: ${formatError(err)}`,
              }),
              (proc) =>
                Effect.sync(() => {
                  if (proc.exitCode === null) {
                    try {
                      proc.kill();
                    } catch {
                      // already exited
                    }
                  }
                }),
            );

            yield* Effect.all([drainStream(proc.stdout), drainStream(proc.stderr)], { concurrency: "unbounded" });
            return yield* Effect.promise(() => proc.exited);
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
        setup: WorktreeSetup,
      ) {
        const command = setup.setupCommand.trim() === "" ? "" : setup.setupCommand;
        yield* store.append({
          _tag: "WorktreeSetupStarted",
          worktreeId: worktree.worktreeId,
          command,
        });

        let copiedFiles: ReadonlyArray<string> = [];
        let skippedFiles: ReadonlyArray<string> = [];
        let output = "";
        let error: string | null = null;

        const copyResult = yield* copyConfiguredFiles(projectCwd, worktree.path, setup.copyFiles).pipe(Effect.result);
        if (copyResult._tag === "Failure") {
          error = copyResult.failure;
        } else {
          copiedFiles = copyResult.success.copiedFiles;
          skippedFiles = copyResult.success.skippedFiles;
        }

        if (error === null && command !== "") {
          const cmdResult = yield* runShellCommand(projectCwd, worktree, command).pipe(Effect.result);
          if (cmdResult._tag === "Failure") {
            error = cmdResult.failure;
          } else {
            output = cmdResult.success.output;
            if (cmdResult.success.exitCode !== 0) {
              error = `コマンドが終了コード ${cmdResult.success.exitCode} で失敗しました`;
            }
          }
        }

        const latest = (yield* store.workspace).worktrees.get(worktree.worktreeId);
        if (latest === undefined || latest.removed) return;

        yield* store.append({
          _tag: "WorktreeSetupCompleted",
          worktreeId: worktree.worktreeId,
          status: error === null ? "completed" : "failed",
          copiedFiles,
          skippedFiles,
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
        yield* FiberMap.run(running, worktree.worktreeId, execute(project.cwd, worktree, project.worktreeSetup), {
          onlyIfMissing: true,
        });
      });

      const cancel = Effect.fn("WorktreeSetupService.cancel")(function* (worktreeId: string) {
        yield* FiberMap.remove(running, worktreeId);
      });

      return WorktreeSetupService.of({ run, cancel });
    }),
  );
}
