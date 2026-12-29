import { Context, Duration, Effect, Fiber, Option, Stream } from "effect";
import { serverMessages } from "../host/ServerLanguage";
import { userShell } from "../host/userShell";

/** Max characters kept of a command's combined stdout/stderr (tail-preserving). */
const MAX_OUTPUT_CHARS = 65_536;
/** Hard cap on characters buffered while reading a stream before trimming from the front. */
const BUFFER_TRIM_THRESHOLD = MAX_OUTPUT_CHARS * 2;
/** How long to read on once the shell has ended: a process it left in the background can hold the output open. */
const OUTPUT_GRACE = "1 second";
/** How long a command that is stopped may take to end before it is killed. */
const FORCE_KILL_AFTER_MS = 3_000;

/** Shell argv prefix (e.g. `["/bin/sh", "-c"]`) that a repository's commands run with; defaults to the user's login shell. */
export const WorktreeShell = Context.Reference<ReadonlyArray<string> | undefined>("hiramake/server/WorktreeShell", {
  defaultValue: () => undefined,
});

/** Where a repository's command runs. */
interface CommandPlace {
  readonly repositoryCwd: string;
  /** The worktree's folder, or the repository's own. */
  readonly path: string;
  /** Null while the repository's folder has none checked out. */
  readonly branch: string | null;
}

/** What each of a repository's commands finds in its environment. */
export const placeVariables = ({ repositoryCwd, path, branch }: CommandPlace) => ({
  HIRAMAKE_REPO_DIR: repositoryCwd,
  HIRAMAKE_WORKTREE_DIR: path,
  HIRAMAKE_WORKTREE_BRANCH: branch ?? "",
});

/** Sends `signal` to all processes of the group that `pid` leads, if there are any left. */
export const signalGroup = (pid: number, signal: NodeJS.Signals): void => {
  try {
    process.kill(-pid, signal);
  } catch {
    // All have ended.
  }
};

export interface CommandOutcome {
  /** The end of what it printed. */
  readonly output: string;
  /** Why it did not end well, or null. */
  readonly error: string | null;
}

/** Makes what runs a command of a repository to its end. With all it has started, it is stopped after `limit`, or when interrupted. */
export const makeCommandRunner = Effect.gen(function* () {
  const shellConfig = yield* WorktreeShell;

  return Effect.fn("runWorktreeCommand")(function* (
    place: CommandPlace,
    command: string,
    limit: Duration.Input = Duration.infinity,
  ): Effect.fn.Return<CommandOutcome> {
    const shell = shellConfig ?? userShell("-c");
    let buffer = "";
    let omitted = 0;

    const trim = () => {
      const drop = buffer.length - MAX_OUTPUT_CHARS;
      omitted += drop;
      buffer = buffer.slice(drop);
    };

    const drainStream = (stream: ReadableStream<Uint8Array>) =>
      Stream.fromReadableStream({ evaluate: () => stream, onError: (err) => err }).pipe(
        Stream.decodeText,
        Stream.runForEach((chunk) =>
          Effect.sync(() => {
            buffer += chunk;
            if (buffer.length > BUFFER_TRIM_THRESHOLD) trim();
          }),
        ),
        Effect.ignore,
      );

    const error = yield* Effect.gen(function* () {
      const proc = yield* Effect.acquireRelease(
        Effect.try({
          try: () =>
            Bun.spawn([...shell, command], {
              cwd: place.path,
              env: { ...process.env, ...placeVariables(place) },
              stdin: "ignore",
              stdout: "pipe",
              stderr: "pipe",
              // A process group of its own, so that all the command has started can be stopped with it.
              detached: true,
            }),
          catch: (err) =>
            serverMessages()("worktree.commandSpawnFailed", {
              message: err instanceof Error ? err.message : String(err),
            }),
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

      const reading = yield* Effect.all([drainStream(proc.stdout), drainStream(proc.stderr)], {
        concurrency: "unbounded",
      }).pipe(Effect.forkScoped);
      const exitCode = yield* Effect.promise(() => proc.exited).pipe(Effect.timeoutOption(limit));
      if (Option.isNone(exitCode)) {
        return serverMessages()("worktree.commandTimedOut", { seconds: Duration.toSeconds(limit) });
      }
      yield* Fiber.join(reading).pipe(Effect.timeoutOption(OUTPUT_GRACE));
      return exitCode.value === 0 ? null : serverMessages()("worktree.commandFailed", { code: exitCode.value });
    }).pipe(
      Effect.scoped,
      Effect.catch((message) => Effect.succeed(message)),
    );

    if (buffer.length > MAX_OUTPUT_CHARS) trim();
    return {
      output: omitted > 0 ? serverMessages()("worktree.commandOmitted", { omitted, buffer }) : buffer,
      error,
    };
  });
});
